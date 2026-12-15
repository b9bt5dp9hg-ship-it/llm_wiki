/**
 * Sweep pending review items and auto-resolve those whose underlying
 * condition has been addressed by subsequent ingests.
 *
 * Triggered when the ingest queue drains. Two stages:
 *   1. Rule-based matching (filename / frontmatter title / affectedPages)
 *   2. LLM semantic judgment for remaining pending items. Each batch of
 *      reviews is shown the wiki pages that belong to ITS reviews (affected
 *      pages, names mentioned in title / description, direct wikilink
 *      targets), not an arbitrary prefix of the page list.
 *
 * Conservative: preserves contradiction / suggestion / confirm types
 * that need human judgment.
 */

import { listDirectory, readFile } from "@/commands/fs"
import { useReviewStore, type ReviewItem } from "@/stores/review-store"
import { useActivityStore } from "@/stores/activity-store"
import { useWikiStore } from "@/stores/wiki-store"
import { streamChat } from "@/lib/llm-client"
import type { FileNode } from "@/types/wiki"
import { normalizePath } from "@/lib/path-utils"
import { normalizeReviewTitle } from "@/lib/review-utils"
import { hasUsableLlm } from "@/lib/has-usable-llm"
import { getTaskLlmConfig } from "@/lib/llm-task-routing"
import { parseFrontmatter } from "@/lib/frontmatter"

// ── Types ─────────────────────────────────────────────────────────────────

interface WikiPageSummary {
  id: string // filename without .md
  title: string | null // from frontmatter
  /**
   * Normalized outgoing link targets (`[[wikilinks]]` in the page and the
   * frontmatter `related:` list): lowercase, alias / heading / folder / `.md`
   * stripped, de-duplicated, capped at MAX_LINKS_PER_PAGE. Used to pull the
   * direct neighbours of a relevant page into the LLM prompt.
   */
  links?: string[]
}

interface WikiIndex {
  byId: Set<string>
  byTitle: Set<string>
  pages: WikiPageSummary[]
}

// ── Helpers ────────────────────────────────────────────────────────────────

function flattenMdFiles(nodes: FileNode[]): FileNode[] {
  const files: FileNode[] = []
  for (const node of nodes) {
    if (node.is_dir && node.children) {
      files.push(...flattenMdFiles(node.children))
    } else if (!node.is_dir && node.name.endsWith(".md")) {
      files.push(node)
    }
  }
  return files
}

const WIKILINK_RE = /\[\[([^[\]\r\n]{1,200})\]\]/g
const MAX_LINKS_PER_PAGE = 64
/** Only the head of a page is scanned for links — bounds the cost on huge pages. */
const MAX_LINK_SCAN_CHARS = 100_000

/**
 * Reduce a wikilink / `related:` entry to the page it points at:
 * `[[folder/Some Page#heading|alias]]` → `some page`.
 */
function normalizeLinkTarget(raw: string): string {
  let t = raw.split("|")[0].split("#")[0].trim()
  const slash = t.lastIndexOf("/")
  if (slash >= 0) t = t.slice(slash + 1)
  return t.replace(/\.md$/i, "").replace(/\s+/g, " ").trim().toLowerCase()
}

/**
 * Outgoing link targets of a page: every `[[wikilink]]` in the content plus
 * the entries of a frontmatter `related:` list. Normalized, de-duplicated, in
 * order of appearance, capped.
 *
 * @internal Exported for unit tests only.
 */
export function extractLinkTargets(content: string, related?: string | string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (raw: string) => {
    if (out.length >= MAX_LINKS_PER_PAGE) return
    const target = normalizeLinkTarget(raw)
    if (!target || seen.has(target)) return
    seen.add(target)
    out.push(target)
  }

  const head = content.length > MAX_LINK_SCAN_CHARS ? content.slice(0, MAX_LINK_SCAN_CHARS) : content
  for (const m of head.matchAll(WIKILINK_RE)) add(m[1])

  const relatedList = Array.isArray(related) ? related : typeof related === "string" ? [related] : []
  for (const entry of relatedList) {
    if (typeof entry !== "string") continue
    add(entry.replace(/^\s*\[\[/, "").replace(/\]\]\s*$/, ""))
  }
  return out
}

/** Build an index of wiki pages: id (filename without .md) + title → normalized */
export async function buildWikiIndex(projectPath: string): Promise<WikiIndex> {
  const pp = normalizePath(projectPath)
  const byId = new Set<string>()
  const byTitle = new Set<string>()
  const pages: WikiPageSummary[] = []

  try {
    const tree = await listDirectory(`${pp}/wiki`)
    const files = flattenMdFiles(tree)

    for (const file of files) {
      const id = file.name.replace(/\.md$/, "").toLowerCase()
      byId.add(id)

      let title: string | null = null
      let links: string[] = []
      try {
        const content = await readFile(file.path)
        const frontmatter = parseFrontmatter(content).frontmatter
        const fmTitle = frontmatter?.title
        if (typeof fmTitle === "string" && fmTitle.trim()) {
          title = fmTitle.trim()
          byTitle.add(title.toLowerCase())
        }
        links = extractLinkTargets(content, frontmatter?.related)
      } catch {
        // skip unreadable files
      }

      pages.push(links.length > 0 ? { id, title, links } : { id, title })
    }
  } catch {
    // no wiki directory yet
  }

  return { byId, byTitle, pages }
}

/**
 * Extract candidate page names from a review item's title / description.
 * Conservative — only flags items where we can confidently identify a page name.
 */
function extractCandidateNames(item: ReviewItem): string[] {
  const names = new Set<string>()

  // The review title itself is often the missing page name
  // e.g. "Missing page: 注意力机制" or "注意力机制"
  const cleaned = normalizeReviewTitle(item.title)
  if (cleaned && cleaned.length <= 100) {
    names.add(cleaned)
  }

  // Also check affectedPages — these reference files directly
  for (const page of item.affectedPages ?? []) {
    const base = page.split("/").pop()?.replace(/\.md$/, "")
    if (base) names.add(base.toLowerCase())
  }

  return Array.from(names)
}

/** Check if a candidate name matches an existing wiki page */
function pageExists(name: string, index: WikiIndex): boolean {
  const normalized = name.trim().toLowerCase()
  if (!normalized) return false

  // Exact filename match (kebab-case or matching existing id)
  if (index.byId.has(normalized)) return true
  if (index.byId.has(normalized.replace(/\s+/g, "-"))) return true

  // Exact title match (from frontmatter)
  if (index.byTitle.has(normalized)) return true

  return false
}

/**
 * Extract a JSON object from an LLM response.
 *
 * Handles:
 *   - Bare JSON: `{...}`
 *   - Fenced: ` ```json\n{...}\n``` ` or single-line ` ```{...}``` `
 *   - Wrapped in prose: find the first balanced `{...}` object via brace depth
 *
 * Returns empty string if no balanced object is found.
 *
 * @internal Exported for unit tests only.
 */
export function extractJsonObject(raw: string): string {
  let text = raw.trim()

  // Strip an opening ```json or ``` fence (with or without newline)
  text = text.replace(/^```(?:json)?\s*/i, "")
  // Strip a trailing ``` fence
  text = text.replace(/\s*```\s*$/i, "")
  text = text.trim()

  // Walk brace depth to find the first complete {...}, respecting strings/escapes
  const start = text.indexOf("{")
  if (start === -1) return ""

  let depth = 0
  let inString = false
  let escape = false

  for (let i = start; i < text.length; i++) {
    const ch = text[i]

    if (escape) {
      escape = false
      continue
    }
    if (ch === "\\" && inString) {
      escape = true
      continue
    }
    if (ch === '"') {
      inString = !inString
      continue
    }
    if (inString) continue

    if (ch === "{") depth++
    else if (ch === "}") {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }

  return ""
}

const JUDGE_BATCH_SIZE = 40
const MAX_JUDGE_BATCHES = 5
/** Most pages listed in one judge prompt. */
export const MAX_PAGES_IN_PROMPT = 300
/** Character budget for the page list of one judge prompt (lines + newlines). */
export const MAX_PAGE_LIST_CHARS = 24_000
/** Titles longer than this are cut in the prompt line. */
const MAX_PAGE_TITLE_CHARS = 120

// ── Relevant pages per batch ──────────────────────────────────────────────

/** Relevance scores: higher = listed earlier. */
const SCORE_AFFECTED = 100 // named in the review's affectedPages
const SCORE_MENTIONED = 60 // page slug / title appears in the review's title or description
const SCORE_CONTAINS_TITLE = 40 // the review's title appears inside the page slug / title
const SCORE_LINKED = 20 // direct wikilink target of a page above

/** Shortest page name that may match on its own (CJK names: 2). */
const MIN_NAME_CHARS = 3
const MIN_NAME_CHARS_CJK = 2
/** Shortest review title that may be searched inside page names. */
const MIN_REVIEW_TITLE_CHARS = 4
/** Review description part searched for page names. */
const MAX_DESCRIPTION_SCAN_CHARS = 2000

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const WORD_CHAR_RE = /^[\p{L}\p{N}]$/u

/** Lowercase; hyphens / underscores / whitespace become single spaces. */
function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[-_\s]+/g, " ").trim()
}

function charCount(s: string): number {
  return Array.from(s).length
}

function isUsableName(name: string): boolean {
  if (!name) return false
  const n = charCount(name)
  return n >= MIN_NAME_CHARS || (n >= MIN_NAME_CHARS_CJK && CJK_RE.test(name))
}

/** A letter or digit of a script that is written with spaces between words. */
function isWordChar(ch: string | undefined): boolean {
  return !!ch && WORD_CHAR_RE.test(ch) && !CJK_RE.test(ch)
}

function lastCodePoint(s: string): string | undefined {
  const chars = Array.from(s.slice(-2))
  return chars[chars.length - 1]
}

function firstCodePoint(s: string): string | undefined {
  return Array.from(s.slice(0, 2))[0]
}

/**
 * Does `needle` occur in `haystack` as a whole word / phrase? Both are
 * already normalized. Latin-style words must not continue into a longer word
 * (`cat` is not in `category`); CJK text has no word boundaries to check.
 */
function containsPhrase(haystack: string, needle: string): boolean {
  if (!needle) return false
  const needleFirst = firstCodePoint(needle)
  const needleLast = lastCodePoint(needle)
  let from = 0
  for (;;) {
    const at = haystack.indexOf(needle, from)
    if (at === -1) return false
    const before = at > 0 ? lastCodePoint(haystack.slice(Math.max(0, at - 2), at)) : undefined
    const after = firstCodePoint(haystack.slice(at + needle.length, at + needle.length + 2))
    const blockedBefore = isWordChar(needleFirst) && isWordChar(before)
    const blockedAfter = isWordChar(needleLast) && isWordChar(after)
    if (!blockedBefore && !blockedAfter) return true
    from = at + 1
  }
}

function affectedBase(page: string): string {
  const base = page.split("/").pop() ?? ""
  return base.replace(/\.md$/i, "").trim().toLowerCase()
}

function formatPageLine(p: WikiPageSummary): string {
  if (!p.title) return `- ${p.id}`
  const title =
    charCount(p.title) > MAX_PAGE_TITLE_CHARS
      ? Array.from(p.title).slice(0, MAX_PAGE_TITLE_CHARS).join("") + "…"
      : p.title
  return `- ${p.id}  (title: ${title})`
}

/** Take pages in order while they fit the count and character limits. */
function takeWithinLimits(
  pages: WikiPageSummary[],
  maxPages: number,
  maxChars: number,
): WikiPageSummary[] {
  const out: WikiPageSummary[] = []
  let chars = 0
  for (const p of pages) {
    if (out.length >= maxPages) break
    const cost = formatPageLine(p).length + 1 // + newline
    if (chars + cost > maxChars) break
    chars += cost
    out.push(p)
  }
  return out
}

export interface PageSelection {
  pages: WikiPageSummary[]
  /** true: pages were picked for the batch; false: fallback to the first pages in directory order. */
  filtered: boolean
}

/**
 * Pick the wiki pages the LLM needs to judge `batch`: the pages named in the
 * reviews' affectedPages, pages whose slug or title appears in a review's
 * title / description (or the other way round for the title), and the direct
 * wikilink targets of those pages. Ordered by relevance (then directory
 * order), bounded by a page count and a character budget. When nothing
 * matches, the first pages in directory order are returned (`filtered:
 * false`) — the behaviour before relevance selection existed.
 *
 * @internal Exported for unit tests only.
 */
export function selectPagesForBatch(
  batch: ReviewItem[],
  index: WikiIndex,
  limits: { maxPages?: number; maxChars?: number } = {},
): PageSelection {
  const maxPages = limits.maxPages ?? MAX_PAGES_IN_PROMPT
  const maxChars = limits.maxChars ?? MAX_PAGE_LIST_CHARS
  const fallback = (): PageSelection => ({
    pages: takeWithinLimits(index.pages.slice(0, maxPages), maxPages, maxChars),
    filtered: false,
  })
  if (batch.length === 0 || index.pages.length === 0) return fallback()

  // Lookup tables: page id / title → positions in index.pages.
  const byId = new Map<string, number[]>()
  const byTitle = new Map<string, number[]>()
  const push = (m: Map<string, number[]>, key: string, i: number) => {
    const list = m.get(key)
    if (list) list.push(i)
    else m.set(key, [i])
  }
  index.pages.forEach((p, i) => {
    push(byId, p.id, i)
    if (p.title) push(byTitle, p.title.toLowerCase(), i)
  })

  const score = new Array<number>(index.pages.length).fill(0)
  const hits = new Array<number>(index.pages.length).fill(0)
  const touch = (i: number, s: number, seen: Set<number>) => {
    if (s > score[i]) score[i] = s
    if (!seen.has(i)) {
      seen.add(i)
      hits[i]++
    }
  }

  // Direct matches, per review.
  const names = index.pages.map((p) => ({
    id: normalizeText(p.id),
    title: p.title ? normalizeText(p.title) : "",
  }))
  for (const item of batch) {
    const seen = new Set<number>()

    for (const page of item.affectedPages ?? []) {
      const base = affectedBase(page)
      if (!base) continue
      for (const i of byId.get(base) ?? byId.get(base.replace(/\s+/g, "-")) ?? []) {
        touch(i, SCORE_AFFECTED, seen)
      }
      for (const i of byTitle.get(base) ?? []) touch(i, SCORE_AFFECTED, seen)
    }

    const reviewTitle = normalizeText(normalizeReviewTitle(item.title))
    const haystack = normalizeText(
      `${item.title}\n${(item.description ?? "").slice(0, MAX_DESCRIPTION_SCAN_CHARS)}`,
    )
    const searchTitleInNames = charCount(reviewTitle) >= MIN_REVIEW_TITLE_CHARS

    for (let i = 0; i < names.length; i++) {
      const { id, title } = names[i]
      if (
        (isUsableName(id) && containsPhrase(haystack, id)) ||
        (isUsableName(title) && containsPhrase(haystack, title))
      ) {
        touch(i, SCORE_MENTIONED, seen)
      } else if (
        searchTitleInNames &&
        (containsPhrase(id, reviewTitle) || (title !== "" && containsPhrase(title, reviewTitle)))
      ) {
        touch(i, SCORE_CONTAINS_TITLE, seen)
      }
    }
  }

  const matched: number[] = []
  for (let i = 0; i < score.length; i++) if (score[i] > 0) matched.push(i)
  if (matched.length === 0) return fallback()

  // Direct link targets of the matched pages.
  for (const i of matched) {
    const seen = new Set<number>()
    for (const target of index.pages[i].links ?? []) {
      const targets = [
        ...(byId.get(target) ?? byId.get(target.replace(/\s+/g, "-")) ?? []),
        ...(byTitle.get(target) ?? []),
      ]
      for (const j of targets) {
        if (j !== i) touch(j, SCORE_LINKED, seen)
      }
    }
  }

  const order: number[] = []
  for (let i = 0; i < score.length; i++) if (score[i] > 0) order.push(i)
  order.sort((a, b) => score[b] - score[a] || hits[b] - hits[a] || a - b)

  return {
    pages: takeWithinLimits(
      order.map((i) => index.pages[i]),
      maxPages,
      maxChars,
    ),
    filtered: true,
  }
}

/**
 * Ask the LLM to judge a single batch of pending reviews. Returns the set of
 * resolved review IDs (subset of the batch's IDs).
 *
 * Conservative: returns empty set on any error (network, parse, config missing,
 * aborted).
 */
async function judgeBatch(
  batch: ReviewItem[],
  index: WikiIndex,
  signal?: AbortSignal,
): Promise<Set<string>> {
  if (batch.length === 0 || signal?.aborted) return new Set()

  const llmConfig = getTaskLlmConfig("ingest")
  if (!hasUsableLlm(llmConfig)) return new Set()

  const selection = selectPagesForBatch(batch, index)
  const pageList = selection.pages.map(formatPageLine).join("\n")
  const pageHeader = selection.filtered
    ? `Wiki pages selected for these review items (filename, optional title) — ${selection.pages.length} of ${index.pages.length} pages, chosen by affected pages, names mentioned in the items and direct wikilinks; the remaining pages are not listed:`
    : "Current wiki pages (filename, optional title):"

  const reviewList = batch
    .map((r) => {
      const affected = r.affectedPages?.length ? ` | affected: ${r.affectedPages.join(", ")}` : ""
      const desc = r.description ? ` — ${r.description.slice(0, 200)}` : ""
      return `- id=${r.id} [${r.type}] "${r.title}"${desc}${affected}`
    })
    .join("\n")

  const prompt = [
    "You are cleaning up a stale review queue for a personal wiki.",
    "After recent ingests, some review items may no longer be valid because the missing page now exists, the duplicate was resolved, or the referenced concept has been added.",
    "",
    pageHeader,
    pageList || "(no pages yet)",
    "",
    "Pending review items to judge:",
    reviewList,
    "",
    "For each review item, decide whether the underlying condition has been RESOLVED by the current wiki state.",
    "Be conservative: only mark as resolved if you are confident the concern no longer applies.",
    "For contradictions, confirmations, or human-judgment items, default to keeping them pending.",
    "",
    'Respond with ONLY a JSON object in this exact shape: {"resolved": ["id1", "id2"]}',
    'If none of the items are resolved, return exactly: {"resolved": []}',
    "Do not wrap in markdown fences. Do not add commentary.",
  ].join("\n")

  let raw = ""
  let hadError = false

  try {
    await streamChat(
      llmConfig,
      [{ role: "user", content: prompt }],
      {
        onToken: (token) => {
          raw += token
        },
        onDone: () => {},
        onError: (err) => {
          hadError = true
          console.warn("[Sweep Reviews] LLM error:", err.message)
        },
      },
      signal,
    )
  } catch (err) {
    console.warn("[Sweep Reviews] LLM call failed:", err)
    return new Set()
  }

  if (hadError || signal?.aborted || !raw.trim()) return new Set()

  try {
    const cleaned = extractJsonObject(raw)
    if (!cleaned) {
      console.warn("[Sweep Reviews] No JSON object in response:", raw.slice(0, 300))
      return new Set()
    }
    const parsed = JSON.parse(cleaned) as { resolved?: unknown }
    if (!parsed || !Array.isArray(parsed.resolved)) return new Set()

    const validIds = new Set(batch.map((i) => i.id))
    const resolved = new Set<string>()
    for (const id of parsed.resolved) {
      if (typeof id === "string" && validIds.has(id)) {
        resolved.add(id)
      }
    }
    return resolved
  } catch (err) {
    console.warn("[Sweep Reviews] Failed to parse LLM response:", err, raw.slice(0, 300))
    return new Set()
  }
}

/**
 * Judge all remaining pending reviews by processing them in batches.
 *
 * - Caps at MAX_JUDGE_BATCHES to avoid unbounded LLM calls per drain.
 * - Breaks early if a batch resolves nothing (likely nothing else will either).
 * - Stops immediately on abort.
 */
async function llmJudgeReviews(
  pending: ReviewItem[],
  index: WikiIndex,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const resolved = new Set<string>()
  if (pending.length === 0) return resolved

  const remaining = [...pending]
  let batches = 0

  while (remaining.length > 0 && batches < MAX_JUDGE_BATCHES) {
    if (signal?.aborted) break
    const batch = remaining.splice(0, JUDGE_BATCH_SIZE)
    const batchResolved = await judgeBatch(batch, index, signal)
    batches++

    if (batchResolved.size === 0) {
      // Nothing resolved in this batch — further batches likely same result.
      break
    }
    for (const id of batchResolved) resolved.add(id)
  }

  return resolved
}

// ── Main ──────────────────────────────────────────────────────────────────

/**
 * Returns true if the given path still matches the currently-open project.
 * Used to bail mid-sweep if the user has switched projects under us —
 * the sweep's wiki index is for the old project and would falsely match
 * the new project's reviews if we kept going.
 */
function matchesCurrentProject(projectPath: string): boolean {
  const current = useWikiStore.getState().project?.path
  if (!current) return false
  return normalizePath(current) === normalizePath(projectPath)
}

/**
 * Scan pending review items and auto-resolve those whose condition
 * no longer holds. Called when the ingest queue drains.
 *
 * Guards against two races:
 *   - `signal` aborted mid-flight (e.g. project switch triggered clearQueueState)
 *   - The current project changed while we were awaiting I/O — the wiki index
 *     we built is for the wrong project and must not be applied.
 */
export async function sweepResolvedReviews(
  projectPath: string,
  signal?: AbortSignal,
): Promise<number> {
  if (signal?.aborted) return 0
  if (!matchesCurrentProject(projectPath)) return 0

  const store = useReviewStore.getState()
  const pending = store.items.filter((i) => !i.resolved)

  if (pending.length === 0) return 0

  const index = await buildWikiIndex(projectPath)

  // Re-check after async I/O: user may have switched projects while we
  // were reading the wiki directory.
  if (signal?.aborted || !matchesCurrentProject(projectPath)) return 0

  let ruleResolved = 0
  const stillPending: ReviewItem[] = []

  // Stage 1: rule-based matching
  for (const item of pending) {
    // Bail mid-loop on project switch / abort — applying rules to new
    // project's reviews with old project's wiki index would corrupt state.
    if (signal?.aborted || !matchesCurrentProject(projectPath)) return ruleResolved

    let resolvedByRule = false

    if (item.type === "missing-page") {
      const names = extractCandidateNames(item)
      if (names.length > 0 && names.some((n) => pageExists(n, index))) {
        store.resolveItem(item.id, "auto-resolved")
        ruleResolved++
        resolvedByRule = true
      }
    } else if (item.type === "duplicate") {
      // If any affected page no longer exists, the duplicate situation changed —
      // auto-resolve (user or cascade-delete took care of it).
      const affected = item.affectedPages ?? []
      if (affected.length > 0) {
        const allStillExist = affected.every((p) => {
          const base = p.split("/").pop()?.replace(/\.md$/, "").toLowerCase()
          return base ? index.byId.has(base) : false
        })
        if (!allStillExist) {
          store.resolveItem(item.id, "auto-resolved")
          ruleResolved++
          resolvedByRule = true
        }
      }
    }

    if (!resolvedByRule) {
      stillPending.push(item)
    }
  }

  // Stage 2: LLM semantic judgment on what's left
  let llmResolved = 0
  const activity = useActivityStore.getState()
  let activityId: string | null = null

  if (stillPending.length > 0 && !signal?.aborted && matchesCurrentProject(projectPath)) {
    // Surface a running indicator so a multi-second LLM judgment doesn't
    // feel like the app froze.
    activityId = activity.addItem({
      type: "query",
      title: "Review cleanup",
      status: "running",
      detail: `Judging ${stillPending.length} pending review${stillPending.length > 1 ? "s" : ""}…`,
      filesWritten: [],
    })

    try {
      const resolvedIds = await llmJudgeReviews(stillPending, index, signal)
      // Final guard: do not write results if the user switched projects
      // or aborted between the LLM call starting and finishing.
      if (!signal?.aborted && matchesCurrentProject(projectPath)) {
        for (const id of resolvedIds) {
          store.resolveItem(id, "llm-judged")
          llmResolved++
        }
      }
    } catch (err) {
      activity.updateItem(activityId, {
        status: "error",
        detail: `Review cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
      })
      activityId = null
    }
  }

  const total = ruleResolved + llmResolved
  const parts: string[] = []
  if (ruleResolved > 0) parts.push(`${ruleResolved} by rules`)
  if (llmResolved > 0) parts.push(`${llmResolved} by LLM`)
  const detail = total > 0
    ? `Auto-resolved ${total} stale review item${total > 1 ? "s" : ""} (${parts.join(", ")})`
    : "No stale review items to clean up"

  if (activityId !== null) {
    activity.updateItem(activityId, {
      status: signal?.aborted ? "error" : "done",
      detail: signal?.aborted ? "Review cleanup cancelled" : detail,
    })
  } else if (total > 0) {
    // Rule-only path: no in-progress indicator was shown, add a done item.
    activity.addItem({
      type: "query",
      title: "Review cleanup",
      status: "done",
      detail,
      filesWritten: [],
    })
  }

  if (total > 0) console.log(`[Sweep Reviews] ${detail}`)

  return total
}
