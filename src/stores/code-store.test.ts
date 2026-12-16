import { beforeEach, expect, it, vi } from "vitest"

const invoke = vi.hoisted(() => vi.fn())
vi.mock("@tauri-apps/api/core", () => ({ invoke }))
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }))

import { useCodeStore } from "./code-store"
import { useWikiStore } from "./wiki-store"
import type { CodeRepo } from "@/commands/code-graph"

const repo = (id: string, hasGraph: boolean): CodeRepo => ({
  id, name: id, root: `/Shelf/${id}`, graphPath: `/Shelf/${id}/graphify-out/graph.json`, exists: true, hasGraph,
  graphModified: null, builtAtCommit: null, headCommit: null, fresh: null, loadError: null,
})
const invokeReturns = (repos: CodeRepo[]) => invoke.mockResolvedValue(repos)
const initial = useCodeStore.getState()
const state = () => useCodeStore.getState()

beforeEach(() => {
  const saved = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  })
  invoke.mockReset().mockResolvedValue([])
  useCodeStore.setState(initial, true)
})

it("restores the remembered repository", async () => {
  localStorage.setItem("llmwiki.code.repo", "two")
  invokeReturns([repo("one", true), repo("two", true)])
  await state().loadRepos()
  expect(state().selectedRepoId).toBe("two")
})

it("falls back to the first repository with a graph", async () => {
  invokeReturns([repo("one", false), repo("two", true)])
  await state().loadRepos()
  expect(state().selectedRepoId).toBe("two")
})

it("leaves a removed repository and its focus", async () => {
  invokeReturns([repo("one", true), repo("two", true)])
  await state().loadRepos()
  state().selectRepo("two")
  state().showNode("n1")
  invokeReturns([repo("one", true)])
  await state().loadRepos()
  expect([state().selectedRepoId, state().focus.kind, state().selectedNodeId]).toEqual(["one", "overview", null])
})

it("reports an unreadable list instead of an empty one", async () => {
  invoke.mockRejectedValueOnce("broken")
  await state().loadRepos()
  expect([state().loaded, state().error]).toEqual([true, "broken"])
})

it("keeps a focus history", () => {
  state().setFocus({ kind: "community", id: 1 })
  state().setFocus({ kind: "node", id: "a" })
  state().back()
  expect(state().focus).toEqual({ kind: "community", id: 1 })
  state().back()
  expect(state().focus).toEqual({ kind: "overview" })
  state().back()
  expect(state().focus).toEqual({ kind: "overview" })
})

it("does not repeat the same focus and caps the history", () => {
  state().setFocus({ kind: "node", id: "a" })
  state().setFocus({ kind: "node", id: "a" })
  expect(state().history).toHaveLength(1)
  for (let i = 0; i < 30; i++) state().setFocus({ kind: "community", id: i })
  expect(state().history).toHaveLength(20)
})

it("shows a path between two marked nodes", () => {
  state().markPathStart({ id: "a", label: "main" })
  state().showPathTo("b")
  expect(state().focus).toEqual({ kind: "path", from: "a", to: "b" })
  expect(state().pathStart).toBeNull()
})

it("tracks updates and reloads when done", () => {
  state().applyUpdateEvent({ repoId: "one", phase: "queued", jobId: "j" })
  state().applyUpdateEvent({ repoId: "one", phase: "line", message: "reading" })
  expect(state().updates.one).toEqual({ phase: "running", jobId: "j", message: "reading" })
  state().applyUpdateEvent({ repoId: "one", phase: "failed", message: "x" })
  expect(state().updates.one.phase).toBe("failed")
  state().applyUpdateEvent({ repoId: "one", phase: "done" })
  expect(state().updates.one).toBeUndefined()
  expect(invoke).toHaveBeenCalledWith("code_repos_list")
})

it("shows why an update could not start", async () => {
  invoke.mockRejectedValueOnce("graphify-missing")
  await state().startUpdate("one")
  expect(state().updates.one).toEqual({ phase: "failed", message: "graphify-missing" })
})

it("opens a node from elsewhere in the app", () => {
  state().openNode("two", "n1")
  expect(useWikiStore.getState().activeView).toBe("code")
  expect(state().selectedRepoId).toBe("two")
  expect(state().focus).toEqual({ kind: "node", id: "n1" })
  expect(state().selectedNodeId).toBe("n1")
})

it("shows the area instead of the old symbol after choosing one", () => {
  state().showNode("n1")
  state().setFocus({ kind: "community", id: 3 })
  expect(state().selectedNodeId).toBeNull()
  state().back()
  expect([state().focus.kind, state().selectedNodeId]).toEqual(["node", "n1"])
  state().setFocus({ kind: "dependents", id: "n1" })
  expect(state().selectedNodeId).toBe("n1")
})

it("ignores an older repository list that arrives late", async () => {
  let late: (repos: unknown) => void = () => {}
  invoke.mockImplementationOnce(() => new Promise((resolve) => { late = resolve }))
  const older = state().loadRepos()
  invokeReturns([repo("one", true), repo("new", true)])
  await state().loadRepos()
  late([repo("one", true)])
  await older
  expect(state().repos.map((r) => r.id)).toEqual(["one", "new"])
})
