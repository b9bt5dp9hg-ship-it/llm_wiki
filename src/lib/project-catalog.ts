import type { WikiProject } from "@/types/wiki"
import type { ProjectRegistryEntry } from "./project-identity"
import { isAbsolutePath, normalizePath } from "./path-utils"

export type ProjectFilter = "recent" | "favorites" | "all"
type CatalogEntry = { project: WikiProject; recent: boolean }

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

// The ten-entry watcher/clipper history stays separate from the complete registry.
// A moved project keeps its stable ID. A reused path belongs to its latest registration.
export function projectCatalog(recent: WikiProject[], registry: ProjectRegistryEntry[]): CatalogEntry[] {
  const known = new Map<string, WikiProject>()
  const byPath = new Map<string, WikiProject>()
  for (const project of registry.filter(validProject).sort((a, b) => b.lastOpened - a.lastOpened)) {
    const key = recentProjectPathKey(project.path)
    if (!known.has(project.id) && !byPath.has(key)) {
      known.set(project.id, project)
      byPath.set(key, project)
    }
  }

  const entries = new Map<string, CatalogEntry>()
  function add(project: WikiProject, recent: boolean) {
    const key = recentProjectPathKey(project.path)
    if (!entries.has(key)) entries.set(key, { project, recent })
  }
  for (const p of recent.filter(validProject)) {
    add(known.get(p.id) ?? byPath.get(recentProjectPathKey(p.path)) ?? p, true)
  }
  for (const project of known.values()) add(project, false)
  return [...entries.values()]
}

export function searchTerms(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss")
    .split(/[\s/\\._-]+/).filter(Boolean)
}

export function filterProjects(
  catalog: CatalogEntry[], filter: ProjectFilter, query: string, favorites: string[],
): WikiProject[] {
  const terms = searchTerms(query)
  return catalog.filter(({ project, recent }) => {
    if (filter === "recent" && !recent) return false
    if (filter === "favorites" && !favorites.includes(project.id)) return false
    const text = searchTerms(project.name + " " + project.path).join(" ")
    return terms.every(term => text.includes(term))
  }).map(entry => entry.project)
}

export function parseFavorites(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.every(id => typeof id === "string")) throw new Error("Invalid favorites")
  return [...new Set(raw)]
}
