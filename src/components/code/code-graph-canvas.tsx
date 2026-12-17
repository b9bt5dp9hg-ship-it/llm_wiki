import { useEffect, useMemo, useRef, useState } from "react"
import type Graph from "graphology"
import { SigmaContainer, useLoadGraph, useRegisterEvents, useSigma } from "@react-sigma/core"
import "@react-sigma/core/lib/style.css"
import { Maximize, ZoomIn, ZoomOut } from "lucide-react"
import { graphThemePalette, useResolvedDarkMode } from "@/components/graph/graph-view"
import { Button } from "@/components/ui/button"
import { communityColor } from "@/lib/code-graph-layout"
import { createGraphDrawing } from "./code-graph-drawing"
import { useCodeLabels } from "./code-labels"

interface CodeGraphCanvasProps {
  graph: Graph
  /** The camera stays where it is while this does not change. */
  viewKey: string
  selectedId: string | null
  onSelect: (id: string) => void
  onOpen: (id: string) => void
}

export function CodeGraphCanvas(props: CodeGraphCanvasProps) {
  const dark = useResolvedDarkMode()
  const palette = useMemo(() => graphThemePalette(dark, "classic"), [dark])
  const drawing = useMemo(() => createGraphDrawing(palette), [palette])
  const settings = useMemo(() => ({
    allowInvalidContainer: true,
    defaultEdgeType: props.graph.type === "directed" ? "arrow" : "line",
    defaultEdgeColor: palette.defaultEdge,
    defaultDrawNodeLabel: drawing.label,
    defaultDrawNodeHover: drawing.hover,
    labelFont: "'Geist Variable', sans-serif",
    labelSize: 12,
    labelWeight: "500",
    // Labels that would overlap are left out while drawing; zooming in shows more.
    // Every node is handed over; the drawing decides which labels fit.
    labelDensity: 1000,
    labelRenderedSizeThreshold: 0,
    minCameraRatio: 0.05,
    maxCameraRatio: 3,
    stagePadding: 60,
    zIndex: true,
  }), [palette, drawing, props.graph.type])
  return (
    // Sigma cannot change its edge programs later, so each kind of graph gets its own.
    <SigmaContainer key={props.graph.type} style={{ width: "100%", height: "100%", background: "transparent" }} settings={settings}>
      <Content {...props} dark={dark} drawing={drawing} />
      <ZoomButtons />
    </SigmaContainer>
  )
}

function Content({ graph, viewKey, selectedId, onSelect, onOpen, dark, drawing }: CodeGraphCanvasProps & { dark: boolean; drawing: ReturnType<typeof createGraphDrawing> }) {
  const sigma = useSigma()
  const load = useLoadGraph()
  const register = useRegisterEvents()
  const [hovered, setHovered] = useState<string | null>(null)
  const shownKey = useRef(viewKey)
  const actions = useRef({ onSelect, onOpen })
  useEffect(() => { actions.current = { onSelect, onOpen } })

  useEffect(() => {
    sigma.on("beforeRender", drawing.startFrame)
    sigma.on("afterRender", drawing.endFrame)
    sigma.refresh()
    return () => {
      sigma.off("beforeRender", drawing.startFrame)
      sigma.off("afterRender", drawing.endFrame)
    }
  }, [sigma, drawing])

  useEffect(() => {
    // The reducers below belong to the previous graph and run while this one loads.
    sigma.setSetting("nodeReducer", null)
    sigma.setSetting("edgeReducer", null)
    load(graph)
    setHovered(null)
    if (shownKey.current !== viewKey) sigma.getCamera().setState({ x: 0.5, y: 0.5, ratio: 1, angle: 0 })
    shownKey.current = viewKey
  }, [graph, viewKey, load, sigma])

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
    const selected = has(selectedId) ? selectedId : null
    // The whole view is already about a highlighted node, so nothing steps back for it.
    const center = has(hovered) ? hovered : selected !== null && !graph.getNodeAttribute(selected, "highlighted") ? selected : null
    const near = center === null ? null : new Set([center, ...graph.neighbors(center)])
    const plainEdge = dark ? "#56647c" : "#a9b4c4"
    const nearEdge = dark ? "#8b9bb4" : "#64748b"
    sigma.setSetting("nodeReducer", (node, data) => {
        const color = data.highlighted ? palette.activeEdge : communityColor(data.community ?? -1, dark)
        if (near && !near.has(node)) return { ...data, color: palette.mutedNodeMixTarget, label: null, zIndex: 0 }
        return { ...data, color, zIndex: node === center ? 2 : 1, highlighted: node === center || node === selected, forceLabel: node === center || data.highlighted }
    })
    sigma.setSetting("edgeReducer", (edge, data) => {
        if (data.highlighted) return { ...data, color: palette.activeEdge, zIndex: 2 }
        if (center === null) return { ...data, color: graph.type === "directed" ? plainEdge : palette.defaultEdge }
        return graph.hasExtremity(edge, center)
          ? { ...data, color: nearEdge, zIndex: 1 }
          : { ...data, color: palette.dimmedEdge, zIndex: 0 }
    })
  }, [graph, hovered, selectedId, dark, sigma])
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
