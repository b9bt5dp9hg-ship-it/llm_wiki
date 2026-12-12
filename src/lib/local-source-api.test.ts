import { describe, expect, it, vi } from "vitest"
import { sourceSummarySlugFromIdentity } from "./source-identity"
import { sourcePages, sourceStatus, openRequestedPage, type SourceRequest } from "./local-source-api"
import type { IngestTask } from "./ingest-queue"

const request: SourceRequest = {
  requestId: "test", projectPath: "/workspace", projectId: "p", action: "status",
  paths: ["raw/sources/a/report.pdf"], retry: false,
}
const [source] = request.paths
const page = "wiki/sources/renamed.md"
const canonical = "wiki/sources/" + sourceSummarySlugFromIdentity("a/report.pdf") + ".md"
const header = '---\nsources: ["a/report.pdf"]\n---'

describe("source page evidence", () => {
  it("does not trust stale cached paths, a shared basename, body text or a matching slug alone", () => {
    const pages = sourcePages(request, [
      { path: canonical, header: "---\nsources: [b/report.pdf]\n---\na/report.pdf" },
      { path: page, header: "---\nsources: [report.pdf]\n---" },
      { path: "wiki/sources/../outside.md", header },
    ], { "a/report.pdf": { filesWritten: [canonical, page] } })
    expect(pages.get(source)).toEqual([])
  })

  it("finds renamed summaries even without a cache, preserving multiple matches for review", () => {
    const pages = sourcePages(request, [
      { path: page, header: "---\nsources:\n  - raw/sources/a/report.pdf\n---" },
      { path: canonical, header },
    ], {})
    expect(pages.get(source)).toEqual([canonical, page])
    expect(sourceStatus(source, pages.get(source)!, [], false).status).toBe("ambiguous")
  })

  it("distinguishes usage pauses, cancellations, transient failures and unprocessed sources", () => {
    const task = { sourcePath: source, status: "pending" } as IngestTask
    expect(sourceStatus(source, [], [task], true).status).toBe("paused")
    expect(sourceStatus(source, [], [{ ...task, status: "cancelled" }], false).status).toBe("cancelled")
    expect(sourceStatus(source, [], [{ ...task, status: "failed", error: "network unavailable" }], false))
      .toMatchObject({ status: "failed", transient: true })
    expect(sourceStatus(source, [], [], false).status).toBe("missing")
    expect(sourceStatus(source, [page], [], false).status).toBe("ready")
  })
})

describe("explicit page opening", () => {
  const open = { ...request, action: "open" as const, paths: [page] }
  it("opens a verified page in the right project after switching", async () => {
    const preview = vi.fn()
    let active = "old"
    await openRequestedPage(open, () => active === "p", async () => { active = "p" },
      async () => "content", preview)
    expect(preview).toHaveBeenCalledWith("/workspace/" + page, "content")
  })
  it("does not replace the current page if switching fails or a project changes during the read", async () => {
    const preview = vi.fn()
    await expect(openRequestedPage(open, () => false, async () => { throw Error("flush failed") },
      async () => "", preview)).rejects.toThrow("flush failed")
    let active = true
    await expect(openRequestedPage(open, () => active, vi.fn(), async () => {
      active = false
      return ""
    }, preview)).rejects.toThrow()
    expect(preview).not.toHaveBeenCalled()
  })
})

it("ignores forged events and opens only the request claimed from the desktop", async () => {
  const { listenForLocalSources } = await import("./local-source-api")
  const { listen } = await import("@tauri-apps/api/event")
  const { invoke } = await import("@tauri-apps/api/core")
  const open = vi.fn()
  await listenForLocalSources(open)
  const handle = vi.mocked(listen).mock.calls[0][1]
  const event = { event: "local-source-request", id: 1, payload: { ...request, action: "open", requestId: "x" } }
  vi.mocked(invoke).mockRejectedValueOnce("expired")
  await handle(event)
  expect(open).not.toHaveBeenCalled()
  const verified = { ...request, action: "open", paths: [page] }
  vi.mocked(invoke).mockResolvedValueOnce(verified)
  await handle(event)
  expect(open).toHaveBeenCalledWith(verified)
  expect(invoke).toHaveBeenLastCalledWith("complete_local_source_request", { requestId: "x", result: { ok: true } })
})

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }))
vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn().mockResolvedValue(undefined) }))

it("recognizes brackets inside a quoted YAML source path", () => {
  const name = "raw/sources/a/invoice [2026].pdf"
  const matches = sourcePages({ ...request, paths: [name] }, [{
    path: page, header: '---\nsources: ["a/invoice [2026].pdf"]\n---',
  }], {})
  expect(matches.get(name)).toEqual([page])
})

it("never hides an interrupted or failed ingest behind an existing page", () => {
  const task = { sourcePath: source, status: "pending" } as IngestTask
  expect(sourceStatus(source, [page], [task], true).status).toBe("paused")
  expect(sourceStatus(source, [page], [{ ...task, status: "cancelled" }], false).status).toBe("cancelled")
  expect(sourceStatus(source, [page], [{ ...task, status: "failed", error: "timeout" }], false))
    .toMatchObject({ status: "failed", pages: [page], transient: true })
})

it("prevents an outgoing flush during project hydration and unlocks after errors", async () => {
  const { createProjectTransition } = await import("./local-source-api")
  const { createDeferred } = await import("@/test-helpers/deferred")
  const hydrate = createDeferred<void>()
  const gate = createProjectTransition()
  const first = gate.run(() => hydrate.promise)
  const flush = vi.fn().mockResolvedValue(undefined)
  await expect(gate.run(flush)).rejects.toThrow("project_busy")
  expect(flush).not.toHaveBeenCalled()
  hydrate.resolve()
  await first
  await expect(gate.run(async () => { throw Error("offline") })).rejects.toThrow("offline")
  await gate.run(flush)
  expect(flush).toHaveBeenCalledTimes(1)
})

describe("exact PDF handoff", () => {
  const jump = { ...request, action: "inbox" as const }
  it("uses the claimed inbox ticket without queue operations or reading a PDF", async () => {
    const { listenForLocalSources } = await import("./local-source-api")
    const { listen } = await import("@tauri-apps/api/event")
    const { invoke } = await import("@tauri-apps/api/core")
    vi.mocked(invoke).mockClear()
    vi.mocked(invoke).mockResolvedValueOnce(jump)
    const open = vi.fn()
    await listenForLocalSources(open)
    const handle = vi.mocked(listen).mock.calls.slice(-1)[0][1]
    await handle({ event: "local-source-request", id: 2, payload: { requestId: "test", action: "enqueue" } })
    expect(open).toHaveBeenCalledWith(jump)
    expect(vi.mocked(invoke).mock.calls.map(([name]) => name))
      .toEqual(["claim_local_source_request", "complete_local_source_request"])
    expect(invoke).toHaveBeenLastCalledWith("complete_local_source_request", { requestId: "test", result: { ok: true } })
  })

  it("checks paths and metadata before changing projects and respects a failed switch", async () => {
    const { openRequestedInbox } = await import("./local-source-api")
    const select = vi.fn()
    const change = vi.fn().mockRejectedValue(new Error("draft"))
    const list = vi.fn().mockResolvedValue([{ path: source, addedAt: 123 }])
    for (const paths of [[], [source, source], ["wiki/report.pdf"], ["raw/sources/../file.pdf"],
      ["raw/sources/a\\b.pdf"], ["raw/sources/note.md"]]) {
      await expect(openRequestedInbox({ ...jump, paths }, () => false, change, list, select)).rejects.toThrow()
    }
    await expect(openRequestedInbox({ ...jump, retry: true }, () => false, change, list, select)).rejects.toThrow()
    expect(list).not.toHaveBeenCalled()
    await expect(openRequestedInbox(jump, () => false, change, async () => [], select)).rejects.toThrow()
    await expect(openRequestedInbox(jump, () => false, change,
      async () => [{ path: source, addedAt: NaN }], select)).rejects.toThrow()
    expect(change).not.toHaveBeenCalled()
    await expect(openRequestedInbox(jump, () => false, change, list, select)).rejects.toThrow("draft")
    expect(select).not.toHaveBeenCalled()
  })

  it("selects only the requested project and exact path, including composed Unicode", async () => {
    const { openRequestedInbox } = await import("./local-source-api")
    const path = "raw/sources/forms/Prüfung [2].pdf"
    const focus = vi.fn()
    const target = { ...jump, paths: [path] }
    const list = async () => [{ path: path.normalize("NFD"), addedAt: 123 }, { path: path.replace("forms/", "else/"), addedAt: 0 }]
    let active = false
    await expect(openRequestedInbox(target, () => active, vi.fn(), list, focus)).rejects.toThrow()
    expect(focus).not.toHaveBeenCalled()
    await openRequestedInbox(target, () => active, async () => { active = true }, list, focus)
    expect(focus).toHaveBeenCalledWith({ path: path.normalize("NFD"), addedAt: 123 })
  })
})
