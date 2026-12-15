/**
 * Relevance selection for the sweep's LLM prompt.
 *
 * judgeBatch used to hand the LLM `index.pages.slice(0, 300)` — the first 300
 * pages in directory order — no matter what the batch's reviews were about.
 * In a wiki with thousands of pages the pages a review concerns are almost
 * never among them, so the question "is this item resolved by the current
 * wiki?" was asked without the evidence. These tests pin the replacement:
 * each batch gets the pages that belong to ITS reviews (affectedPages, names
 * mentioned in title / description, direct wikilink targets), ranked by
 * relevance and bounded by a page count and a character budget, with the old
 * behaviour kept as the fallback when nothing matches.
 */
import { describe, it, expect, beforeEach, vi } from "vitest"
import type { FileNode } from "@/types/wiki"

const mockListDirectory = vi.fn()
const mockReadFile = vi.fn()
vi.mock("@/commands/fs", () => ({
  listDirectory: (...args: unknown[]) => mockListDirectory(...args),
  readFile: (...args: unknown[]) => mockReadFile(...args),
  writeFile: vi.fn(),
}))

// Every prompt the sweep sends to the LLM, in call order. The mock answers
// "the first review of the batch is resolved" so the batch loop keeps going.
const prompts: string[] = []
vi.mock("./llm-client", () => ({
  streamChat: vi.fn(
    async (
      _cfg: unknown,
      messages: Array<{ content: string }>,
      cb: { onToken: (t: string) => void; onDone: () => void },
    ) => {
      const prompt = messages[0].content
      prompts.push(prompt)
      const firstId = /- id=(\S+)/.exec(prompt)?.[1]
      cb.onToken(JSON.stringify({ resolved: firstId ? [firstId] : [] }))
      cb.onDone()
    },
  ),
}))

import {
  sweepResolvedReviews,
  buildWikiIndex,
  selectPagesForBatch,
  MAX_PAGES_IN_PROMPT,
  MAX_PAGE_LIST_CHARS,
} from "./sweep-reviews"
import { useWikiStore } from "@/stores/wiki-store"
import { useReviewStore, type ReviewItem } from "@/stores/review-store"

const FILLER_COUNT = 1000

function fileNode(name: string, dir = ""): FileNode {
  return {
    name,
    path: `/project/wiki/${dir ? dir + "/" : ""}${name}`,
    is_dir: false,
    children: [],
  } as FileNode
}

/** Content per file name; unlisted files get a bare heading. */
let contents: Record<string, string> = {}

function setWiki(extraRoot: FileNode[], nested: FileNode[] = []) {
  const filler = Array.from({ length: FILLER_COUNT }, (_, i) =>
    fileNode(`filler-${String(i).padStart(4, "0")}.md`),
  )
  const tree: FileNode[] = [...filler, ...extraRoot]
  if (nested.length > 0) {
    tree.push({
      name: "entities",
      path: "/project/wiki/entities",
      is_dir: true,
      children: nested,
    } as FileNode)
  }
  mockListDirectory.mockResolvedValue(tree)
  mockReadFile.mockImplementation(async (path: string) => {
    const name = path.split("/").pop() ?? ""
    return contents[name] ?? "# Page\n"
  })
}

function setProject(path: string) {
  useWikiStore.setState({
    project: {
      name: "p",
      path,
      createdAt: 0,
      purposeText: "",
      fileTree: [],
    } as unknown as ReturnType<typeof useWikiStore.getState>["project"],
  })
  useWikiStore.getState().setLlmConfig({
    provider: "openai",
    apiKey: "k",
    model: "m",
    ollamaUrl: "",
    customEndpoint: "",
    maxContextSize: 128000,
  })
}

function addReviews(items: Array<Partial<ReviewItem> & { title: string }>) {
  useReviewStore.getState().addItems(
    items.map((p) => ({
      type: "suggestion" as ReviewItem["type"],
      description: "",
      options: [],
      ...p,
    })),
  )
}

/** Page ids listed in a prompt (lines before the review list, `- <id> …`). */
function pageIdsOf(prompt: string): string[] {
  const head = prompt.split("Pending review items to judge:")[0]
  return head
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).split(/\s/)[0])
}

/** The page-list block of a prompt as one string (for length checks). */
function pageBlockOf(prompt: string): string {
  const head = prompt.split("Pending review items to judge:")[0]
  return head
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .join("\n")
}

beforeEach(() => {
  prompts.length = 0
  contents = {}
  mockListDirectory.mockReset()
  mockReadFile.mockReset()
  useReviewStore.setState({ items: [] })
  setProject("/project")
})

describe("sweep prompt — relevant pages per batch", () => {
  it("lists a page named in affectedPages even when it sits far beyond the first 300 (path form, nested dir)", async () => {
    setWiki([], [fileNode("mietvertrag-2019.md", "entities")])
    addReviews([
      { title: "Offene Frage zum Vertrag", affectedPages: ["wiki/entities/mietvertrag-2019.md"] },
    ])

    await sweepResolvedReviews("/project")

    expect(prompts).toHaveLength(1)
    expect(pageIdsOf(prompts[0])).toContain("mietvertrag-2019")
  })

  it("lists a page whose slug appears in the review description", async () => {
    setWiki([fileNode("rent-increase.md")])
    addReviews([{ title: "Clause unclear", description: "Check the rent increase clause again." }])

    await sweepResolvedReviews("/project")

    expect(pageIdsOf(prompts[0])).toContain("rent-increase")
  })

  it("lists a page whose frontmatter title appears in the review title", async () => {
    contents["svg-gmbh.md"] = "---\ntitle: Schollerer Verwaltungsgesellschaft\n---\n# SVG\n"
    setWiki([fileNode("svg-gmbh.md")])
    addReviews([{ title: "Offen: Schollerer Verwaltungsgesellschaft mbH vs. GmbH" }])

    await sweepResolvedReviews("/project")

    expect(pageIdsOf(prompts[0])).toContain("svg-gmbh")
  })

  it("adds the direct wikilink targets of the matched pages (alias, heading and folder forms, title form)", async () => {
    contents["hub.md"] =
      "---\ntitle: Hub\n---\nSee [[linked-one]], [[Linked Two Title|alias]] and [[folder/linked-three#section]].\n"
    contents["linked-two.md"] = "---\ntitle: Linked Two Title\n---\n"
    setWiki([
      fileNode("hub.md"),
      fileNode("linked-one.md"),
      fileNode("linked-two.md"),
      fileNode("linked-three.md"),
      fileNode("unlinked-page.md"),
    ])
    addReviews([{ title: "Hub needs a check", affectedPages: ["hub.md"] }])

    await sweepResolvedReviews("/project")

    const ids = pageIdsOf(prompts[0])
    expect(ids).toContain("hub")
    expect(ids).toContain("linked-one")
    expect(ids).toContain("linked-two")
    expect(ids).toContain("linked-three")
    expect(ids).not.toContain("unlinked-page")
  })

  it("does not pad the list with unrelated pages when relevant ones exist", async () => {
    setWiki([fileNode("rent-increase.md")])
    addReviews([{ title: "Clause unclear", description: "Check the rent increase clause again." }])

    await sweepResolvedReviews("/project")

    const ids = pageIdsOf(prompts[0])
    expect(ids).not.toContain("filler-0000")
    expect(ids.length).toBeLessThan(20)
    expect(prompts[0]).toContain("selected for these review items")
  })

  it("falls back to the first pages in directory order when nothing matches", async () => {
    setWiki([fileNode("rent-increase.md")])
    addReviews([{ title: "Totally unrelated question", description: "Nothing here names a page." }])

    await sweepResolvedReviews("/project")

    const ids = pageIdsOf(prompts[0])
    expect(ids).toHaveLength(MAX_PAGES_IN_PROMPT)
    expect(ids[0]).toBe("filler-0000")
    expect(ids[MAX_PAGES_IN_PROMPT - 1]).toBe(`filler-${String(MAX_PAGES_IN_PROMPT - 1).padStart(4, "0")}`)
    expect(prompts[0]).toContain("Current wiki pages (filename, optional title):")
  })

  it("selects per batch: each batch only gets the pages of its own reviews", async () => {
    setWiki([fileNode("mietvertrag-2019.md"), fileNode("svg-gmbh.md")])
    const items = Array.from({ length: 80 }, (_, i) => ({
      title: `Question ${i}`,
      ...(i === 0 ? { affectedPages: ["mietvertrag-2019.md"] } : {}),
      ...(i === 40 ? { affectedPages: ["svg-gmbh.md"] } : {}),
    }))
    addReviews(items)

    await sweepResolvedReviews("/project")

    expect(prompts).toHaveLength(2)
    const first = pageIdsOf(prompts[0])
    const second = pageIdsOf(prompts[1])
    expect(first).toContain("mietvertrag-2019")
    expect(first).not.toContain("svg-gmbh")
    expect(second).toContain("svg-gmbh")
    expect(second).not.toContain("mietvertrag-2019")
  })

  it("caps the list at MAX_PAGES_IN_PROMPT and keeps the affected pages first", async () => {
    setWiki([])
    const affected = Array.from({ length: 400 }, (_, i) => `wiki/filler-${String(999 - i).padStart(4, "0")}.md`)
    addReviews([{ title: "Big review", affectedPages: affected }])

    await sweepResolvedReviews("/project")

    const ids = pageIdsOf(prompts[0])
    expect(ids).toHaveLength(MAX_PAGES_IN_PROMPT)
    // All listed pages are affected pages (filler-0600 .. filler-0999), none
    // of the 600 unrelated ones.
    for (const id of ids) {
      expect(Number(id.slice("filler-".length))).toBeGreaterThanOrEqual(600)
    }
  })

  it("stays within the character budget for the page list even with very long titles", async () => {
    const longTitle = "L".repeat(600)
    const files: FileNode[] = []
    for (let i = 0; i < 300; i++) {
      const name = `long-${String(i).padStart(3, "0")}.md`
      contents[name] = `---\ntitle: ${longTitle}${i}\n---\n`
      files.push(fileNode(name))
    }
    setWiki(files)
    addReviews([
      {
        title: "Many long pages",
        affectedPages: files.map((f) => f.name),
      },
    ])

    await sweepResolvedReviews("/project")

    const block = pageBlockOf(prompts[0])
    expect(block.length).toBeLessThanOrEqual(MAX_PAGE_LIST_CHARS)
    expect(pageIdsOf(prompts[0])[0]).toBe("long-000")
  })

  it("matches names only on word boundaries and ignores very short names", async () => {
    setWiki([fileNode("cat.md"), fileNode("ab.md"), fileNode("mietvertrag-2019.md")])
    addReviews([
      {
        title: "Category theory and ab test",
        description: "Concerns the category of rentals.",
        affectedPages: ["mietvertrag-2019.md"],
      },
    ])

    await sweepResolvedReviews("/project")

    const ids = pageIdsOf(prompts[0])
    expect(ids).toContain("mietvertrag-2019")
    expect(ids).not.toContain("cat")
    expect(ids).not.toContain("ab")
  })

  it("matches names in CJK text without word boundaries", async () => {
    contents["attention.md"] = "---\ntitle: 注意力机制\n---\n"
    setWiki([fileNode("attention.md")])
    addReviews([{ title: "关于注意力机制是否已经存在" }])

    await sweepResolvedReviews("/project")

    expect(pageIdsOf(prompts[0])).toContain("attention")
  })
})

describe("sweep prompt — coverage measurement on a large wiki", () => {
  // Fixture: 3000 pages, one batch of 40 reviews with two affected pages each,
  // scattered over the whole directory. "Before" is what the old code put in
  // the prompt (`index.pages.slice(0, 300)`), "after" is the real prompt.
  it("lists every page of the batch's reviews; the old first-300 prefix covered only a small share", async () => {
    const total = 3000
    const files = Array.from({ length: total }, (_, i) => fileNode(`page-${String(i).padStart(4, "0")}.md`))
    mockListDirectory.mockResolvedValue(files)
    mockReadFile.mockResolvedValue("# Page\n")

    const wanted = new Set<string>()
    const items = Array.from({ length: 40 }, (_, i) => {
      const a = `page-${String((i * 73 + 11) % total).padStart(4, "0")}`
      const b = `page-${String((i * 131 + 500) % total).padStart(4, "0")}`
      wanted.add(a)
      wanted.add(b)
      return { title: `Offene Frage ${i}`, affectedPages: [`wiki/${a}.md`, `wiki/${b}.md`] }
    })
    addReviews(items)

    const index = await buildWikiIndex("/project")
    const before = new Set(index.pages.slice(0, MAX_PAGES_IN_PROMPT).map((p) => p.id))
    const beforeCovered = [...wanted].filter((id) => before.has(id)).length

    await sweepResolvedReviews("/project")

    const after = new Set(pageIdsOf(prompts[0]))
    const afterCovered = [...wanted].filter((id) => after.has(id)).length
    // eslint-disable-next-line no-console
    console.log(
      `[measurement] ${total} pages, 40 reviews, ${wanted.size} distinct affected pages: ` +
        `before ${beforeCovered}/${wanted.size} covered in ${before.size} listed pages; ` +
        `after ${afterCovered}/${wanted.size} covered in ${after.size} listed pages`,
    )

    expect(afterCovered).toBe(wanted.size)
    expect(after.size).toBeLessThanOrEqual(MAX_PAGES_IN_PROMPT)
    expect(beforeCovered / wanted.size).toBeLessThan(0.25)
  })
})

describe("buildWikiIndex — outgoing links", () => {
  it("records normalized wikilink targets per page", async () => {
    contents["hub.md"] =
      "---\ntitle: Hub\nrelated: [plain-rel]\n---\n[[linked-one]] [[Linked Two Title|alias]] [[folder/linked-three#section]] [[linked-one]]\n"
    mockListDirectory.mockResolvedValue([fileNode("hub.md")])
    mockReadFile.mockImplementation(async (path: string) => contents[path.split("/").pop() ?? ""] ?? "")

    const index = await buildWikiIndex("/project")

    const links = index.pages[0].links ?? []
    expect(links).toContain("linked-one")
    expect(links).toContain("linked two title")
    expect(links).toContain("linked-three")
    expect(links).toContain("plain-rel")
    // de-duplicated
    expect(links.filter((l) => l === "linked-one")).toHaveLength(1)
  })
})

describe("selectPagesForBatch — ranking", () => {
  function mkItem(p: Partial<ReviewItem> & { title: string }): ReviewItem {
    return {
      id: p.title,
      type: "suggestion",
      description: "",
      options: [],
      resolved: false,
      createdAt: 0,
      ...p,
    }
  }

  it("orders affected pages before name matches before link targets, then by directory order", () => {
    const pages = [
      { id: "zz-link", title: null },
      { id: "name-match", title: null },
      { id: "affected-one", title: null, links: ["zz-link"] },
      { id: "other", title: null },
    ]
    const index = {
      byId: new Set(pages.map((p) => p.id)),
      byTitle: new Set<string>(),
      pages,
    }
    const batch = [mkItem({ title: "Check name match here", affectedPages: ["affected-one.md"] })]

    const sel = selectPagesForBatch(batch, index)

    expect(sel.filtered).toBe(true)
    expect(sel.pages.map((p) => p.id)).toEqual(["affected-one", "name-match", "zz-link"])
  })

  it("returns the first pages unchanged (filtered=false) when nothing matches", () => {
    const pages = Array.from({ length: 500 }, (_, i) => ({ id: `p-${i}`, title: null }))
    const index = { byId: new Set(pages.map((p) => p.id)), byTitle: new Set<string>(), pages }

    const sel = selectPagesForBatch([mkItem({ title: "No match at all" })], index)

    expect(sel.filtered).toBe(false)
    expect(sel.pages).toHaveLength(MAX_PAGES_IN_PROMPT)
    expect(sel.pages[0].id).toBe("p-0")
  })
})
