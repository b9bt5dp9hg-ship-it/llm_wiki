import { expect, it } from "vitest"
import type { CodeRepo, NodeSummary } from "@/commands/code-graph"
import { breadcrumb, errorText, groupTitle, locationOf, relationLabel, repoBadge, shortCommit } from "./code-view-model"

const st = (change: Partial<CodeRepo>): CodeRepo => ({
  id: "one", name: "One", root: "/Shelf/One", graphPath: "/Shelf/One/graphify-out/graph.json", exists: true, hasGraph: true,
  graphModified: 1, builtAtCommit: "abc", headCommit: "abc", fresh: true, loadError: null, ...change,
})
const node = (change: Partial<NodeSummary>): NodeSummary => ({
  id: "n", label: "main", kind: "code", file: "client/app.ts", line: 10, community: 0, degree: 1, ...change,
})

it("derives repository badges", () => {
  expect(repoBadge(st({ exists: false }))).toBe("missing")
  expect(repoBadge(st({ hasGraph: false }))).toBe("noGraph")
  expect(repoBadge(st({ fresh: true }))).toBe("fresh")
  expect(repoBadge(st({ fresh: false }))).toBe("stale")
  expect(repoBadge(st({ fresh: null }))).toBe("unknown")
  expect(repoBadge(st({ loadError: "could not parse graph.json" }))).toBe("damaged")
})

it("labels relations by direction", () => {
  expect(relationLabel("calls", "out", "de")).toBe("Ruft auf")
  expect(relationLabel("calls", "in", "de")).toBe("Aufgerufen von")
  expect(relationLabel("imports", "out", "de")).toBe("Importiert")
  expect(relationLabel("contains", "in", "de")).toBe("Enthalten in")
  expect(relationLabel("imports_from", "in", "en")).toBe("Imported from by")
  expect(relationLabel("uses", "out", "de")).toBe("uses")
  expect(relationLabel("rare_thing", "in", "en")).toBe("rare thing (incoming)")
})

it("says how many members of a group are not listed", () => {
  expect(groupTitle({ relation: "calls", direction: "in", total: 3, nodes: [node({}), node({}), node({})] }, "de")).toBe("Aufgerufen von · 3")
  expect(groupTitle({ relation: "calls", direction: "in", total: 80, nodes: [node({})] }, "de")).toBe("Aufgerufen von · 1 von 80")
})

it("builds breadcrumbs", () => {
  expect(breadcrumb({ kind: "overview" }, { repo: "One" })).toEqual(["One"])
  expect(breadcrumb({ kind: "community", id: 1 }, { repo: "One", community: "Server" })).toEqual(["One", "Server"])
  expect(breadcrumb({ kind: "node", id: "x" }, { repo: "One", community: "Server", node: "handleRequest" }))
    .toEqual(["One", "Server", "handleRequest"])
  expect(breadcrumb({ kind: "path", from: "a", to: "b" }, { repo: "One", node: "main", target: "verifyPurchase" }))
    .toEqual(["One", "main → verifyPurchase"])
})

it("shows locations and commits compactly", () => {
  expect(locationOf(node({}))).toBe("client/app.ts:10")
  expect(locationOf(node({ line: null }))).toBe("client/app.ts")
  expect(locationOf(node({ file: null }))).toBe("")
  expect(shortCommit("0123456789abcdef")).toBe("01234567")
  expect(shortCommit(null)).toBe("–")
})

it("translates error codes and passes other errors on", () => {
  expect(errorText("graphify-missing", "de")).toContain("uv tool install graphifyy")
  expect(errorText(new Error("not-found"), "de")).not.toContain("not-found")
  expect(errorText("could not parse graph.json", "de")).toBe("could not parse graph.json")
})
