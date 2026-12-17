import { expect, it } from "vitest"
import { getAppLayoutVisibility } from "./app-layout-visibility"
import { NAV_GROUPS } from "./nav-groups"

it("lists every main view once and keeps code apart", () => {
  const flat = NAV_GROUPS.flat()
  expect(new Set(flat).size).toBe(flat.length)
  expect(NAV_GROUPS[NAV_GROUPS.length - 1]).toEqual(["code", "scanner"])
  expect(flat).toEqual(["chat", "wiki", "inbox", "sources", "search", "graph", "lint", "review", "code", "scanner"])
})

it("gives the scanner area the whole window too", () =>
  expect(getAppLayoutVisibility("scanner", true)).toEqual({ showLeftPanel: false, hasRightPanel: false }))

it("gives the code area the whole window instead of the wiki side panels", () =>
  expect(getAppLayoutVisibility("code", true)).toEqual({ showLeftPanel: false, hasRightPanel: false }))
