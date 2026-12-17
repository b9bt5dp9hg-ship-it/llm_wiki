import { invoke } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"

export interface CodeRepo {
  id: string
  name: string
  root: string
  graphPath: string
  exists: boolean
  hasGraph: boolean
  graphModified: number | null
  builtAtCommit: string | null
  headCommit: string | null
  /** `null` when the graph or the folder has no commit to compare. */
  fresh: boolean | null
  /** Why the newest graph file is not in use. */
  loadError: string | null
}

export interface NodeSummary {
  id: string
  label: string
  kind: string
  file: string | null
  line: number | null
  community: number | null
  degree: number
}

export interface EdgeView { source: string; target: string; relation: string }
export interface SubGraph { nodes: NodeSummary[]; edges: EdgeView[]; truncated: boolean }
export interface CommunitySummary { id: number; name: string; size: number; top: NodeSummary[] }
export interface CommunityLink { a: number; b: number; weight: number }
export interface GraphMeta { nodeCount: number; edgeCount: number; skippedEdges: number; builtAtCommit: string | null }
export interface Overview { meta: GraphMeta; communities: CommunitySummary[]; links: CommunityLink[] }
export interface RelationGroup { relation: string; direction: "in" | "out"; total: number; nodes: NodeSummary[] }
export interface NodeDetail { node: NodeSummary; communityName: string | null; relations: RelationGroup[] }
export interface RepoHit { repoId: string; repoName: string; node: NodeSummary }
export interface FolderProbe { isGit: boolean; codeFiles: number; totalFiles: number; hasGraph: boolean; isCodeRepo: boolean }
export interface CodeGraphUpdate {
  repoId: string
  phase: "queued" | "running" | "line" | "done" | "failed"
  jobId?: string
  message?: string
}

export const CODE_COMMANDS = [
  "code_repos_list", "code_repo_add", "code_repo_remove", "code_folder_probe",
  "code_graph_overview", "code_graph_search", "code_graph_node", "code_graph_neighborhood", "code_graph_community",
  "code_graph_path", "code_graph_dependents", "code_graph_update", "code_open_file",
] as const

const call = <T>(command: (typeof CODE_COMMANDS)[number], args?: Record<string, unknown>) =>
  args ? invoke<T>(command, args) : invoke<T>(command)

export const listCodeRepos = () => call<CodeRepo[]>("code_repos_list")
export const addCodeRepo = (root: string) => call<CodeRepo>("code_repo_add", { root })
export const removeCodeRepo = (id: string) => call<void>("code_repo_remove", { id })
export const probeFolder = (path: string) => call<FolderProbe>("code_folder_probe", { path })
export const codeOverview = (repoId: string) => call<Overview>("code_graph_overview", { repoId })
export const searchCode = (repoId: string | null, query: string, limit: number) =>
  call<RepoHit[]>("code_graph_search", { repoId, query, limit })
export const codeNode = (repoId: string, nodeId: string) => call<NodeDetail>("code_graph_node", { repoId, nodeId })
export const codeNeighborhood = (repoId: string, nodeId: string, depth: number, limit: number, relations: string[] | null) =>
  call<SubGraph>("code_graph_neighborhood", { repoId, nodeId, depth, limit, relations })
export const codeCommunity = (repoId: string, community: number, limit: number) =>
  call<SubGraph>("code_graph_community", { repoId, community, limit })
export const codePath = (repoId: string, from: string, to: string, directed: boolean) =>
  call<NodeSummary[] | null>("code_graph_path", { repoId, from, to, directed })
export const codeDependents = (repoId: string, nodeId: string, depth: number, limit: number) =>
  call<SubGraph>("code_graph_dependents", { repoId, nodeId, depth, limit })
export const updateCodeGraph = (repoId: string) => call<void>("code_graph_update", { repoId })
export const openCodeFile = (repoId: string, file: string) => call<void>("code_open_file", { repoId, file })

export function onCodeGraphUpdate(callback: (update: CodeGraphUpdate) => void): Promise<UnlistenFn> {
  return listen<CodeGraphUpdate>("code-graph-update", (event) => callback(event.payload))
}
