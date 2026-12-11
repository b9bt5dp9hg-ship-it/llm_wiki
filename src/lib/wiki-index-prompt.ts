/**
 * Prompt-sized view of `wiki/index.md`.
 *
 * Why this exists: the index of a real project is huge (Nachlass-Schollerer:
 * 538,528 chars; 1,649 Sources and 650 Queries lines carry 80 % of it) and
 * every ingest stage, Deep Research and the wikilink enricher put it into a
 * system prompt. The old bound kept the first 60 % / last 40 % of a 32,000
 * char window, which for such an index showed the Entities section, a tenth of
 * the Concepts and the tail of free-text notes: the model never saw Sources,
 * Queries, Synthesis or most Concepts, so it could not tell whether a page
 * already exists.
 *
 * What the prompts need from the index is the set of existing page names
 * (reuse canonical names, link only to existing pages). So an index that does
 * not fit is rendered as a compact, section-aware list of `- [[slug]]` lines:
 *
 *   Entities, Concepts, Comparisons, Synthesis, then Recently Updated, filled
 *   in that order until the budget is used. Sources and Queries (and any other
 *   section) are left out; descriptions are dropped. A closing note names what
 *   was omitted so the model does not read the list as complete.
 *
 * An index that already fits is returned unchanged. An index without any
 * recognised section that holds wikilinks keeps the previous head + tail cut.
 */

/** Character budget for the index part of a prompt (unchanged: 32,000). */
export const WIKI_INDEX_PROMPT_MAX_CHARS = 32_000

const MIN_BUDGET_CHARS = 1_000
/** Room kept free for the closing "omitted" note. */
const OMITTED_NOTE_RESERVE_CHARS = 700
const MAX_DROPPED_SECTIONS_NAMED = 6
const COMPACT_HEADER = "# Wiki Index (page names only)\n"

/** Section keys in the order they are filled. */
const PRIORITY_SECTION_KEYS = [
  "entities",
  "concepts",
  "comparisons",
  "synthesis",
  "recently updated",
] as const

interface IndexSection {
  /** Heading text as written, e.g. "Entities (207)". */
  heading: string
  /** Lower-cased heading without the trailing "(N)" count. */
  key: string
  slugs: string[]
}

const SECTION_HEADING_RE = /^##\s+(.+?)\s*$/
const BULLET_RE = /^\s*[-*+]\s/
const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/

function sectionKey(heading: string): string {
  return heading.replace(/\s*\(\d+\)\s*$/, "").trim().toLowerCase()
}

function parseSections(index: string): IndexSection[] {
  const sections: IndexSection[] = []
  let current: IndexSection | null = null
  for (const line of index.split("\n")) {
    const heading = SECTION_HEADING_RE.exec(line)
    if (heading) {
      current = { heading: heading[1], key: sectionKey(heading[1]), slugs: [] }
      sections.push(current)
      continue
    }
    if (!current || !BULLET_RE.test(line)) continue
    const link = WIKILINK_RE.exec(line)
    const slug = link?.[1].trim()
    if (slug) current.slugs.push(slug)
  }
  return sections
}

/** Same-named sections (a heading written twice) are treated as one. */
function mergeByKey(sections: IndexSection[]): Map<string, IndexSection> {
  const merged = new Map<string, IndexSection>()
  for (const section of sections) {
    const existing = merged.get(section.key)
    if (existing) existing.slugs.push(...section.slugs)
    else merged.set(section.key, { ...section, slugs: [...section.slugs] })
  }
  return merged
}

function headingWithCount(section: IndexSection): string {
  return /\(\d+\)\s*$/.test(section.heading)
    ? section.heading
    : `${section.heading} (${section.slugs.length})`
}

function compactIndex(index: string, safeMax: number): string | null {
  const merged = mergeByKey(parseSections(index))
  const priority = PRIORITY_SECTION_KEYS
    .map((key) => merged.get(key))
    .filter((section): section is IndexSection => !!section && section.slugs.length > 0)
  if (priority.length === 0) return null

  const reserve = Math.min(OMITTED_NOTE_RESERVE_CHARS, Math.floor(safeMax * 0.2))
  const limit = safeMax - reserve
  const seen = new Set<string>()
  const out: string[] = [COMPACT_HEADER]
  let used = COMPACT_HEADER.length
  let stop = false
  const omitted: string[] = []

  for (const section of priority) {
    const fresh: string[] = []
    const inSection = new Set<string>()
    for (const slug of section.slugs) {
      const key = slug.toLowerCase()
      if (seen.has(key) || inSection.has(key)) continue
      inSection.add(key)
      fresh.push(slug)
    }
    if (fresh.length === 0) continue
    if (stop) {
      omitted.push(`${section.heading}: ${fresh.length} more entries`)
      continue
    }

    const heading = `\n## ${section.heading}\n`
    const lines: string[] = []
    let sectionUsed = heading.length
    for (const slug of fresh) {
      const line = `- [[${slug}]]\n`
      if (used + sectionUsed + line.length > limit) break
      lines.push(line)
      sectionUsed += line.length
    }
    if (lines.length === 0) {
      stop = true
      omitted.push(`${section.heading}: ${fresh.length} more entries`)
      continue
    }
    out.push(heading, ...lines)
    used += sectionUsed
    for (const slug of fresh.slice(0, lines.length)) seen.add(slug.toLowerCase())
    if (lines.length < fresh.length) {
      stop = true
      omitted.push(`${section.heading}: ${fresh.length - lines.length} more entries`)
    }
  }

  const dropped = [...merged.values()]
    .filter((section) => !(PRIORITY_SECTION_KEYS as readonly string[]).includes(section.key) && section.slugs.length > 0)
    .sort((a, b) => b.slugs.length - a.slugs.length)
  for (const section of dropped.slice(0, MAX_DROPPED_SECTIONS_NAMED)) {
    omitted.push(headingWithCount(section))
  }
  if (dropped.length > MAX_DROPPED_SECTIONS_NAMED) {
    omitted.push(`${dropped.length - MAX_DROPPED_SECTIONS_NAMED} further sections`)
  }

  if (omitted.length > 0) {
    const note = `\n[...omitted for prompt budget: ${omitted.join("; ")}. Descriptions are dropped; pages not listed here may still exist in the wiki.]\n`
    const room = safeMax - used
    out.push(note.length <= room ? note : `${note.slice(0, Math.max(0, room - 3)).trimEnd()}…]\n`)
  }

  const result = out.join("")
  return result.length <= safeMax ? result : result.slice(0, safeMax)
}

/** Previous behaviour: first 60 % and last 40 % of the budget, middle cut. */
function headAndTail(index: string, safeMax: number): string {
  const marker = "\n\n[...middle of wiki index omitted for prompt budget...]\n\n"
  const available = Math.max(1, safeMax - marker.length)
  const headLength = Math.floor(available * 0.6)
  const tailLength = available - headLength
  const rawHead = index.slice(0, headLength)
  const rawTail = index.slice(-tailLength)
  const head = (rawHead.includes("\n") ? rawHead.replace(/\n[^\n]*$/, "") : rawHead).trimEnd()
  const tail = (rawTail.includes("\n") ? rawTail.replace(/^[^\n]*\n?/, "") : rawTail).trimStart()
  return `${head}${marker}${tail}`
}

/**
 * Bound `wiki/index.md` text for use inside a prompt. Small indexes pass
 * through unchanged; large ones become the compact page-name list described
 * above (or head + tail when the index has no recognisable structure).
 */
export function boundWikiIndexForPrompt(
  index: string,
  maxChars = WIKI_INDEX_PROMPT_MAX_CHARS,
): string {
  const safeMax = Math.max(MIN_BUDGET_CHARS, Math.floor(maxChars))
  if (index.length <= safeMax) return index
  return compactIndex(index, safeMax) ?? headAndTail(index, safeMax)
}
