import { describe, expect, it } from "vitest"
import {
  WIKI_INDEX_PROMPT_MAX_CHARS,
  boundWikiIndexForPrompt,
} from "./wiki-index-prompt"
import { buildNachlassLikeIndex } from "@/test-helpers/wiki-index-fixture"

function listedSlugs(text: string): Set<string> {
  return new Set(Array.from(text.matchAll(/\[\[([^\]|#]+)/g)).map((m) => m[1]))
}

describe("wiki index prompt — section-aware compaction (Nachlass-sized index)", () => {
  const fx = buildNachlassLikeIndex()

  it("fixture is as large as the real Nachlass index", () => {
    expect(fx.text.length).toBeGreaterThan(480_000)
  })

  it("keeps the 32,000 character budget constant", () => {
    expect(WIKI_INDEX_PROMPT_MAX_CHARS).toBe(32_000)
  })

  it("stays within the budget", () => {
    const bounded = boundWikiIndexForPrompt(fx.text)
    expect(bounded.length).toBeLessThanOrEqual(WIKI_INDEX_PROMPT_MAX_CHARS)
  })

  it("lists EVERY entity and EVERY concept", () => {
    const listed = listedSlugs(boundWikiIndexForPrompt(fx.text))
    const missingEntities = fx.entities.filter((s) => !listed.has(s))
    const missingConcepts = fx.concepts.filter((s) => !listed.has(s))
    expect(missingEntities).toEqual([])
    expect(missingConcepts).toEqual([])
  })

  it("lists the comparisons too", () => {
    const listed = listedSlugs(boundWikiIndexForPrompt(fx.text))
    expect(fx.comparisons.filter((s) => !listed.has(s))).toEqual([])
  })

  it("omits Sources and Queries entirely, but says so", () => {
    const bounded = boundWikiIndexForPrompt(fx.text)
    const listed = listedSlugs(bounded)
    expect(fx.sources.filter((s) => listed.has(s))).toEqual([])
    expect(fx.queries.filter((s) => listed.has(s))).toEqual([])
    expect(bounded).toContain("omitted for prompt budget")
    expect(bounded).toContain("Sources (1649)")
    expect(bounded).toContain("Queries (650)")
  })

  it("renders page names only: no descriptions, no free-text sections", () => {
    const bounded = boundWikiIndexForPrompt(fx.text)
    expect(bounded).not.toContain(" — ")
    expect(bounded).not.toContain("Beschreibung")
    expect(bounded).not.toContain("[[nachtrag")
    expect(bounded).not.toContain("[[journal")
    for (const line of bounded.split("\n")) {
      if (line.startsWith("- ")) expect(line).toMatch(/^- \[\[[^\]]+\]\]$/)
    }
  })

  it("orders sections Entities, Concepts, Comparisons, Synthesis", () => {
    const bounded = boundWikiIndexForPrompt(fx.text)
    const at = (heading: string) => bounded.indexOf(`## ${heading}`)
    expect(at("Entities")).toBeGreaterThan(-1)
    expect(at("Entities")).toBeLessThan(at("Concepts"))
    expect(at("Concepts")).toBeLessThan(at("Comparisons"))
    expect(at("Comparisons")).toBeLessThan(at("Synthesis"))
  })

  it("truncates a section that no longer fits and says how many entries are missing", () => {
    const bounded = boundWikiIndexForPrompt(fx.text)
    const listed = listedSlugs(bounded)
    const shown = fx.synthesis.filter((s) => listed.has(s)).length
    expect(shown).toBeGreaterThan(0)
    expect(shown).toBeLessThan(fx.synthesis.length)
    expect(bounded).toMatch(/Synthesis[^\n]*\d+ more/)
  })

  it("respects a tighter budget", () => {
    const bounded = boundWikiIndexForPrompt(fx.text, 8_000)
    expect(bounded.length).toBeLessThanOrEqual(8_000)
    expect(bounded).toContain("## Entities")
  })

  it("never goes below the 1,000 character floor of the old implementation", () => {
    const bounded = boundWikiIndexForPrompt(fx.text, 10)
    expect(bounded.length).toBeLessThanOrEqual(1_000)
    expect(bounded.length).toBeGreaterThan(100)
  })
})

describe("wiki index prompt — small cases", () => {
  it("returns an index that already fits unchanged", () => {
    const small = "# Wiki Index\n\n## Entities (1)\n\n- [[a]] — A\n"
    expect(boundWikiIndexForPrompt(small, 1_000)).toBe(small)
  })

  it("lists a page once even if it appears in Entities and Recently Updated", () => {
    const index = [
      "# Wiki Index",
      "## Sources (2)",
      ...Array.from({ length: 40 }, (_, i) => `- [[source-${i}]] — ${"x".repeat(40)}`),
      "## Recently Updated",
      "- [[alpha]] — Alpha",
      "- [[fresh-page]] — Fresh",
      "## Entities (2)",
      "- [[alpha]] — Alpha",
      "- [[beta]] — Beta",
    ].join("\n")
    const bounded = boundWikiIndexForPrompt(index, 1_000)
    expect(bounded.match(/\[\[alpha\]\]/g)).toHaveLength(1)
    expect(bounded).toContain("[[fresh-page]]")
    expect(bounded.indexOf("## Entities")).toBeLessThan(bounded.indexOf("## Recently Updated"))
    expect(bounded).not.toContain("[[source-0]]")
  })

  it("falls back to head + tail when the index has no recognised sections", () => {
    const index = ["# Index", ...Array.from({ length: 400 }, (_, i) => `- [[page-${i}]]`)].join("\n")
    const bounded = boundWikiIndexForPrompt(index, 1_000)
    expect(bounded.length).toBeLessThanOrEqual(1_000)
    expect(bounded).toContain("[[page-399]]")
    expect(bounded).toContain("middle of wiki index omitted")
  })

  it("falls back to head + tail when recognised sections hold no wikilinks", () => {
    const index = ["# Index", "## Entities", ...Array.from({ length: 300 }, (_, i) => `entity number ${i}`)].join("\n")
    const bounded = boundWikiIndexForPrompt(index, 1_000)
    expect(bounded).toContain("middle of wiki index omitted")
  })
})
