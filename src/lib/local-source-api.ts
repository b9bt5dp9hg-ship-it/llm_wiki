import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { fileExists } from "@/commands/fs"
import { confineCachedWrittenPath, loadCache } from "./ingest-cache"
import type { DocumentFile } from "./source-inbox"
import type { IngestTask } from "./ingest-queue"
import { getRelativePath, isAbsolutePath, normalizePath } from "./path-utils"
import { sourceSummarySlugCandidatesFromIdentity } from "./source-identity"
import { parseFrontmatter } from "./frontmatter"
import { isUsageLimitError } from "./usage-limit"

export interface SourceRequest {
  requestId: string
  projectId: string
  projectPath: string
  action: "open" | "inbox" | "status" | "enqueue"
  paths: string[]
  retry: boolean
}

interface Header { path: string; header: string }
interface CacheEntry { filesWritten: string[] }
interface SourceItem {
  path: string
  pages: string[]
  status: "ready" | "ambiguous" | "missing" | "absent" | "paused" | "pending" | "processing" | "failed" | "cancelled"
  transient?: boolean
}

function identity(reference: string, root: string): string {
  const relative = getRelativePath(reference, root)
  if (isAbsolutePath(relative)) return ""
  return relative.replace(/^raw\/sources\//, "").normalize()
}

// Resolve a whole batch in one pass. A cache entry or slug helps rank
// suggestions, but only an exact source reference on a real page is proof.
export function sourcePages(req: Pick<SourceRequest, "projectPath" | "paths">, headers: Header[], cache: Record<string, CacheEntry>) {
  const index = new Map<string, Set<string>>()
  for (const { path, header } of headers) {
    if (!path.startsWith("wiki/sources/") || confineCachedWrittenPath(req.projectPath, path) !== path) continue
    const refs = parseFrontmatter(header).frontmatter?.sources
    if (!refs) continue
    for (const ref of Array.isArray(refs) ? refs : [refs]) {
      const key = identity(ref, req.projectPath)
      if (!index.has(key)) index.set(key, new Set())
      index.get(key)!.add(path)
    }
  }
  const pages = new Map<string, string[]>()
  for (const path of req.paths) {
    const key = identity(path, req.projectPath)
    const found = index.get(key) ?? new Set<string>()
    const cached = cache[key]?.filesWritten
    const ranked = [
      ...sourceSummarySlugCandidatesFromIdentity(key).map((slug) => "wiki/sources/" + slug + ".md"),
      ...(Array.isArray(cached) ? cached : []),
      ...Array.from(found).sort(),
    ]
    pages.set(path, [...new Set(ranked.filter((candidate) => found.has(candidate)))])
  }
  return pages
}

export function sourceStatus(path: string, pages: string[], queue: IngestTask[], paused: boolean): SourceItem {
  const tasks = queue.filter((t) => t.sourcePath.normalize() === path.normalize())
  if (tasks.some((t) => t.status === "processing")) return { path, pages, status: "processing" }
  if (tasks.some((t) => t.status === "pending")) return { path, pages, status: paused ? "paused" : "pending" }
  if (tasks.some((t) => t.status === "cancelled")) return { path, pages, status: "cancelled" }
  const failed = tasks.find((t) => t.status === "failed")
  if (failed) {
    const error = failed.error ?? ""
    const transient = isUsageLimitError(error) ||
      /network|timed?\s*out|timeout|econnreset|temporarily unavailable|\b50[234]\b/i.test(error)
    return { path, pages, status: "failed", transient }
  }
  if (pages.length) return { path, pages, status: pages.length === 1 ? "ready" : "ambiguous" }
  return { path, pages, status: paused ? "paused" : "missing" }
}

// UI and external navigation share a single transition. Reject overlapping
// switches instead of allowing an outgoing flush of half-hydrated stores.
export function createProjectTransition() {
  let busy = false
  return {
    isBusy: () => busy,
    async run(work: () => Promise<void>) {
      if (busy) throw new Error("project_busy")
      busy = true
      try { await work() } finally { busy = false }
    },
  }
}

export async function openRequestedPage(
  req: SourceRequest,
  isActive: () => boolean,
  switchProject: () => Promise<void>,
  read: (path: string) => Promise<string>,
  preview: (path: string, content: string) => void,
) {
  const [path] = req.paths
  if (req.paths.length !== 1 || confineCachedWrittenPath(req.projectPath, path) !== path) {
    throw new Error("invalid_page")
  }
  if (!isActive()) await switchProject()
  if (!isActive()) throw new Error("project_changed")
  const fullPath = normalizePath(req.projectPath) + "/" + path
  const content = await read(fullPath)
  if (!isActive()) throw new Error("project_changed")
  preview(fullPath, content)
}

// This action only selects an existing file in the desktop inbox. It never
// enters resolveSources, which also handles queue mutations.
export async function openRequestedInbox(
  req: SourceRequest,
  isActive: () => boolean,
  switchProject: () => Promise<void>,
  list: () => Promise<readonly DocumentFile[]>,
  focus: (file: DocumentFile) => void,
) {
  const [path] = req.paths
  if (req.action !== "inbox" || req.retry || req.paths.length !== 1 ||
    !path.startsWith("raw/sources/") || !/\.pdf$/i.test(path) ||
    /[\\:\x00-\x1f]/.test(path) || path.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("invalid_source")
  }
  const matches = (await list()).filter((row) => row.path.normalize() === path.normalize())
  if (matches.length !== 1 || !Number.isFinite(matches[0].addedAt) ||
    !Number.isFinite(new Date(matches[0].addedAt).getTime())) throw new Error("source_unavailable")
  if (!isActive()) await switchProject()
  if (!isActive()) throw new Error("project_changed")
  focus(matches[0])
}

async function resolveSources(req: SourceRequest): Promise<SourceItem[]> {
  const { projectId, projectPath, paths } = req
  if (paths.some((path) => !/^raw\/sources\/.+\.pdf$/i.test(path) ||
    path.includes("\\") || path.split("/").some((part) => !part || part === "." || part === ".."))) {
    throw new Error("invalid_source")
  }
  const [headers, cache, exists, { localSourceQueue }, { folderContextForSourcePath }] = await Promise.all([
    invoke<Header[]>("list_local_source_headers", { projectId, projectPath }),
    loadCache(projectPath),
    Promise.all(paths.map((path) => fileExists(projectPath + "/" + path))),
    import("./ingest-queue"),
    import("./source-lifecycle"),
  ])
  const pages = sourcePages(req, headers, cache?.entries ?? {})
  const files = req.action === "enqueue" ? paths
    .filter((_, i) => exists[i])
    .map((sourcePath) => ({ sourcePath, folderContext: folderContextForSourcePath(sourcePath) })) : []
  // A partial page can survive a failed ingest. The queue checks both the
  // retry flag and current task state atomically before accepting such paths.
  const withPages = new Set(paths.filter((path) => pages.get(path)?.length))
  const { tasks, paused } = await localSourceQueue(projectId, projectPath, files, req.retry, withPages)
  return paths.map((path, i) => exists[i]
    ? sourceStatus(path, pages.get(path)!, tasks, paused)
    : { path, pages: [], status: "absent" })
}

// A second project switch must not interleave with a flush or hydration.
// Reject overlapping writes instead of running late after an HTTP timeout.
let writing = false
export async function listenForLocalSources(open: (req: SourceRequest) => Promise<void>) {
  return listen<{ requestId: string }>("local-source-request", async ({ payload }) => {
    // Events are only wake-ups. All parameters must come from the single-use
    // pending ticket created by an authenticated request in the Rust backend.
    const requestId = payload?.requestId
    if (typeof requestId !== "string") return
    const req = await invoke<SourceRequest>("claim_local_source_request", { requestId }).catch(() => null)
    if (!req) return
    const write = req.action !== "status"
    let result: { ok: boolean; items?: SourceItem[] } = { ok: false }
    if (!write || !writing) {
      if (write) writing = true
      try {
        if (req.action === "open" || req.action === "inbox") {
          await open(req)
          result = { ok: true }
        } else {
          result = { ok: true, items: await resolveSources(req) }
        }
      } catch {
        // Never forward file paths, model errors or document content.
      } finally {
        if (write) writing = false
      }
    }
    await invoke("complete_local_source_request", { requestId, result }).catch(() => {
      // The requester may have disconnected or timed out.
    })
  }, { target: "main" })
}
