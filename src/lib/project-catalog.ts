import type { WikiProject } from "@/types/wiki"
import type { ProjectRegistryEntry } from "./project-identity"
import { isAbsolutePath, normalizePath } from "./path-utils"

export type ProjectFilter = "recent" | "favorites" | "all"
type CatalogEntry = { project: WikiProject; recentPaths: string[] }

export function recentProjectPathKey(path: string): string {
  const normalized = normalizePath(path).replace(/\/+$/, "") || "/"
  return /^[A-Za-z]:($|\/)/.test(normalized) || normalized.startsWith("//")
    ? normalized.toLowerCase()
    : normalized
}

function validProject(p: WikiProject) {
  return p && typeof p.id === "string" && p.id.trim() && typeof p.name === "string"
    && typeof p.path === "string" && isAbsolutePath(p.path)
    && !/[\x00-\x1f]/.test(p.path) && !normalizePath(p.path).split("/").includes("..")
}

// A moved folder, a copy with the same UUID and a new wiki at an old path
// must not inherit each other's local state.
export function projectLocationKey(project: WikiProject) {
  return JSON.stringify([project.id, recentProjectPathKey(project.path)])
}

function openedAt(project: ProjectRegistryEntry) {
  const value = project.lastOpened
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

// Only ambiguous history entries need a directory existence check. A failed
// probe must not hide a potentially live copy, e.g. on a disconnected drive.
export async function missingHistoryPaths(
  recent: WikiProject[], registry: ProjectRegistryEntry[], exists: (path: string) => Promise<boolean>,
) {
  const paths = new Map(registry.filter(validProject).map(p => [p.id, recentProjectPathKey(p.path)]))
  const missing = new Set<string>()
  await Promise.all(recent.filter(validProject).map(async p => {
    const registered = paths.get(p.id)
    if (!registered || registered === recentProjectPathKey(p.path)) return
    try {
      if (await exists(p.path) === false) missing.add(p.path)
    } catch { /* An unknown path is still selectable. */ }
  }))
  return missing
}

// The watcher/clipper history stays separate from the complete registry.
export function projectCatalog(
  recent: WikiProject[], registry: ProjectRegistryEntry[], missing: ReadonlySet<string> = new Set(),
): CatalogEntry[] {
  const known = new Map<string, WikiProject>()
  const byPath = new Map<string, WikiProject>()
  for (const project of registry.filter(validProject).sort((a, b) => openedAt(b) - openedAt(a))) {
    const key = recentProjectPathKey(project.path)
    if (!known.has(project.id) && !byPath.has(key)) {
      known.set(project.id, project)
      byPath.set(key, project)
    }
  }

  const entries = new Map<string, CatalogEntry>()
  function add(project: WikiProject, historyPath?: string) {
    const key = recentProjectPathKey(project.path)
    const row = entries.get(key) ?? { project, recentPaths: [] as string[] }
    if (historyPath) row.recentPaths.push(historyPath)
    entries.set(key, row)
  }
  for (const p of recent.filter(validProject)) {
    const moved = missing.has(p.path) ? known.get(p.id) : undefined
    add(moved ?? byPath.get(recentProjectPathKey(p.path)) ?? p, p.path)
  }
  for (const project of known.values()) add(project)
  return [...entries.values()]
}

function searchTerms(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss")
    .split(/[\s/\\._-]+/).filter(Boolean)
}

export function filterProjects(
  catalog: CatalogEntry[], filter: ProjectFilter, query: string, favorites: string[],
): WikiProject[] {
  const terms = searchTerms(query)
  return catalog.filter(({ project, recentPaths }) => {
    if (filter === "recent" && !recentPaths.length) return false
    if (filter === "favorites" && !favorites.includes(projectLocationKey(project))) return false
    const text = searchTerms(project.name + " " + project.path).join(" ")
    return terms.every(term => text.includes(term))
  }).map(entry => entry.project)
}

export function parseFavorites(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.every(id => typeof id === "string")) throw new Error("Invalid favorites")
  return [...new Set(raw)]
}
