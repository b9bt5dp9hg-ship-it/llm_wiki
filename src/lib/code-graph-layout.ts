import Graph from "graphology"
import forceAtlas2 from "graphology-layout-forceatlas2"
import { fileName } from "@/lib/code-routing"
import type { NodeSummary, Overview, SubGraph } from "@/commands/code-graph"

const MAX_LABEL = 44
/** Side length the node sizes are meant for. */
const CANVAS = 800
const MAX_STRETCH = 1.8

const shorten = (text: string) => (text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL - 1).trimEnd()}…` : text)

/** Neighboring ids get clearly different hues (golden angle). */
export function communityColor(id: number, dark: boolean): string {
  const hue = (id * 137.508 + 210) % 360
  const saturation = dark ? 0.62 : 0.58
  // Vary the lightness a little as well: there are more areas than hues.
  const lightness = (dark ? 0.66 : 0.52) + ((id % 3) - 1) * 0.05
  const a = saturation * Math.min(lightness, 1 - lightness)
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12
    return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0")
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`
}

/** File names for symbols whose label occurs more than once. */
export function labelSuffixes(nodes: NodeSummary[]): Map<string, string> {
  const count = new Map<string, number>()
  for (const node of nodes) count.set(node.label, (count.get(node.label) ?? 0) + 1)
  return new Map(nodes
    .filter((node) => node.file && (count.get(node.label) ?? 0) > 1)
    .map((node) => [node.id, fileName(node.file!)]))
}

export function buildOverview(overview: Overview, max: number): Graph {
  const graph = new Graph({ type: "undirected", multi: false })
  const shown = [...overview.communities].sort((a, b) => b.size - a.size || a.id - b.id).slice(0, max)
  const largest = Math.max(1, ...shown.map((area) => area.size))
  for (const area of shown.sort((a, b) => a.id - b.id)) {
    graph.addNode(`c:${area.id}`, {
      label: shorten(area.name), size: 5 + 19 * Math.sqrt(area.size / largest), community: area.id, highlighted: false,
    })
  }
  const heaviest = Math.max(1, ...overview.links.map((link) => link.weight))
  for (const { a, b, weight } of overview.links) {
    if (!graph.hasNode(`c:${a}`) || !graph.hasNode(`c:${b}`)) continue
    graph.addEdge(`c:${a}`, `c:${b}`, { size: 0.8 + 3.2 * Math.sqrt(weight / heaviest), weight, relations: [], highlighted: false })
  }
  return graph
}

export function buildSubgraph(sub: SubGraph, options: { highlight?: string[] } = {}): Graph {
  const graph = new Graph({ type: "directed", multi: false })
  const suffixes = labelSuffixes(sub.nodes)
  // The layout depends on the order, so it must not depend on the answer's order.
  for (const node of [...sub.nodes].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const suffix = suffixes.get(node.id)
    graph.mergeNode(node.id, {
      label: shorten(node.label) + (suffix ? ` · ${suffix}` : ""),
      size: 4 + Math.min(9, Math.sqrt(node.degree) * 1.2),
      community: node.community, kind: node.kind, degree: node.degree,
      highlighted: options.highlight?.includes(node.id) ?? false,
    })
  }
  const path = new Set(options.highlight?.slice(1).map((id, i) => `${options.highlight![i]}\n${id}`))
  for (const { source, target, relation } of [...sub.edges].sort((a, b) =>
    a.source.localeCompare(b.source) || a.target.localeCompare(b.target) || a.relation.localeCompare(b.relation))) {
    if (source === target || !graph.hasNode(source) || !graph.hasNode(target)) continue
    const known = graph.edge(source, target)
    if (known) {
      graph.updateEdgeAttribute(known, "relations", (relations: string[] | undefined) =>
        [...new Set([...(relations ?? []), relation])])
    } else {
      const highlighted = path.has(`${source}\n${target}`) || path.has(`${target}\n${source}`)
      graph.addEdge(source, target, { size: highlighted ? 3 : 1.5, relations: [relation], highlighted })
    }
  }
  return graph
}

/** Same graph and seed, same picture. */
export function layoutGraph(graph: Graph, seed: number): void {
  const ids = graph.nodes().sort()
  ids.forEach((id, i) => {
    const angle = (2 * Math.PI * (i + (seed % 97) / 97)) / ids.length
    graph.mergeNodeAttributes(id, { x: 100 * Math.cos(angle), y: 100 * Math.sin(angle) })
  })
  if (graph.order < 3 || graph.size === 0) return
  forceAtlas2.assign(graph, {
    iterations: graph.order > 250 ? 250 : 600,
    settings: {
      gravity: 1, scalingRatio: 10, edgeWeightInfluence: 0.5,
      slowDown: 1 + Math.log(graph.order), barnesHutOptimize: graph.order > 250,
    },
  })
  separate(graph, ids)
}

/** Pushes nodes apart until none cover each other on a canvas of usual size. */
function separate(graph: Graph, ids: string[]): void {
  const at = ids.map((id) => graph.getNodeAttributes(id) as { x: number; y: number; size: number })
  const xs = at.map((node) => node.x)
  const ys = at.map((node) => node.y)
  const [left, top] = [Math.min(...xs), Math.min(...ys)]
  const [width, height] = [Math.max(...xs) - left, Math.max(...ys) - top]
  const scale = CANVAS / Math.max(width, height, 1e-9)
  // Long narrow pictures waste the window, so the short side grows a little.
  const [wide, high] = [Math.min(MAX_STRETCH, height / width || 1), Math.min(MAX_STRETCH, width / height || 1)].map((by) => Math.max(1, by) * scale)
  const points = at.map(({ x, y, size }) => ({ x: (x - left) * wide, y: (y - top) * high, size }))
  const gap = Math.min(34, (CANVAS * 0.5) / Math.sqrt(ids.length))
  for (let round = 0; round < 80; round++) {
    let moved = false
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const [a, b] = [points[i], points[j]]
        const wanted = a.size + b.size + gap
        // Nodes in the very same place leave along different directions.
        const dx = b.x - a.x || Math.cos(j) * 0.01
        const dy = b.y - a.y || Math.sin(j) * 0.01
        const distance = Math.hypot(dx, dy)
        if (distance >= wanted) continue
        const push = (wanted - distance) / distance / 2
        a.x -= dx * push
        a.y -= dy * push
        b.x += dx * push
        b.y += dy * push
        moved = true
      }
    }
    if (!moved) break
  }
  ids.forEach((id, i) => graph.mergeNodeAttributes(id, { x: points[i].x, y: points[i].y }))
}

/** A path reads from top to bottom, with room for the labels beside it. */
export function layoutPath(graph: Graph, ids: string[], directed: boolean): void {
  ids.forEach((id, i) => graph.mergeNodeAttributes(id, { x: 0, y: -i, labelSide: "right" }))
  if (!directed) graph.forEachEdge((edge) => graph.setEdgeAttribute(edge, "type", "line"))
}
