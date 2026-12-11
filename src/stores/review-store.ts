import { create } from "zustand"
import { normalizeReviewTitle } from "@/lib/review-utils"

export interface ReviewOption {
  label: string
  action: string // identifier for the action
}

export interface ReviewItem {
  id: string
  type: "contradiction" | "duplicate" | "missing-page" | "confirm" | "suggestion"
  title: string
  description: string
  sourcePath?: string
  affectedPages?: string[]
  searchQueries?: string[]
  options: ReviewOption[]
  resolved: boolean
  resolvedAction?: string
  createdAt: number
}

interface ReviewState {
  items: ReviewItem[]
  /** Increments on every store mutation so delayed disk loads can detect races. */
  generation: number
  addItem: (item: Omit<ReviewItem, "id" | "resolved" | "createdAt">) => void
  addItems: (items: Omit<ReviewItem, "id" | "resolved" | "createdAt">[]) => void
  setItems: (items: ReviewItem[]) => void
  resolveItem: (id: string, action: string) => void
  dismissItem: (id: string) => void
  clearResolved: () => void
}

/**
 * Content-derived stable id. The SAME logical review (same type + same
 * normalized title) always gets the SAME id, so it survives ingest
 * regeneration, file moves, and reloads — and an external caller (the
 * resolve API) can target it reliably.
 *
 * Deliberately NOT counter-based (the old `review-N` scheme re-numbered
 * every review whenever the queue rebuilt, discarding resolved state)
 * and deliberately NOT keyed on sourcePath (mutable — a file rename
 * would re-id the review, the exact instability we're removing).
 *
 * "Collision" — two inputs sharing an id — is the intended behaviour:
 * identical content is the same review. Stability is bounded by
 * `normalizeReviewTitle` across LLM regenerations, the same ceiling the
 * previous dedup already accepted.
 */
export function reviewIdFor(item: Pick<ReviewItem, "type" | "title">): string {
  const key = `${item.type}::${normalizeReviewTitle(item.title)}`
  // FNV-1a (32-bit) — small, deterministic, dependency-free.
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `review-${(h >>> 0).toString(16).padStart(8, "0")}`
}

/** Union two optional string arrays, dropping the field when empty. */
function unionField(a?: string[], b?: string[]): string[] | undefined {
  const merged = Array.from(new Set([...(a ?? []), ...(b ?? [])]))
  return merged.length > 0 ? merged : undefined
}

function mergeOptions(a: ReviewOption[], b: ReviewOption[]): ReviewOption[] {
  const byAction = new Map<string, ReviewOption>()
  for (const option of [...a, ...b]) {
    byAction.set(option.action, option)
  }
  return [...byAction.values()]
}

/**
 * Collapse two items that resolved to the same stable id. resolved
 * wins (if either was resolved, the survivor is), union the array
 * fields, keep the earliest createdAt, prefer a non-empty description.
 */
function mergeReviewItems(a: ReviewItem, b: ReviewItem): ReviewItem {
  const resolved = a.resolved || b.resolved
  const resolvedAction = resolved ? a.resolvedAction ?? b.resolvedAction : undefined
  return {
    ...a, // a.id is kept; both share it by construction
    resolved,
    resolvedAction,
    description: a.description || b.description,
    sourcePath: a.sourcePath ?? b.sourcePath,
    affectedPages: unionField(a.affectedPages, b.affectedPages),
    searchQueries: unionField(a.searchQueries, b.searchQueries),
    options: mergeOptions(a.options, b.options),
    createdAt: Math.min(a.createdAt, b.createdAt),
  }
}

// ── Open-item dedupe by overlapping affectedPages ──────────────────────
//
// The id above only collapses reviews whose normalized TITLE matches. The
// LLM re-words the same open question on every ingest ("Schollerer
// Verwaltungsgesellschaft mbH vs. GmbH" five times, "52 F 244/26 klären"
// six times), so the title-derived id never matches and the queue fills
// with look-alikes. A new, unresolved item therefore also folds into an
// OPEN item of the same type whose affectedPages equal its own, or contain /
// are contained in it (strict subset / superset only from two pages up). Resolved items, other types, items without pages
// and `missing-page` items (their title IS the page to create) are never
// touched by this rule. It applies to `addItems` (ingest output), not to
// the single, user-initiated `addItem`.

/** Upper bound for the merged description (characters). */
export const REVIEW_MERGED_DESCRIPTION_MAX_CHARS = 2000
/** Upper bound for the merged searchQueries list. */
export const REVIEW_MERGED_SEARCH_QUERIES_MAX = 8

/** Smallest page set that may fold as a strict subset / superset. */
const OPEN_DEDUPE_MIN_SUBSET_PAGES = 2

const OPEN_DEDUPE_EXCLUDED_TYPES: ReadonlySet<ReviewItem["type"]> = new Set(["missing-page"])

function pageSet(pages?: string[]): Set<string> {
  const set = new Set<string>()
  for (const page of pages ?? []) {
    const trimmed = page.trim()
    if (trimmed) set.add(trimmed)
  }
  return set
}

function isSubset(small: Set<string>, big: Set<string>): boolean {
  for (const value of small) {
    if (!big.has(value)) return false
  }
  return true
}

/**
 * Index of the open item that `incoming` should fold into, or -1. Prefers
 * an identical page set, otherwise the oldest item in `items` order whose
 * pages contain / are contained in the incoming pages (smaller set >= 2).
 */
function findOpenOverlap(
  items: ReviewItem[],
  incoming: Pick<ReviewItem, "type" | "affectedPages">,
): number {
  if (OPEN_DEDUPE_EXCLUDED_TYPES.has(incoming.type)) return -1
  const wanted = pageSet(incoming.affectedPages)
  if (wanted.size === 0) return -1
  let overlapping = -1
  for (let i = 0; i < items.length; i++) {
    const candidate = items[i]
    if (candidate.resolved || candidate.type !== incoming.type) continue
    const have = pageSet(candidate.affectedPages)
    if (have.size === 0) continue
    if (have.size === wanted.size && isSubset(wanted, have)) return i
    // Subset / superset only when the SMALLER set has at least two pages: a
    // single shared page says too little ([a.md] would swallow every later
    // [a.md, b.md, ...]). One-page sets fold only when identical (above).
    if (
      overlapping === -1
      && Math.min(have.size, wanted.size) >= OPEN_DEDUPE_MIN_SUBSET_PAGES
      && (isSubset(wanted, have) || isSubset(have, wanted))
    ) {
      overlapping = i
    }
  }
  return overlapping
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase()
}

/** Append `extra` to `base` unless it is already there; stay under the cap. */
function mergeDescriptions(base: string, extra: string): string {
  const addition = extra.trim()
  if (!addition) return base
  if (!base.trim()) return addition.slice(0, REVIEW_MERGED_DESCRIPTION_MAX_CHARS).trimEnd()
  const baseKey = squash(base)
  const additionKey = squash(addition)
  if (baseKey.includes(additionKey)) return base
  // The newcomer restates everything we already say (plus more): replace
  // instead of stacking the same sentences twice.
  if (additionKey.includes(baseKey)) {
    return addition.slice(0, REVIEW_MERGED_DESCRIPTION_MAX_CHARS).trimEnd()
  }
  const separator = "\n\n"
  const room = REVIEW_MERGED_DESCRIPTION_MAX_CHARS - base.length - separator.length
  if (room < 40) return base
  const clipped =
    addition.length > room ? `${addition.slice(0, room - 1).trimEnd()}…` : addition
  return `${base}${separator}${clipped}`
}

function capQueries(queries: string[] | undefined): string[] | undefined {
  if (!queries) return undefined
  return queries.slice(0, REVIEW_MERGED_SEARCH_QUERIES_MAX)
}

/**
 * Fold a differently-titled variant into the open item it duplicates.
 * Keeps the open item's identity (id, title, createdAt, sourcePath); adds
 * the variant's pages, options (by action), queries and (new) description
 * text, bounded.
 */
function foldIntoOpenItem(
  open: ReviewItem,
  incoming: Omit<ReviewItem, "id" | "resolved" | "createdAt">,
): ReviewItem {
  return {
    ...open,
    description: mergeDescriptions(open.description, incoming.description),
    sourcePath: open.sourcePath ?? incoming.sourcePath,
    affectedPages: unionField(open.affectedPages, incoming.affectedPages),
    searchQueries: capQueries(unionField(open.searchQueries, incoming.searchQueries)),
    options: mergeOptions(open.options, incoming.options),
  }
}

export function normalizeReviewItems(items: ReviewItem[]): ReviewItem[] {
  const byId = new Map<string, ReviewItem>()
  for (const raw of items) {
    const remapped: ReviewItem = { ...raw, id: reviewIdFor(raw) }
    const existing = byId.get(remapped.id)
    byId.set(remapped.id, existing ? mergeReviewItems(existing, remapped) : remapped)
  }
  return [...byId.values()]
}

export const useReviewStore = create<ReviewState>((set) => ({
  items: [],
  generation: 0,

  addItem: (item) =>
    set((state) => {
      const id = reviewIdFor(item)
      const generation = state.generation + 1
      // Same-content item already present (possibly resolved) → keep it
      // as-is so resolved state survives. The stable id makes this a
      // simple identity check, no separate dedup key.
      if (state.items.some((it) => it.id === id)) {
        return { items: state.items, generation }
      }
      // Deliberately NO open-overlap fold here: addItem is the single,
      // user-initiated path (lint findings with deterministic titles).
      // Silently swallowing a distinct finding about the same page would
      // look like a dead button. The LLM-variance dedupe lives in addItems.
      return {
        items: [...state.items, { ...item, id, resolved: false, createdAt: Date.now() }],
        generation,
      }
    }),

  addItems: (items) =>
    set((state) => {
      // Dedup on the content-stable id against ALL existing items —
      // including resolved ones. The previous scheme only deduped
      // against *pending* items, which is exactly why re-surfacing a
      // review during ingest discarded its resolved state. Now a
      // resolved review with the same content is preserved (resolved
      // wins), with array fields merged.
      const result = [...state.items]
      const indexById = new Map<string, number>()
      result.forEach((it, idx) => indexById.set(it.id, idx))

      for (const incoming of items) {
        const id = reviewIdFor(incoming)
        const existingIdx = indexById.get(id)

        if (existingIdx !== undefined) {
          const old = result[existingIdx]
          result[existingIdx] = {
            ...old, // preserves resolved / resolvedAction / createdAt / id
            description: incoming.description || old.description,
            sourcePath: incoming.sourcePath ?? old.sourcePath,
            affectedPages: unionField(old.affectedPages, incoming.affectedPages),
            searchQueries: unionField(old.searchQueries, incoming.searchQueries),
          }
        } else {
          // No same-title item. A differently-worded variant of an OPEN
          // item (same type, overlapping affectedPages) folds into it;
          // only a genuinely new review becomes a new row.
          const openIdx = findOpenOverlap(result, incoming)
          if (openIdx !== -1) {
            result[openIdx] = foldIntoOpenItem(result[openIdx], incoming)
          } else {
            result.push({ ...incoming, id, resolved: false, createdAt: Date.now() })
            indexById.set(id, result.length - 1)
          }
        }
      }

      return { items: result, generation: state.generation + 1 }
    }),

  setItems: (items) => {
    // Migrate-on-load: remap every item to its content-stable id,
    // collapsing any that share one. Old counter ids (review-N) and
    // their resolved state are folded in here (resolved wins), so a
    // resolved review keeps its resolution across the id-scheme change.
    // Computing the id from content (not the old id) makes this
    // idempotent — no migration-version flag needed.
    set((state) => ({
      items: normalizeReviewItems(items),
      generation: state.generation + 1,
    }))
  },

  resolveItem: (id, action) =>
    set((state) => ({
      items: state.items.map((item) =>
        item.id === id ? { ...item, resolved: true, resolvedAction: action } : item
      ),
      generation: state.generation + 1,
    })),

  dismissItem: (id) =>
    set((state) => ({
      items: state.items.filter((item) => item.id !== id),
      generation: state.generation + 1,
    })),

  clearResolved: () =>
    set((state) => ({
      items: state.items.filter((item) => !item.resolved),
      generation: state.generation + 1,
    })),
}))
