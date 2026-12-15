import { describe, expect, it, vi } from "vitest"
import { filterInbox, inboxFolders, inboxKey, makeInbox, readInbox, snapshotInbox } from "./source-inbox"
import type { IngestTask } from "./ingest-queue"

vi.mock("./ingest-cache", async original => ({
  ...await original<typeof import("./ingest-cache")>(),
  loadCache: async () => null,
}))
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(),
  invoke: async (command: string, args: { projectId: string; projectPath: string }) => {
    if (args.projectId !== "p" || !["/workspace", "/copy"].includes(args.projectPath)) {
      throw new Error("Ambiguous project")
    }
    const name = args.projectPath.slice(1)
    if (command === "list_local_source_documents") return [{ path: "raw/sources/" + name + ".pdf", addedAt: 123 }]
    if (command === "list_local_source_headers") {
      return [{ path: "wiki/sources/" + name + ".md", header: "---\nsources: [" + name + ".pdf]\n---" }]
    }
    throw new Error("Unexpected native request")
  },
}))

const project = { id: "p", name: "Example", path: "/workspace" }
const now = new Date(2026, 2, 31, 14)
const file = (name: string, day: number) => ({
  path: "raw/sources/" + name + ".pdf", addedAt: new Date(2026, 2, day, 9).getTime(),
})
const docs = [file("A/one", 25), file("A/B/two", 31), file("AB/three", 24)]
const rows = snapshotInbox(project, docs, [
  { path: "wiki/sources/one.md", header: "---\ntitle: Renewal\nsources: [A/one.pdf]\n---" },
  { path: "wiki/sources/other.md", header: "---\nsources: [A/B/two.pdf]\n---" },
  { path: "wiki/sources/another.md", header: "---\nsources: [A/B/two.pdf]\n---" },
], {})

describe("project document inbox", () => {
  it("loads documents and page headers from the selected copy when IDs coincide", async () => {
    for (const name of ["workspace", "copy"]) {
      const inbox = await readInbox({ ...project, path: "/" + name })
      expect(inbox).toMatchObject([{
        path: "raw/sources/" + name + ".pdf", pages: ["wiki/sources/" + name + ".md"],
      }])
    }
  })

  it("finds file numbers even when a scanner replaces slashes, without matching longer or unrelated numbers", () => {
    const docs = ["24-26", "24_26", "124-26", "24-260", "24 other 26"].map(n => file("Büro/Letter " + n, 30))
    const inbox = makeInbox(snapshotInbox(project, docs, [], {}), [], false)
    expect(filterInbox(inbox, "", "BÜRO 24/26", "month", now).map(row => row.path).sort())
      .toEqual([docs[0].path, docs[1].path].sort())
  })

  it("covers the last 30 local calendar days including today and excludes tomorrow", () => {
    const dates = [file("first", 2), file("old", 1), file("future", 32), file("last", 31)]
    const all = makeInbox(snapshotInbox(project, dates, [], {}), [], false)
    expect(filterInbox(all, "", "", "month", now).map(r => r.title)).toEqual(["last", "first"])
  })

  it("uses local calendar days, newest first, with an inclusive seven-day window", () => {
    const all = makeInbox(rows, [], false)
    expect(filterInbox(all, "", "", "today", now).map(r => r.title)).toEqual(["two"])
    expect(filterInbox(all, "", "", "week", now).map(r => r.title)).toEqual(["two", "Renewal"])
    expect(filterInbox(all, "", "", "all", now)).toHaveLength(3)
  })

  it("remembers a folder only for the same project ID and directory", () => {
    const saved = new Map([[inboxKey(project), "A/B"]])
    expect(saved.get(inboxKey({ ...project, path: "/copy" }))).toBeUndefined()
    expect(saved.get(inboxKey({ ...project, id: "p2" }))).toBeUndefined()
    expect(saved.get(inboxKey({ ...project, path: "/workspace/" }))).toBe("A/B")
    expect(saved.has("source-inbox:folder:p")).toBe(false)
  })

  it("respects folder boundaries and searches both document and page names", () => {
    const all = makeInbox(rows, [], false)
    expect(inboxFolders(rows)).toEqual(["A", "A/B", "AB"])
    expect(filterInbox(all, "A", "", "all", now)).toHaveLength(2)
    expect(filterInbox(all, "A", "RENEWAL one", "all", now).map(r => r.path)).toEqual([docs[0].path])
    expect(filterInbox(all, "A/B", "three", "all", now)).toHaveLength(0)
  })

  it("does not claim ambiguous, unlinked or failed documents are done, and does not enqueue scans", () => {
    const task = { sourcePath: docs[2].path, status: "failed" } as IngestTask
    const review = filterInbox(makeInbox(rows, [task], false), "", "", "review", now)
    expect(review.map(r => r.status)).toEqual(["ambiguous", "failed"])
    expect(review[0].pages).toHaveLength(2)
    expect(makeInbox(rows, [], false).find(r => r.path === task.sourcePath)?.status).toBe("missing")
    const waiting = makeInbox(rows, [{ ...task, status: "pending" }], true)
    expect(waiting.find(r => r.path === task.sourcePath)?.status).toBe("paused")
    expect(task.status).toBe("failed")
  })

  it("strips content IDs from visible titles while preserving the original path", () => {
    const pdf = file("Records/" + "a".repeat(64) + "__invoice_42", 31)
    const snapshot = snapshotInbox(project, [pdf], [], {})
    expect(snapshot[0].title).toBe("invoice 42")
    expect(snapshot[0].path).toBe(pdf.path)
  })
})

it("temporarily shows a single older PDF outside a saved folder and returns to the unchanged filters", async () => {
  const { visibleInbox } = await import("./source-inbox")
  const all = makeInbox(rows, [], false)
  const filtered = filterInbox(all, "A/B", "two", "today", now)
  expect(visibleInbox(all, filtered, docs[2]).map(row => row.path)).toEqual([docs[2].path])
  expect(visibleInbox(all, filtered, file("no-longer-here", 24))).toEqual([])
  expect(visibleInbox(all, filtered, null)).toBe(filtered)
  expect(filtered.map(row => row.path)).toEqual([docs[1].path])
})

it("keeps the verified PDF visible when header loading fails without claiming an unverified page", async () => {
  const { visibleInbox } = await import("./source-inbox")
  const all = makeInbox(rows, [], false)
  const focus = docs[0]
  for (const phase of ["loading", "unreadable"] as const) {
    expect(visibleInbox([], [], focus, phase)).toEqual([
      expect.objectContaining({ ...focus, title: "one", status: "unverified", pages: [] }),
    ])
  }
  expect(visibleInbox(all, [], focus, "loaded")[0].pages).toEqual(["wiki/sources/one.md"])
  expect(visibleInbox([], [], focus, "loaded")).toEqual([])
})

it("retains inbox filters through PDF and page previews, resetting them on a project change", async () => {
  const { useWikiStore } = await import("@/stores/wiki-store")
  const state = useWikiStore.getState()
  state.setProject(project)
  state.setInboxFilters({ filter: "review", query: "renewal" })
  state.focusInbox(docs[0], "ticket")
  try {
    for (const path of [docs[0].path, "wiki/sources/one.md"]) {
      state.openPathInPreview(project.path + "/" + path)
      state.closePreview()
      expect(useWikiStore.getState()).toMatchObject({
        activeView: "inbox", inboxFocus: { path: docs[0].path },
        inboxFilters: { filter: "review", query: "renewal" },
      })
    }
    state.setActiveView("inbox")
    expect(useWikiStore.getState().inboxFocus).toBeNull()
    expect(useWikiStore.getState().inboxFilters).toEqual({ filter: "review", query: "renewal" })
    state.setProject({ id: "another", path: "/other", name: "Other" })
    expect(useWikiStore.getState().inboxFilters).toEqual({ filter: "week", query: "" })
  } finally { useWikiStore.setState(state, true) }
})
