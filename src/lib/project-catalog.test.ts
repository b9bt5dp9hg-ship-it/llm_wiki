import { describe, expect, it } from "vitest"
import { projectCatalog, filterProjects, parseFavorites, missingHistoryPaths, projectLocationKey } from "./project-catalog"

const recent = { id: "p", name: "Current", path: "/docs/new" }
const entry = (id: string, lastOpened: number, path = "/docs/" + id) =>
  ({ id, name: id, path, lastOpened })

describe("project picker", () => {
  it("uses the dated desktop entry when an older alias has no opening time, in either order", () => {
    const alias = { ...recent, id: "archive" }
    const current = { ...recent, lastOpened: 20 }
    for (const registry of [[alias, current], [current, alias]]) {
      const catalog = projectCatalog([recent], registry)
      expect(filterProjects(catalog, "all", "", [])).toEqual([current])
      expect(filterProjects(catalog, "recent", "", [])).toEqual([current])
    }
  })

  it("keeps the original star if another ID takes over an untimed entry's path", () => {
    const alias = { ...recent, id: "archive" }
    const current = { ...recent, lastOpened: 20 }
    const star = [projectLocationKey(alias)]
    const catalog = projectCatalog([recent], [alias, current])
    expect(filterProjects(catalog, "favorites", "", star)).toEqual([])
    expect(filterProjects(catalog, "favorites", "", [...star, projectLocationKey(current)])).toEqual([current])
    expect(filterProjects(projectCatalog([], [alias]), "favorites", "", star)).toEqual([alias])
  })

  it("makes all registered projects searchable without expanding the watcher’s recent list", () => {
    const projects = Array.from({ length: 30 }, (_, i) => entry("Test-" + i, i))
    const recents = projects.slice(0, 10)
    const catalog = projectCatalog(recents, projects)
    expect(filterProjects(catalog, "recent", "", [])).toEqual(recents)
    expect(filterProjects(catalog, "all", "test 29", [])).toEqual([projects[29]])
    expect(filterProjects(catalog, "all", "", [])).toHaveLength(30)
    expect(recents).toHaveLength(10)
  })

  it("uses the current registry path when a project moved, and ignores stale duplicate paths", () => {
    const moved = entry("p", 8, "C:/Docs/Today")
    const stale = entry("old", 2, "c:\\DOCS\\Today\\")
    const catalog = projectCatalog([recent], [stale, moved], new Set([recent.path]))
    expect(filterProjects(catalog, "all", "", [])).toEqual([moved])
    expect(filterProjects(catalog, "recent", "", [])).toEqual([moved])
    expect(filterProjects(catalog, "favorites", "", [projectLocationKey(moved), "gone"])).toEqual([moved])
  })

  it("keeps live copies with a shared ID distinct and only checks ambiguous paths", async () => {
    const copy = { ...recent, path: "/docs/copy", lastOpened: 90 }
    const unrelated = entry("other", 0)
    const paths: string[] = []
    const recents = [copy, recent, unrelated]
    const registry = [copy, unrelated]
    const missing = await missingHistoryPaths(recents, registry, async path => { paths.push(path); return true })
    expect(paths).toEqual([recent.path])
    const catalog = projectCatalog(recents, registry, missing)
    expect(filterProjects(catalog, "recent", "", [])).toEqual(recents)
    expect(filterProjects(catalog, "favorites", "", [projectLocationKey(recent)])).toEqual([recent])
    expect(await missingHistoryPaths(recents, registry, async () => { throw Error("offline") })).toEqual(new Set())
  })

  it("retains every stale history path behind the single row of a moved project", async () => {
    const moved = { ...recent, path: "/moved", lastOpened: 99 }
    const recents = [moved, recent]
    const missing = await missingHistoryPaths(recents, [moved], async () => false)
    const catalog = projectCatalog(recents, [moved], missing)
    expect(catalog).toEqual([{ project: moved, recentPaths: [moved.path, recent.path] }])
  })

  it("keeps projects removed from recents discoverable, matches umlauts and disambiguates by path", () => {
    const other = { ...entry("other", 2, "/other/one"), name: "Prüfung" }
    const catalog = projectCatalog([recent], [other])
    expect(filterProjects(catalog, "recent", "", [])).toEqual([recent])
    expect(filterProjects(catalog, "all", "PRÜFUNG oth", [])).toEqual([other])
    expect(filterProjects(catalog, "all", "prufung", [])).toEqual([other])
    expect(filterProjects(catalog, "favorites", "one", ["p"])).toEqual([])
  })

  it("does not turn corrupt saved records or favorites into project targets", () => {
    const bad = [null, {}, { ...recent, id: "" }, entry("bad", 10, "../not-a-project")]
    const catalog = projectCatalog([recent], bad as never[])
    expect(filterProjects(catalog, "all", "", [])).toEqual([recent])
    expect(parseFavorites(["p", "p", "q"])).toEqual(["p", "q"])
    expect(() => parseFavorites(["x", 3])).toThrow()
  })
})
