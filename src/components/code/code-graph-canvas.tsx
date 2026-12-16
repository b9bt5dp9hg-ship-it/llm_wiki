import { useEffect, useMemo, useRef, useState } from "react"
import type Graph from "graphology"
import { SigmaContainer, useLoadGraph, useRegisterEvents, useSetSettings, useSigma } from "@react-sigma/core"
import "@react-sigma/core/lib/style.css"
import { Maximize, ZoomIn, ZoomOut } from "lucide-react"
import { createGraphNodeHoverRenderer, graphThemePalette, useResolvedDarkMode } from "@/components/graph/graph-view"
import { Button } from "@/components/ui/button"
import { communityColor } from "@/lib/code-graph-layout"
import { useCodeLabels } from "./code-labels"

interface CodeGraphCanvasProps {
  graph: Graph
  selectedId: string | null
  onSelect: (id: string) => void
  onOpen: (id: string) => void
}

export function CodeGraphCanvas(props: CodeGraphCanvasProps) {
  const dark = useResolvedDarkMode()
  const palette = useMemo(() => graphThemePalette(dark, "classic"), [dark])
  const settings = useMemo(() => ({
    allowInvalidContainer: true,
    defaultEdgeType: props.graph.type === "directed" ? "arrow" : "line",
    defaultEdgeColor: palette.defaultEdge,
    defaultDrawNodeHover: createGraphNodeHoverRenderer(palette),
    labelColor: { color: palette.label },
    labelFont: "'Geist Variable', sans-serif",
    labelSize: 12,
    labelWeight: "500",
    // One label per cell keeps large areas readable; zooming in shows more.
    labelDensity: props.graph.order > 120 ? 0.5 : 1,
    labelGridCellSize: 110,
    labelRenderedSizeThreshold: props.graph.order > 120 ? 6 : 4,
    minCameraRatio: 0.05,
    maxCameraRatio: 3,
    stagePadding: 60,
    zIndex: true,
  }), [palette, props.graph])
  return (
    // Sigma cannot change its edge programs later, so each kind of graph gets its own.
    <SigmaContainer key={props.graph.type} style={{ width: "100%", height: "100%", background: "transparent" }} settings={settings}>
      <Content {...props} dark={dark} />
      <ZoomButtons />
    </SigmaContainer>
  )
}

function Content({ graph, selectedId, onSelect, onOpen, dark }: CodeGraphCanvasProps & { dark: boolean }) {
  const sigma = useSigma()
  const load = useLoadGraph()
  const register = useRegisterEvents()
  const setSettings = useSetSettings()
  const [hovered, setHovered] = useState<string | null>(null)
  const actions = useRef({ onSelect, onOpen })
  useEffect(() => { actions.current = { onSelect, onOpen } })

  useEffect(() => {
    load(graph)
    setHovered(null)
    sigma.getCamera().setState({ x: 0.5, y: 0.5, ratio: 1, angle: 0 })
  }, [graph, load, sigma])

  useEffect(() => register({
    clickNode: ({ node }) => actions.current.onSelect(node),
    doubleClickNode: ({ node, preventSigmaDefault }) => {
      preventSigmaDefault()
      actions.current.onOpen(node)
    },
    enterNode: ({ node }) => {
      setHovered(node)
      sigma.getContainer().style.cursor = "pointer"
    },
    leaveNode: () => {
      setHovered(null)
      sigma.getContainer().style.cursor = ""
    },
  }), [register, sigma])

  useEffect(() => {
    const palette = graphThemePalette(dark, "classic")
    const has = (id: string | null): id is string => id !== null && graph.hasNode(id)
    const center = has(hovered) ? hovered : has(selectedId) ? selectedId : null
    const near = center === null ? null : new Set([center, ...graph.neighbors(center)])
    setSettings({
      nodeReducer: (node, data) => {
        const color = data.highlighted ? palette.activeEdge : communityColor(data.community ?? -1, dark)
        if (near && !near.has(node)) return { ...data, color: palette.mutedNodeMixTarget, label: null, zIndex: 0 }
        return { ...data, color, zIndex: node === center ? 2 : 1, highlighted: node === center, forceLabel: node === center || data.highlighted }
      },
      edgeReducer: (edge, data) => {
        if (data.highlighted) return { ...data, color: palette.activeEdge, zIndex: 2 }
        if (center === null) return { ...data, color: palette.defaultEdge }
        return graph.hasExtremity(edge, center)
          ? { ...data, color: palette.activeEdge, zIndex: 1 }
          : { ...data, color: palette.dimmedEdge, zIndex: 0 }
      },
    })
  }, [graph, hovered, selectedId, dark, setSettings])
  return null
}

function ZoomButtons() {
  const sigma = useSigma()
  const { language } = useCodeLabels()
  const text = language === "de"
    ? { in: "Vergrößern", out: "Verkleinern", all: "Alles zeigen" }
    : { in: "Zoom in", out: "Zoom out", all: "Show all" }
  return (
    <div className="absolute right-3 bottom-3 flex flex-col gap-1">
      <Button size="icon-sm" variant="outline" aria-label={text.in} title={text.in} onClick={() => void sigma.getCamera().animatedZoom()}><ZoomIn /></Button>
      <Button size="icon-sm" variant="outline" aria-label={text.out} title={text.out} onClick={() => void sigma.getCamera().animatedUnzoom()}><ZoomOut /></Button>
      <Button size="icon-sm" variant="outline" aria-label={text.all} title={text.all} onClick={() => void sigma.getCamera().animatedReset()}><Maximize /></Button>
    </div>
  )
}
