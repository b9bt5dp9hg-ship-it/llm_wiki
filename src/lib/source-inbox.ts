import { invoke } from "@tauri-apps/api/core"
import { parseFrontmatter } from "./frontmatter"
import { loadCache } from "./ingest-cache"
import type { IngestTask } from "./ingest-queue"
import { sourcePages, sourceStatus } from "./local-source-api"
import { getFileStem, getRelativePath } from "./path-utils"
import { localFileQuery } from "./local-file-query"
import { projectLocationKey } from "./project-catalog"
import type { WikiProject } from "@/types/wiki"

export interface DocumentFile { path: string; addedAt: number }
interface SourceHeader { path: string; header: string }

export interface InboxDocument extends DocumentFile {
  title: string
  folder: string
  pages: string[]
  pageTitles: string[]
}
export type InboxRow = InboxDocument & { status: ReturnType<typeof sourceStatus>["status"] | "unverified" }
export type InboxFilter = "today" | "week" | "month" | "review" | "all"
// The old ID-only key cannot be attributed to one of several copies. Leave it
// untouched and remember a new filter only when the user chooses one.
export const inboxKey = (project: WikiProject) => "source-inbox:v2:folder:" + projectLocationKey(project)

function displayFile(doc: DocumentFile) {
  return {
    path: doc.path,
    addedAt: doc.addedAt,
    title: getFileStem(doc.path).replace(/^[a-f0-9]{64}__?/i, "").replace(/_+/g, " "),
    folder: doc.path.split("/").slice(2, -1).join("/"),
  }
}

export function snapshotInbox(
  project: WikiProject, documents: DocumentFile[], headers: SourceHeader[],
  cache: Parameters<typeof sourcePages>[2],
): InboxDocument[] {
  const links = sourcePages({ projectPath: project.path, paths: documents.map((d) => d.path) }, headers, cache)
  const headersByPath = new Map(headers.map(({ path, header }) => [path, header]))
  return documents.map((doc) => {
    const pages = links.get(doc.path) ?? []
    const pageTitles = pages.map((path) => {
      const title = parseFrontmatter(headersByPath.get(path) ?? "").frontmatter?.title
      return typeof title === "string" && title.trim() ? title.trim() : getFileStem(path)
    })
    const file = displayFile(doc)
    return { ...file, pages, pageTitles, title: pages.length === 1 ? pageTitles[0] : file.title }
  }).sort((a, b) => b.addedAt - a.addedAt || a.path.localeCompare(b.path))
}

export function listInboxFiles(projectId: string, projectPath: string) {
  return invoke<DocumentFile[]>("list_local_source_documents", { projectId, projectPath })
}

export function visibleInbox(
  rows: InboxRow[],
  filtered: InboxRow[],
  focus: DocumentFile | null,
  phase: "loading" | "unreadable" | "loaded" = "loaded",
): InboxRow[] {
  if (!focus) return filtered
  if (phase === "loaded") return rows.filter((row) => row.path === focus.path)
  // The ticket already verified this PDF. Neither a delayed header scan nor a
  // damaged unrelated page may hide it or make an old link look trustworthy.
  return [{ ...displayFile(focus), pages: [], pageTitles: [], status: "unverified" }]
}

// Native reads only. Opening this view never starts a rescan or a model.
export async function readInbox(project: WikiProject) {
  const args = { projectId: project.id, projectPath: project.path }
  const [documents, headers, cache] = await Promise.all([
    listInboxFiles(project.id, project.path),
    invoke<SourceHeader[]>("list_local_source_headers", args),
    loadCache(project.path),
  ])
  return snapshotInbox(project, documents, headers, cache?.entries ?? {})
}

export function makeInbox(documents: InboxDocument[], tasks: readonly IngestTask[], paused: boolean): InboxRow[] {
  const bySource = new Map<string, IngestTask[]>()
  for (const task of tasks) {
    const path = task.sourcePath.normalize()
    if (!bySource.has(path)) bySource.set(path, [])
    bySource.get(path)!.push(task)
  }
  return documents.map((doc) => {
    const matching = bySource.get(doc.path.normalize()) ?? []
    const state = sourceStatus(doc.path, doc.pages, matching, paused && matching.length > 0)
    // Keep an incomplete rerun visible even if an earlier summary exists.
    if (matching.some((task) => task.status === "failed") && state.status === "ready") state.status = "failed"
    return { ...doc, ...state }
  })
}

export function projectTasks(project: WikiProject, tasks: readonly IngestTask[]) {
  return tasks.filter((task) => task.projectId === project.id).map((task) => ({
    ...task, sourcePath: getRelativePath(task.sourcePath, project.path),
  }))
}

export function inboxFolders(documents: InboxDocument[]): string[] {
  const folders = new Set<string>()
  for (const { folder } of documents) {
    let path = ""
    if (!folder) continue
    for (const part of folder.split("/")) {
      path = path ? path + "/" + part : part
      folders.add(path)
    }
  }
  return [...folders].sort((a, b) => a.localeCompare(b))
}

export function filterInbox(rows: InboxRow[], folder: string, search: string, filter: InboxFilter, now: Date) {
  const days = filter === "month" ? 30 : filter === "week" ? 7 : filter === "today" ? 1 : 0
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1)
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const matches = search.trim() ? localFileQuery(search) : null
  return rows.filter((row) => {
    if (folder && row.folder !== folder && !row.folder.startsWith(folder + "/")) return false
    if (filter === "review" && !["ambiguous", "missing", "failed", "cancelled"].includes(row.status)) return false
    if (days && !(row.addedAt >= +start && row.addedAt < +end)) return false
    return !matches || matches(row.path, row.title, ...row.pageTitles)
  })
}
