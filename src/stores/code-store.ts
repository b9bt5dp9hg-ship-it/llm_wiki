import { create } from "zustand"
import { listCodeRepos, onCodeGraphUpdate, updateCodeGraph, type CodeGraphUpdate, type CodeRepo } from "@/commands/code-graph"
import { useWikiStore } from "./wiki-store"

export type CodeFocus =
  | { kind: "overview" }
  | { kind: "community"; id: number }
  | { kind: "node"; id: string }
  | { kind: "path"; from: string; to: string }
  | { kind: "dependents"; id: string }

export interface UpdateState { phase: "queued" | "running" | "failed"; jobId?: string; message?: string }

const REPO_KEY = "llmwiki.code.repo"
const HISTORY = 20
const overview: CodeFocus = { kind: "overview" }

interface CodeState {
  repos: CodeRepo[]
  /** False until the first answer, so nothing claims an empty list too early. */
  loaded: boolean
  error: string | null
  selectedRepoId: string | null
  focus: CodeFocus
  history: CodeFocus[]
  selectedNodeId: string | null
  relationFilter: string[]
  depth: 1 | 2
  pathStart: { id: string; label: string } | null
  directedPath: boolean
  updates: Record<string, UpdateState>
  loadRepos: () => Promise<void>
  selectRepo: (id: string) => void
  setFocus: (focus: CodeFocus) => void
  back: () => void
  selectNode: (id: string | null) => void
  showNode: (id: string) => void
  setRelationFilter: (relations: string[]) => void
  setDepth: (depth: 1 | 2) => void
  setDirectedPath: (directed: boolean) => void
  markPathStart: (node: { id: string; label: string } | null) => void
  showPathTo: (id: string) => void
  startUpdate: (repoId: string) => Promise<void>
  applyUpdateEvent: (event: CodeGraphUpdate) => void
  openNode: (repoId: string, nodeId: string) => void
}

function remembered(): string | null {
  try { return localStorage.getItem(REPO_KEY) } catch { return null }
}

function remember(id: string) {
  try { localStorage.setItem(REPO_KEY, id) } catch { /* The choice is only a convenience. */ }
}

// One listener for the life of the app: a rebuild goes on while another view is open.
let listening = false
function listenForUpdates() {
  if (listening) return
  listening = true
  Promise.resolve(onCodeGraphUpdate((event) => useCodeStore.getState().applyUpdateEvent(event)))
    .catch(() => { listening = false })
}

// Several things reload the list at once; only the newest answer counts.
let latestList = 0

/** Areas and the overview have a panel of their own instead of a symbol. */
function selectionFor(focus: CodeFocus, selected: string | null): string | null {
  if (focus.kind === "node") return focus.id
  return focus.kind === "overview" || focus.kind === "community" ? null : selected
}

const start = { focus: overview, history: [], selectedNodeId: null, pathStart: null }

export const useCodeStore = create<CodeState>((set, get) => ({
  repos: [],
  loaded: false,
  error: null,
  selectedRepoId: null,
  ...start,
  relationFilter: [],
  depth: 1,
  directedPath: true,
  updates: {},

  loadRepos: async () => {
    listenForUpdates()
    const request = ++latestList
    try {
      const repos = await listCodeRepos()
      if (request !== latestList) return
      const current = get().selectedRepoId
      const known = (id: string | null) => repos.some((repo) => repo.id === id)
      const selectedRepoId = known(current) ? current
        : known(remembered()) ? remembered()
          : (repos.find((repo) => repo.hasGraph) ?? repos[0])?.id ?? null
      set({ repos, loaded: true, error: null, selectedRepoId, ...(current !== null && selectedRepoId !== current ? start : {}) })
    } catch (error) {
      if (request !== latestList) return
      set({ loaded: true, error: error instanceof Error ? error.message : String(error) })
    }
  },
  selectRepo: (id) => {
    remember(id)
    if (id !== get().selectedRepoId) set({ selectedRepoId: id, ...start })
  },
  setFocus: (focus) => set((state) =>
    JSON.stringify(focus) === JSON.stringify(state.focus)
      ? state
      : { focus, history: [...state.history, state.focus].slice(-HISTORY), selectedNodeId: selectionFor(focus, state.selectedNodeId) }),
  back: () => set((state) => {
    const focus = state.history[state.history.length - 1]
    if (!focus) return state
    return { focus, history: state.history.slice(0, -1), selectedNodeId: selectionFor(focus, state.selectedNodeId) }
  }),
  selectNode: (selectedNodeId) => set({ selectedNodeId }),
  showNode: (id) => {
    get().setFocus({ kind: "node", id })
    set({ selectedNodeId: id })
  },
  setRelationFilter: (relationFilter) => set({ relationFilter }),
  setDepth: (depth) => set({ depth }),
  setDirectedPath: (directedPath) => set({ directedPath }),
  markPathStart: (pathStart) => set({ pathStart }),
  showPathTo: (to) => {
    const from = get().pathStart?.id
    if (!from) return
    get().setFocus({ kind: "path", from, to })
    set({ pathStart: null })
  },
  startUpdate: async (repoId) => {
    listenForUpdates()
    set((state) => ({ updates: { ...state.updates, [repoId]: { phase: "queued" } } }))
    try {
      await updateCodeGraph(repoId)
    } catch (error) {
      // Another window or click already started it: its events keep coming.
      if (error === "busy") return
      get().applyUpdateEvent({ repoId, phase: "failed", message: error instanceof Error ? error.message : String(error) })
    }
  },
  applyUpdateEvent: ({ repoId, phase, jobId, message }) => {
    if (phase === "done") {
      set((state) => {
        const { [repoId]: _finished, ...updates } = state.updates
        return { updates }
      })
      void get().loadRepos()
      return
    }
    set((state) => {
      const before = state.updates[repoId]
      const next: UpdateState = { phase: phase === "line" ? "running" : phase }
      const job = jobId ?? (phase === "failed" ? undefined : before?.jobId)
      if (job) next.jobId = job
      if (message) next.message = message
      return { updates: { ...state.updates, [repoId]: next } }
    })
  },
  openNode: (repoId, nodeId) => {
    get().selectRepo(repoId)
    get().showNode(nodeId)
    useWikiStore.getState().setActiveView("code")
  },
}))
