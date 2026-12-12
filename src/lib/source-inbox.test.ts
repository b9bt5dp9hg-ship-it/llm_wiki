import { describe, expect, it } from "vitest"
import { filterInbox, inboxFolders, inboxKey, makeInbox, snapshotInbox } from "./source-inbox"
import type { IngestTask } from "./ingest-queue"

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
  it("uses local calendar days, newest first, with an inclusive seven-day window", () => {
    const all = makeInbox(rows, [], false)
    expect(filterInbox(all, "", "", "today", now).map(r => r.title)).toEqual(["two"])
    expect(filterInbox(all, "", "", "week", now).map(r => r.title)).toEqual(["two", "Renewal"])
    expect(filterInbox(all, "", "", "all", now)).toHaveLength(3)
  })

  it("keeps project folder scope distinct, respects path boundaries and searches both document and page names", () => {
    const all = makeInbox(rows, [], false)
    expect(inboxKey("p")).not.toBe(inboxKey("p2"))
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
  expect(visibleInbox(all, filtered, docs[2].path).map(row => row.path)).toEqual([docs[2].path])
  expect(visibleInbox(all, filtered, "raw/sources/no-longer-here.pdf")).toEqual([])
  expect(visibleInbox(all, filtered, null)).toBe(filtered)
  expect(filtered.map(row => row.path)).toEqual([docs[1].path])
})
