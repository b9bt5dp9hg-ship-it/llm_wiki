/**
 * Large wiki/index.md fixture shaped like the real Nachlass-Schollerer index
 * (538k chars): the same sections in the same order, entry counts and
 * realistic slug / description lengths. Deterministic, no randomness.
 */

export interface WikiIndexFixture {
  text: string
  entities: string[]
  concepts: string[]
  comparisons: string[]
  synthesis: string[]
  sources: string[]
  queries: string[]
  recent: string[]
}

const FILLER =
  "akte-gericht-nachlass-vermieter-grundbuch-verwaltung-gesellschaft-erbschein-schreiben-"

function slugs(prefix: string, count: number, length: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    `${prefix}${String(i).padStart(4, "0")}-${FILLER.repeat(4)}`.slice(0, length),
  )
}

function lines(slugList: string[], descriptionLength: number): string[] {
  return slugList.map((slug, i) => {
    const description = `Beschreibung ${i} ${"Text ".repeat(60)}`.slice(0, descriptionLength)
    return `- [[${slug}]] — ${description}`
  })
}

export function buildNachlassLikeIndex(): WikiIndexFixture {
  const journal = slugs("journal", 9, 30)
  const entities = slugs("entity", 207, 37)
  const concepts = slugs("concept", 385, 47)
  const sources = slugs("source", 1649, 84)
  const queries = slugs("query", 650, 78)
  const comparisons = slugs("comparison", 7, 30)
  const synthesis = slugs("synthesis", 170, 67)
  // "Recently Updated" repeats some pages that are already listed elsewhere.
  const recent = [
    ...entities.slice(0, 10),
    ...sources.slice(0, 10),
    ...slugs("recent", 13, 40),
  ]
  const nachtraege = [1, 2, 3].map((n) => slugs(`nachtrag${n}-`, 20, 60))

  const text = [
    "# Wiki Index",
    "",
    "## Arbeitsjournal und Übersichten (9)",
    "",
    ...lines(journal, 60),
    "",
    "## Entities (207)",
    "",
    ...lines(entities, 36),
    "",
    "## Concepts (385)",
    "",
    ...lines(concepts, 52),
    "",
    "## Sources (1649)",
    "",
    ...lines(sources, 100),
    "",
    "## Queries (650)",
    "",
    ...lines(queries, 96),
    "",
    "## Comparisons (7)",
    "",
    ...lines(comparisons, 30),
    "",
    "## Synthesis (170)",
    "",
    ...lines(synthesis, 90),
    "",
    "## Recently Updated",
    "",
    ...lines(recent, 70),
    ...nachtraege.flatMap((list, n) => [
      "",
      `## Nachtrag ${n + 1} (Prüfung offener Reviews)`,
      "",
      ...lines(list, 200),
    ]),
    "",
  ].join("\n")

  return { text, entities, concepts, comparisons, synthesis, sources, queries, recent }
}
