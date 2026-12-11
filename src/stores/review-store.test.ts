import { describe, it, expect, beforeEach } from "vitest"
import { normalizeReviewItems, useReviewStore, reviewIdFor, type ReviewItem } from "./review-store"

// Minimal builder so each test only specifies what it cares about.
function makeInput(overrides: Partial<Omit<ReviewItem, "id" | "resolved" | "createdAt">> = {}) {
  return {
    type: "missing-page" as ReviewItem["type"],
    title: "Attention",
    description: "description",
    options: [],
    ...overrides,
  }
}

// Reset the store between tests — Zustand stores are module-level singletons.
beforeEach(() => {
  useReviewStore.setState({ items: [] })
})

describe("reviewIdFor — content-stable id", () => {
  it("is identical for the same type + normalized title (survives regeneration)", () => {
    // "Missing page: Attention" and "缺失页面: Attention" normalize equal.
    expect(reviewIdFor({ type: "missing-page", title: "Missing page: Attention" }))
      .toBe(reviewIdFor({ type: "missing-page", title: "缺失页面: Attention" }))
  })

  it("matches the API stable-id fixtures", () => {
    expect(reviewIdFor({ type: "missing-page", title: "Missing page: Attention" }))
      .toBe("review-dbdcf949")
    expect(reviewIdFor({ type: "missing-page", title: "Missing page Attention" }))
      .toBe("review-fa5d9960")
    expect(reviewIdFor({ type: "missing-page", title: "疑似重复 注意力" }))
      .toBe("review-d2dacda0")
  })

  it("differs across types", () => {
    expect(reviewIdFor({ type: "missing-page", title: "Attention" }))
      .not.toBe(reviewIdFor({ type: "duplicate", title: "Attention" }))
  })

  it("differs across distinct titles", () => {
    expect(reviewIdFor({ type: "missing-page", title: "Attention" }))
      .not.toBe(reviewIdFor({ type: "missing-page", title: "Transformer" }))
  })

  it("does not depend on sourcePath (file moves keep the id stable)", () => {
    // reviewIdFor only takes type + title; sourcePath cannot affect it.
    const a = reviewIdFor({ type: "missing-page", title: "Attention" })
    const b = reviewIdFor({ type: "missing-page", title: "Attention" })
    expect(a).toBe(b)
  })
})

describe("review-store addItem", () => {
  it("adds a single item with content-stable id and resolved=false", () => {
    useReviewStore.getState().addItem(makeInput())
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].id).toBe(reviewIdFor(makeInput()))
    expect(items[0].resolved).toBe(false)
    expect(items[0].createdAt).toBeTypeOf("number")
  })

  it("dedupes same-content items (stable id identity), keeps distinct ones", () => {
    const store = useReviewStore.getState()
    store.addItem(makeInput({ title: "Same" }))
    store.addItem(makeInput({ title: "Same" }))
    expect(useReviewStore.getState().items).toHaveLength(1)
    store.addItem(makeInput({ title: "Different" }))
    expect(useReviewStore.getState().items).toHaveLength(2)
  })

  it("does not revive a resolved item when the same content is added again", () => {
    const store = useReviewStore.getState()
    store.addItem(makeInput({ title: "Attention" }))
    const id = useReviewStore.getState().items[0].id
    store.resolveItem(id, "user-resolved")
    store.addItem(makeInput({ title: "Attention" }))
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].resolved).toBe(true)
    expect(items[0].resolvedAction).toBe("user-resolved")
  })
})

describe("review-store addItems dedupe", () => {
  it("merges two incoming items with the same type + normalized title", () => {
    useReviewStore.getState().addItems([
      makeInput({ title: "Missing page: Attention", affectedPages: ["a.md"] }),
      makeInput({ title: "缺失页面: Attention", affectedPages: ["b.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].affectedPages).toEqual(expect.arrayContaining(["a.md", "b.md"]))
  })

  it("merges against existing pending items", () => {
    useReviewStore.getState().addItems([
      makeInput({ title: "Attention", affectedPages: ["x.md"] }),
    ])
    useReviewStore.getState().addItems([
      makeInput({ title: "Missing page: Attention", affectedPages: ["y.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].affectedPages).toEqual(expect.arrayContaining(["x.md", "y.md"]))
  })

  it("does NOT merge across different types", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "missing-page", title: "Attention" }),
      makeInput({ type: "duplicate", title: "Attention" }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(2)
  })

  it("MERGES into a resolved item and preserves its resolved state (resolved wins)", () => {
    // This is the core fix: re-surfacing a review during ingest must NOT
    // discard its resolution. The same-content item folds into the
    // resolved one (same id), keeping resolved + merging new pages.
    const store = useReviewStore.getState()
    store.addItems([makeInput({ title: "Attention" })])
    const oldId = useReviewStore.getState().items[0].id
    store.resolveItem(oldId, "user-resolved")
    store.addItems([makeInput({ title: "Attention", affectedPages: ["new.md"] })])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].id).toBe(oldId)
    expect(items[0].resolved).toBe(true)
    expect(items[0].resolvedAction).toBe("user-resolved")
    expect(items[0].affectedPages).toEqual(["new.md"])
  })

  it("covers contradiction type", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "contradiction", title: "Conflict A", affectedPages: ["a.md"] }),
      makeInput({ type: "contradiction", title: "Conflict A", affectedPages: ["b.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].affectedPages).toEqual(expect.arrayContaining(["a.md", "b.md"]))
  })

  it("covers confirm type", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "Confirm X" }),
      makeInput({ type: "confirm", title: "Confirm X" }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(1)
  })

  it("prefers the newer non-empty description on merge", () => {
    useReviewStore.getState().addItems([makeInput({ title: "A", description: "old desc" })])
    useReviewStore.getState().addItems([makeInput({ title: "A", description: "new desc" })])
    expect(useReviewStore.getState().items[0].description).toBe("new desc")
  })

  it("keeps old description if incoming is empty", () => {
    useReviewStore.getState().addItems([makeInput({ title: "A", description: "keep me" })])
    useReviewStore.getState().addItems([makeInput({ title: "A", description: "" })])
    expect(useReviewStore.getState().items[0].description).toBe("keep me")
  })

  it("deduplicates affectedPages within the merge", () => {
    useReviewStore.getState().addItems([makeInput({ title: "A", affectedPages: ["x.md", "y.md"] })])
    useReviewStore.getState().addItems([makeInput({ title: "A", affectedPages: ["y.md", "z.md"] })])
    expect(useReviewStore.getState().items[0].affectedPages).toEqual(["x.md", "y.md", "z.md"])
  })

  it("merges searchQueries without duplicates", () => {
    useReviewStore.getState().addItems([makeInput({ title: "A", searchQueries: ["q1"] })])
    useReviewStore.getState().addItems([makeInput({ title: "A", searchQueries: ["q1", "q2"] })])
    expect(useReviewStore.getState().items[0].searchQueries).toEqual(["q1", "q2"])
  })

  it("sets affectedPages to undefined when the merged result is empty", () => {
    useReviewStore.getState().addItems([makeInput({ title: "A" }), makeInput({ title: "A" })])
    expect(useReviewStore.getState().items[0].affectedPages).toBeUndefined()
  })

  it("handles many incoming items at once, merging same-key pairs", () => {
    useReviewStore.getState().addItems([
      makeInput({ title: "A", affectedPages: ["1.md"] }),
      makeInput({ title: "A", affectedPages: ["2.md"] }),
      makeInput({ title: "B", affectedPages: ["3.md"] }),
      makeInput({ title: "A", affectedPages: ["4.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(2)
    const a = items.find((i) => i.title.toLowerCase().includes("a"))
    const b = items.find((i) => i.title.toLowerCase().includes("b"))
    expect(a?.affectedPages).toEqual(["1.md", "2.md", "4.md"])
    expect(b?.affectedPages).toEqual(["3.md"])
  })

  it("invariant: after addItems, every item has a unique stable id", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "missing-page", title: "Missing page: Foo" }),
      makeInput({ type: "missing-page", title: "缺失页面: Foo" }),
      makeInput({ type: "missing-page", title: "Foo" }),
      makeInput({ type: "duplicate", title: "Foo" }),
      makeInput({ type: "duplicate", title: "Duplicate page: Foo" }),
    ])
    const ids = useReviewStore.getState().items.map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe("review-store setItems — migrate-on-load", () => {
  it("remaps old counter ids to content-stable ids", () => {
    useReviewStore.getState().setItems([
      { ...makeInput({ title: "Attention" }), id: "review-6", resolved: false, createdAt: 1 },
    ])
    const item = useReviewStore.getState().items[0]
    expect(item.id).toBe(reviewIdFor({ type: "missing-page", title: "Attention" }))
  })

  it("collapses two old items with identical content into one — resolved wins", () => {
    // Acceptance: two counter-id rows for the same review (one resolved)
    // must fold into a single resolved item on load.
    useReviewStore.getState().setItems([
      {
        ...makeInput({ title: "Attention", affectedPages: ["a.md"] }),
        id: "review-6",
        resolved: false,
        createdAt: 5,
      },
      {
        ...makeInput({ title: "Missing page: Attention", affectedPages: ["b.md"] }),
        id: "review-99",
        resolved: true,
        resolvedAction: "user-resolved",
        createdAt: 2,
      },
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].resolved).toBe(true)
    expect(items[0].resolvedAction).toBe("user-resolved")
    expect(items[0].affectedPages).toEqual(expect.arrayContaining(["a.md", "b.md"]))
    expect(items[0].createdAt).toBe(2) // earliest
  })

  it("preserves a later duplicate resolvedAction when the first resolved item lacks one", () => {
    const normalized = normalizeReviewItems([
      {
        ...makeInput({ title: "Attention" }),
        id: "review-1",
        resolved: true,
        createdAt: 1,
      },
      {
        ...makeInput({ title: "Missing page: Attention" }),
        id: "review-2",
        resolved: true,
        resolvedAction: "user-resolved",
        createdAt: 2,
      },
    ])

    expect(normalized).toHaveLength(1)
    expect(normalized[0].resolved).toBe(true)
    expect(normalized[0].resolvedAction).toBe("user-resolved")
  })

  it("merges options when duplicate legacy items collapse", () => {
    const normalized = normalizeReviewItems([
      {
        ...makeInput({
          title: "Attention",
          options: [{ label: "Create", action: "create" }],
        }),
        id: "review-1",
        resolved: false,
        createdAt: 1,
      },
      {
        ...makeInput({
          title: "Missing page: Attention",
          options: [{ label: "Skip", action: "skip" }],
        }),
        id: "review-2",
        resolved: false,
        createdAt: 2,
      },
    ])

    expect(normalized).toHaveLength(1)
    expect(normalized[0].options).toEqual([
      { label: "Create", action: "create" },
      { label: "Skip", action: "skip" },
    ])
  })

  it("is idempotent — loading already-stable ids changes nothing", () => {
    const stable = reviewIdFor({ type: "missing-page", title: "Attention" })
    useReviewStore.getState().setItems([
      { ...makeInput({ title: "Attention" }), id: stable, resolved: true, resolvedAction: "x", createdAt: 1 },
    ])
    const first = useReviewStore.getState().items
    useReviewStore.getState().setItems(first)
    const second = useReviewStore.getState().items
    expect(second).toHaveLength(1)
    expect(second[0].id).toBe(stable)
    expect(second[0].resolved).toBe(true)
  })

  it("resolve survives a re-ingest of the same source (same id, stays resolved)", () => {
    // End-to-end of the user's scenario: resolve, then ingest re-surfaces
    // the same review via addItems → it keeps its id and resolution.
    useReviewStore.getState().addItems([makeInput({ title: "Attention" })])
    const id = useReviewStore.getState().items[0].id
    useReviewStore.getState().resolveItem(id, "user-resolved")
    // simulate queue-shrink rebuild re-emitting the same review
    useReviewStore.getState().addItems([makeInput({ title: "Attention", affectedPages: ["regen.md"] })])
    const item = useReviewStore.getState().items[0]
    expect(useReviewStore.getState().items).toHaveLength(1)
    expect(item.id).toBe(id)
    expect(item.resolved).toBe(true)
  })
})

describe("review-store resolveItem / dismissItem / clearResolved", () => {
  it("resolveItem flips the flag and stores action", () => {
    useReviewStore.getState().addItem(makeInput())
    const id = useReviewStore.getState().items[0].id
    useReviewStore.getState().resolveItem(id, "auto-resolved")
    const resolved = useReviewStore.getState().items.find((i) => i.id === id)
    expect(resolved?.resolved).toBe(true)
    expect(resolved?.resolvedAction).toBe("auto-resolved")
  })

  it("resolveItem on missing id is a no-op (doesn't throw)", () => {
    useReviewStore.getState().addItem(makeInput())
    expect(() => useReviewStore.getState().resolveItem("nonexistent", "x")).not.toThrow()
    expect(useReviewStore.getState().items[0].resolved).toBe(false)
  })

  it("dismissItem removes the item entirely", () => {
    useReviewStore.getState().addItem(makeInput())
    const id = useReviewStore.getState().items[0].id
    useReviewStore.getState().dismissItem(id)
    expect(useReviewStore.getState().items).toHaveLength(0)
  })

  it("clearResolved keeps only unresolved items", () => {
    useReviewStore.getState().addItems([
      makeInput({ title: "A" }),
      makeInput({ title: "B" }),
      makeInput({ title: "C" }),
    ])
    const items = useReviewStore.getState().items
    useReviewStore.getState().resolveItem(items[0].id, "user-resolved")
    useReviewStore.getState().resolveItem(items[2].id, "user-resolved")
    useReviewStore.getState().clearResolved()
    const remaining = useReviewStore.getState().items
    expect(remaining).toHaveLength(1)
    expect(remaining[0].title).toBe("B")
  })
})

// ── Open-item dedupe by overlapping affectedPages ──────────────────────
// The LLM phrases the same open question differently on every ingest, so
// the title-derived id never matches. A new, unresolved item of the same
// type whose affectedPages equal / are a subset / are a superset of an
// OPEN item's affectedPages folds into that item instead of becoming a
// new row. Resolved items, other types, and items without pages are never
// touched.
describe("review-store open-item dedupe (same type + overlapping affectedPages)", () => {
  const PAGES = ["wiki/entities/schollerer-verwaltungs-gmbh.md", "wiki/sources/handelsregister.md"]

  it("does not create a second item for identical affectedPages with a different title", () => {
    useReviewStore.getState().addItems([
      makeInput({
        type: "contradiction",
        title: "Schollerer Verwaltungsgesellschaft mbH vs. GmbH",
        description: "Die Quellen nennen mbH und GmbH.",
        affectedPages: PAGES,
      }),
    ])
    useReviewStore.getState().addItems([
      makeInput({
        type: "contradiction",
        title: "Rechtsform der Schollerer Verwaltungsgesellschaft: mbH oder GmbH?",
        description: "Widerspruch bei der Rechtsform.",
        affectedPages: [...PAGES].reverse(),
      }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe("Schollerer Verwaltungsgesellschaft mbH vs. GmbH")
    expect(items[0].resolved).toBe(false)
    expect(items[0].description).toContain("Die Quellen nennen mbH und GmbH.")
    expect(items[0].description).toContain("Widerspruch bei der Rechtsform.")
    expect([...(items[0].affectedPages ?? [])].sort()).toEqual([...PAGES].sort())
  })

  it("collapses five differently-titled reviews with the same pages into one", () => {
    const store = useReviewStore.getState()
    for (let i = 0; i < 5; i++) {
      store.addItems([
        makeInput({
          type: "contradiction",
          title: `Schollerer Verwaltungsgesellschaft mbH vs. GmbH (Variante ${i})`,
          description: `Beschreibung ${i}`,
          affectedPages: PAGES,
        }),
      ])
    }
    expect(useReviewStore.getState().items).toHaveLength(1)
  })

  it("folds an incoming subset into the open item (pages stay those of the open item)", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "52 F 244/26 klären", affectedPages: ["a.md", "b.md", "c.md"] }),
    ])
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "Aktenzeichen 52 F 244/26 prüfen", affectedPages: ["a.md", "b.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe("52 F 244/26 klären")
    expect(items[0].affectedPages).toEqual(["a.md", "b.md", "c.md"])
  })

  it("folds an incoming superset into the open item (pages become the union)", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "52 F 244/26 klären", affectedPages: ["a.md", "b.md"] }),
    ])
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "Aktenzeichen 52 F 244/26 prüfen", affectedPages: ["a.md", "b.md", "c.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe("52 F 244/26 klären")
    expect([...(items[0].affectedPages ?? [])].sort()).toEqual(["a.md", "b.md", "c.md"])
  })

  it("adds new searchQueries to the open item without duplicates", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "suggestion", title: "T1", affectedPages: ["a.md"], searchQueries: ["q1", "q2"] }),
    ])
    useReviewStore.getState().addItems([
      makeInput({ type: "suggestion", title: "T2", affectedPages: ["a.md"], searchQueries: ["q2", "q3"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].searchQueries).toEqual(["q1", "q2", "q3"])
  })

  it("never doubles text: re-adding the same description (any title) leaves the item unchanged", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "T1", description: "Erste Beschreibung.", affectedPages: ["a.md"] }),
    ])
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "T2", description: "Zweite Beschreibung.", affectedPages: ["a.md"] }),
    ])
    const afterFirstMerge = useReviewStore.getState().items[0].description
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "T2", description: "Zweite Beschreibung.", affectedPages: ["a.md"] }),
      makeInput({ type: "confirm", title: "T3", description: "erste   beschreibung.", affectedPages: ["a.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].description).toBe(afterFirstMerge)
    expect(afterFirstMerge.match(/Zweite Beschreibung\./g)).toHaveLength(1)
    expect(afterFirstMerge.match(/Erste Beschreibung\./g)).toHaveLength(1)
  })

  it("keeps the open description when the incoming one is empty", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "T1", description: "bleibt", affectedPages: ["a.md"] }),
    ])
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "T2", description: "", affectedPages: ["a.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].description).toBe("bleibt")
  })

  it("bounds the merged description and searchQueries however many variants arrive", () => {
    const store = useReviewStore.getState()
    for (let i = 0; i < 60; i++) {
      store.addItems([
        makeInput({
          type: "suggestion",
          title: `Variante ${i}`,
          description: `Eigene Beschreibung Nummer ${i} `.repeat(8),
          affectedPages: ["a.md"],
          searchQueries: [`query ${i}a`, `query ${i}b`],
        }),
      ])
    }
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].description.length).toBeLessThanOrEqual(2000)
    expect(items[0].searchQueries?.length ?? 0).toBeLessThanOrEqual(8)
    expect(items[0].searchQueries?.[0]).toBe("query 0a") // earliest queries are kept
  })

  it("merges variants inside one addItems batch", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "A", affectedPages: ["x.md"] }),
      makeInput({ type: "confirm", title: "B", affectedPages: ["x.md"] }),
      makeInput({ type: "confirm", title: "C", affectedPages: ["y.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(2)
    expect(items.map((i) => i.title)).toEqual(["A", "C"])
  })

  it("leaves the single, user-initiated addItem alone (distinct lint findings must not vanish)", () => {
    useReviewStore.getState().addItem(makeInput({ type: "confirm", title: "A", affectedPages: ["x.md"] }))
    useReviewStore.getState().addItem(makeInput({ type: "confirm", title: "B", affectedPages: ["x.md"] }))
    expect(useReviewStore.getState().items).toHaveLength(2)
  })

  it("merges the options of a folded variant by action, without duplicates", () => {
    useReviewStore.getState().addItems([
      makeInput({
        type: "suggestion",
        title: "A",
        affectedPages: ["x.md", "y.md"],
        options: [{ label: "Open", action: "open:x" }, { label: "Skip", action: "Skip" }],
      }),
    ])
    useReviewStore.getState().addItems([
      makeInput({
        type: "suggestion",
        title: "B",
        affectedPages: ["x.md", "y.md", "z.md"],
        options: [{ label: "Create Page", action: "Create Page" }, { label: "Skip", action: "Skip" }],
      }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].options.map((o) => o.action)).toEqual(["open:x", "Skip", "Create Page"])
  })

  it("still bumps the generation counter when a variant is folded in", () => {
    useReviewStore.getState().addItems([makeInput({ type: "confirm", title: "A", affectedPages: ["x.md"] })])
    const before = useReviewStore.getState().generation
    useReviewStore.getState().addItems([makeInput({ type: "confirm", title: "B", affectedPages: ["x.md"] })])
    expect(useReviewStore.getState().generation).toBeGreaterThan(before)
  })

  it("does NOT fold into a resolved item: a new open item is created", () => {
    useReviewStore.getState().addItems([makeInput({ type: "confirm", title: "A", affectedPages: ["x.md"] })])
    const id = useReviewStore.getState().items[0].id
    useReviewStore.getState().resolveItem(id, "user-resolved")
    useReviewStore.getState().addItems([makeInput({ type: "confirm", title: "B", affectedPages: ["x.md"] })])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(2)
    expect(items[0].resolved).toBe(true)
    expect(items[0].affectedPages).toEqual(["x.md"])
    expect(items[1].resolved).toBe(false)
    expect(items[1].title).toBe("B")
  })

  it("does NOT fold across different types", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "A", affectedPages: ["x.md"] }),
      makeInput({ type: "suggestion", title: "B", affectedPages: ["x.md"] }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(2)
  })

  it("does NOT fold items without affectedPages (undefined or empty)", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "A" }),
      makeInput({ type: "confirm", title: "B" }),
      makeInput({ type: "confirm", title: "C", affectedPages: [] }),
      makeInput({ type: "confirm", title: "D", affectedPages: ["", "  "] }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(4)
    // an open item with pages must not swallow a page-less newcomer either
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "E", affectedPages: ["x.md"] }),
      makeInput({ type: "confirm", title: "F" }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(6)
  })

  it("does NOT fold a larger set into an open item with only ONE page (subset needs >= 2 pages)", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "A", affectedPages: ["a.md"] }),
      makeInput({ type: "confirm", title: "B", affectedPages: ["a.md", "b.md", "c.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(2)
    expect(items[0].affectedPages).toEqual(["a.md"])
    expect(items[1].affectedPages).toEqual(["a.md", "b.md", "c.md"])
  })

  it("does NOT fold a ONE-page newcomer into a larger open item (superset needs >= 2 pages)", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "A", affectedPages: ["a.md", "b.md", "c.md"] }),
      makeInput({ type: "confirm", title: "B", affectedPages: ["b.md"] }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(2)
  })

  it("still folds identical ONE-page sets", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "A", affectedPages: ["a.md"] }),
      makeInput({ type: "confirm", title: "B", affectedPages: ["a.md"] }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(1)
  })

  it("folds a strict subset of exactly two pages (smallest allowed size)", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "A", affectedPages: ["a.md", "b.md", "c.md"] }),
      makeInput({ type: "confirm", title: "B", affectedPages: ["c.md", "a.md"] }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(1)
  })

  it("a ONE-page candidate does not shadow a later identical-set candidate", () => {
    // open items can coexist like this after a reload from disk
    useReviewStore.getState().setItems([
      { ...makeInput({ type: "confirm", title: "P", affectedPages: ["a.md"] }), id: "x1", resolved: false, createdAt: 1 },
      { ...makeInput({ type: "confirm", title: "Q", affectedPages: ["a.md", "b.md"] }), id: "x2", resolved: false, createdAt: 2 },
    ])
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "R", description: "neu", affectedPages: ["b.md", "a.md"] }),
    ])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(2)
    expect(items.find((i) => i.title === "Q")?.description).toContain("neu")
    expect(items.find((i) => i.title === "P")?.description).not.toContain("neu")
  })

  it("does NOT fold partially overlapping page sets (neither subset nor superset)", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "confirm", title: "A", affectedPages: ["a.md", "b.md"] }),
      makeInput({ type: "confirm", title: "B", affectedPages: ["b.md", "c.md"] }),
    ])
    expect(useReviewStore.getState().items).toHaveLength(2)
  })

  it("does NOT fold missing-page items: the title is the page to create", () => {
    useReviewStore.getState().addItems([
      makeInput({ type: "missing-page", title: "Verwaltungs GmbH", affectedPages: ["a.md"] }),
      makeInput({ type: "missing-page", title: "Handelsregister", affectedPages: ["a.md"] }),
    ])
    expect(useReviewStore.getState().items.map((i) => i.title)).toEqual(["Verwaltungs GmbH", "Handelsregister"])
  })

  it("the content-stable id match still wins (resolved item keeps absorbing same-title items)", () => {
    const store = useReviewStore.getState()
    store.addItems([makeInput({ type: "confirm", title: "A", affectedPages: ["x.md"] })])
    const id = useReviewStore.getState().items[0].id
    store.resolveItem(id, "user-resolved")
    store.addItems([makeInput({ type: "confirm", title: "A", affectedPages: ["x.md", "y.md"] })])
    const items = useReviewStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].resolved).toBe(true)
    expect(items[0].affectedPages).toEqual(["x.md", "y.md"])
  })
})
