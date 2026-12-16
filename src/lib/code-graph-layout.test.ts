import { expect, it } from "vitest"
import type { NodeSummary, Overview, SubGraph } from "@/commands/code-graph"
import { buildOverview, buildSubgraph, communityColor, labelSuffixes, layoutGraph, layoutPath } from "./code-graph-layout"

const node = (id: string, change: Partial<NodeSummary> = {}): NodeSummary => ({
  id, label: id, kind: "code", file: `${id}.ts`, line: 1, community: 0, degree: 1, ...change,
})
const sub = (edges: [string, string, string][]): SubGraph => ({
  nodes: [...new Set(edges.flatMap(([a, b]) => [a, b]))].map((id) => node(id)),
  edges: edges.map(([source, target, relation]) => ({ source, target, relation })),
  truncated: false,
})
const chain4 = sub([["a", "b", "calls"], ["b", "c", "calls"], ["c", "d", "calls"]])
const area = (id: number, name: string, size: number) => ({ id, name, size, top: [] })
const ov3: Overview = {
  meta: { nodeCount: 12, edgeCount: 12, skippedEdges: 0, builtAtCommit: null },
  communities: [area(0, "Client", 60), area(1, "Server", 40), area(2, "Doku", 2)],
  links: [{ a: 0, b: 1, weight: 5 }, { a: 1, b: 2, weight: 1 }],
}

it("turns the overview into community nodes and links", () => {
  const g = buildOverview(ov3, 60)
  expect([g.order, g.size]).toEqual([3, 2])
  expect(g.getNodeAttribute("c:0", "label")).toBe("Client")
  expect(g.getNodeAttribute("c:0", "size")).toBeGreaterThan(g.getNodeAttribute("c:2", "size"))
})

it("limits the overview and drops links to hidden areas", () => {
  const g = buildOverview(ov3, 2)
  expect([g.order, g.size]).toEqual([2, 1])
})

it("merges parallel edges and keeps relations", () => {
  const g = buildSubgraph(sub([["a", "b", "calls"], ["a", "b", "references"], ["a", "a", "calls"]]))
  expect(g.size).toBe(1)
  expect(g.getEdgeAttribute(g.edges()[0], "relations")).toEqual(["calls", "references"])
})

it("highlights a path", () => {
  const g = buildSubgraph(chain4, { highlight: ["a", "b", "c"] })
  expect(["a", "b", "c"].every((n) => g.getNodeAttribute(n, "highlighted"))).toBe(true)
  expect(g.getNodeAttribute("d", "highlighted")).toBe(false)
  expect(g.getEdgeAttribute(g.edge("a", "b")!, "highlighted")).toBe(true)
  expect(g.getEdgeAttribute(g.edge("c", "d")!, "highlighted")).toBe(false)
})

it("lays out deterministically", () => {
  const a = buildSubgraph(chain4)
  const b = buildSubgraph({ ...chain4, nodes: [...chain4.nodes].reverse() })
  layoutGraph(a, 7)
  layoutGraph(b, 7)
  a.forEachNode((n, at) => {
    expect(Number.isFinite(at.x)).toBe(true)
    expect([at.x, at.y]).toEqual([b.getNodeAttribute(n, "x"), b.getNodeAttribute(n, "y")])
  })
})

it("survives graphs without nodes or edges", () => {
  const empty = buildSubgraph({ nodes: [], edges: [], truncated: false })
  layoutGraph(empty, 1)
  const one = buildSubgraph({ nodes: [node("a")], edges: [], truncated: false })
  layoutGraph(one, 1)
  expect(Number.isFinite(one.getNodeAttribute("a", "x"))).toBe(true)
})

it("colors communities stably", () => {
  expect(communityColor(3, false)).toBe(communityColor(3, false))
  expect(communityColor(3, false)).not.toBe(communityColor(4, false))
  expect(communityColor(3, false)).toMatch(/^#[0-9a-f]{6}$/)
})

it("tells symbols with the same name apart by file", () => {
  const same = [node("a", { label: "update()", file: "client/app.ts" }), node("b", { label: "update()", file: "server/db.ts" }), node("c", { label: "main()" })]
  expect([...labelSuffixes(same)]).toEqual([["a", "app.ts"], ["b", "db.ts"]])
})

it("stacks a path and draws no arrows when the direction was ignored", () => {
  const g = buildSubgraph(chain4, { highlight: ["a", "b", "c", "d"] })
  layoutPath(g, ["a", "b", "c", "d"], false)
  expect(["a", "b", "c", "d"].map((n) => g.getNodeAttribute(n, "y"))).toEqual([-0, -1, -2, -3])
  expect(g.edges().every((edge) => g.getEdgeAttribute(edge, "type") === "line")).toBe(true)
})

it("leaves no nodes on top of each other", () => {
  const star = buildSubgraph(sub(Array.from({ length: 80 }, (_, i) => ["hub", `n${i}`, "calls"] as [string, string, string])))
  layoutGraph(star, 1)
  const nodes = star.mapNodes((_, at) => at)
  const tight = nodes.flatMap((a, i) => nodes.slice(i + 1).filter((b) => Math.hypot(a.x - b.x, a.y - b.y) < a.size + b.size))
  expect(tight).toEqual([])
})
