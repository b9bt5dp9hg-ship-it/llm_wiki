import { describe, expect, it } from "vitest"
import { projectCatalog, filterProjects, parseFavorites } from "./project-catalog"

const recent = { id: "p", name: "Current", path: "/docs/new" }
const entry = (id: string, lastOpened: number, path = "/docs/" + id) =>
  ({ id, name: id, path, lastOpened })

describe("project picker", () => {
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
    const catalog = projectCatalog([recent], [stale, moved])
    expect(filterProjects(catalog, "all", "", [])).toEqual([moved])
    expect(filterProjects(catalog, "recent", "", [])).toEqual([moved])
    expect(filterProjects(catalog, "favorites", "", ["p", "gone"])).toEqual([moved])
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
