import type { WikiProject } from "@/types/wiki"
import type { ProjectPathIndex } from "./wiki-page-resolver"
import { getRelativePath, isAbsolutePath, normalizePath } from "./path-utils"
import { projectLocationKey } from "./project-catalog"
import { localFileQuery } from "./local-file-query"
import { validSteps, type WorkStep } from "./work-steps"

export interface WorkFolder {
  name: string
  next: string
  date: string
  search?: FolderSearch
  steps?: WorkStep[]
  items: { path: string; done: boolean }[]
}

export interface Workspace {
  active: number
  folders: WorkFolder[]
}

export const fileKinds = ["all", "original", "source", "synthesis", "research", "journal", "wiki"] as const
export type FolderSearch = { query: string; kind: typeof fileKinds[number] }
export type FileKind = Exclude<FolderSearch["kind"], "all">
export type DeskFiles = ReadonlyMap<string, string>

export function workspaceKey(project: WikiProject) {
  return "workspace:v1:" + projectLocationKey(project)
}

function validPath(path: unknown): path is string {
  if (typeof path !== "string" || /[\x00-\x1f\x7f\\:\u202a-\u202e\u2066-\u2069]/.test(path)) return false
  if (path.split("/").some(part => !part || part.startsWith("."))) return false
  return (path.startsWith("wiki/") && /\.md$/i.test(path))
    || (path.startsWith("raw/sources/") && /\.(pdf|md|txt|docx?|xlsx?|odt|rtf|eml|png|jpe?g|webp)$/i.test(path))
}

export function workspacePath(project: WikiProject, path: string): string | null {
  const relative = getRelativePath(path, project.path)
  return validPath(relative) ? relative : null
}

// Resolve against actual file entries, never directories or paths reconstructed
// from preferences. A missing file stays on the checklist but cannot be opened.
export function deskFiles(project: WikiProject, index: ProjectPathIndex): DeskFiles {
  const files = new Map<string, string>()
  for (const entries of index.filesByName.values()) {
    for (const entry of entries) {
      if (!isAbsolutePath(entry.path)) continue
      const path = workspacePath(project, entry.path)
      if (path) files.set(path, normalizePath(entry.path))
    }
  }
  return files
}

export function fileKind(path: string): FileKind {
  if (path.startsWith("raw/sources/")) return "original"
  if (path.startsWith("wiki/sources/")) return "source"
  if (path.startsWith("wiki/synthesis/")) return "synthesis"
  if (path.startsWith("wiki/queries/")) return "research"
  if (/^wiki\/(codex-worklog|codex-status|log)(-|\.md$)/.test(path)) return "journal"
  return "wiki"
}

export function findFiles(files: DeskFiles, query: string, kind: FileKind | "all"): string[] {
  const test = query.trim() ? localFileQuery(query) : null
  const matches: string[] = []
  for (const path of files.keys()) {
    if (kind !== "all" && fileKind(path) !== kind) continue
    if (test && !test(path)) continue
    matches.push(path)
  }
  return matches
}

export function localDate(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0")
  return [String(date.getFullYear()).padStart(4, "0"), pad(date.getMonth() + 1), pad(date.getDate())].join("-")
}

function validDate(date: unknown) {
  return typeof date === "string" && (date === "" || (/^\d{4}-\d{2}-\d{2}$/.test(date)
    && localDate(new Date(date + "T12:00:00")) === date))
}

function emptyFolder(name: string): WorkFolder {
  return { name, next: "", date: "", items: [] }
}

export function createWorkspace(name: string): Workspace {
  return { active: 0, folders: [emptyFolder(name)] }
}

function nameKey(name: string) {
  return name.trim().normalize().toLowerCase()
}

export function changeFolderName(state: Workspace, value: string, create: boolean): Workspace | null {
  const name = value.trim()
  if (!name || name.length > 80 || state.folders.some((folder, i) =>
    (create || i !== state.active) && nameKey(folder.name) === nameKey(name))) return null
  if (create) return { active: state.folders.length, folders: [...state.folders, emptyFolder(name)] }
  return updateFolder(state, { name })
}

export function updateFolder(state: Workspace, changes: Partial<WorkFolder>): Workspace {
  return { ...state, folders: state.folders.map((folder, i) => i === state.active ? { ...folder, ...changes } : folder) }
}

export function removeFolder(state: Workspace): Workspace {
  if (state.folders.length === 1) return state
  const folders = state.folders.filter((_, i) => i !== state.active)
  return { active: Math.min(state.active, folders.length - 1), folders }
}

export function toggleFile(folder: WorkFolder, path: string): WorkFolder {
  if (!validPath(path)) throw new Error("Invalid workspace path")
  const items = folder.items.some(item => item.path === path)
    ? folder.items.filter(item => item.path !== path)
    : [...folder.items, { path, done: false }]
  return { ...folder, items }
}

export function parseWorkspace(raw: unknown): Workspace {
  const state = raw as Workspace
  if (!Array.isArray(state?.folders) || !Number.isInteger(state.active)
    || state.active < 0 || state.active >= state.folders.length) throw new Error("Invalid workspace")
  const names = new Set<string>()
  for (const folder of state.folders) {
    if (typeof folder?.name !== "string" || !nameKey(folder.name) || folder.name.length > 80
      || names.has(nameKey(folder.name)) || typeof folder.next !== "string" || folder.next.length > 500
      || !validDate(folder.date) || !Array.isArray(folder.items)) throw new Error("Invalid folder")
    names.add(nameKey(folder.name))
    if (folder.steps !== undefined && !validSteps(folder.steps)) throw new Error("Invalid work steps")
    const search = folder.search
    if (search !== undefined && (typeof search?.query !== "string" || search.query.length > 200
      || !fileKinds.includes(search.kind))) throw new Error("Invalid saved search")
    const seen = new Set<string>()
    for (const item of folder.items) {
      if (!validPath(item?.path) || seen.has(item.path) || typeof item.done !== "boolean") {
        throw new Error("Invalid reference")
      }
      seen.add(item.path)
    }
  }
  return state
}

export function folderHandoff(folder: WorkFolder, files: DeskFiles, language: "de" | "en"): string {
  const de = language === "de"
  const lines = [folder.name]
  if (folder.next.trim()) lines.push((de ? "Nächster Schritt – " : "Next step – ") + folder.next.trim())
  if (folder.date) lines.push((de ? "Wiedervorlage – " : "Follow-up – ") + folder.date)
  if (folder.steps?.length) {
    lines.push("", de ? "Prüfschritte" : "Checklist")
    for (const step of folder.steps) lines.push((step.done ? "[x] " : "[ ] ") + step.text)
    if (folder.items.length) lines.push("", de ? "Dateien" : "Files")
  }
  for (const { path, done } of folder.items) {
    const missing = files.has(path) ? "" : de ? " (nicht im Index)" : " (not indexed)"
    lines.push((done ? "[x] " : "[ ] ") + path + missing)
  }
  return lines.join("\n")
}
