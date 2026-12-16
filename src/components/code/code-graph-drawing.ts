import type { NodeHoverDrawingFunction, NodeLabelDrawingFunction } from "sigma/rendering"
import type { GraphThemePalette } from "@/components/graph/graph-view"

interface Box { left: number; top: number; right: number; bottom: number }
interface Labelled { x: number; y: number; size: number; label?: string | null; labelSide?: string; forceLabel?: boolean }
interface Font { labelSize: number; labelFont: string; labelWeight: string }

const EDGE = 4

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Below the node, or beside it where nodes are stacked; always inside the canvas. */
export function labelBox(node: Pick<Labelled, "x" | "y" | "size" | "labelSide">, textWidth: number, fontSize: number, canvasWidth: number): Box {
  const beside = node.labelSide === "right"
  const wanted = beside ? node.x + node.size + 6 : node.x - textWidth / 2
  const left = Math.max(EDGE, Math.min(wanted, canvasWidth - textWidth - EDGE))
  const top = beside ? node.y - fontSize / 2 - 1 : node.y + node.size + 3
  return { left, top, right: left + textWidth, bottom: top + fontSize + 2 }
}

/** Draws labels that never cover each other; call `reset` before every frame. */
export function createGraphDrawing(palette: GraphThemePalette): {
  reset: () => void; label: NodeLabelDrawingFunction; hover: NodeHoverDrawingFunction
} {
  let drawn: Box[] = []
  const measure = (context: CanvasRenderingContext2D, data: Labelled, settings: Font) => {
    context.font = `${settings.labelWeight} ${settings.labelSize}px ${settings.labelFont}`
    return labelBox(data, context.measureText(data.label ?? "").width, settings.labelSize, context.canvas.clientWidth)
  }
  return {
    reset: () => { drawn = [] },
    label: (context, data: Labelled, settings) => {
      if (!data.label) return
      const box = measure(context, data, settings)
      if (!data.forceLabel && drawn.some((other) => overlaps(box, other))) return
      drawn.push(box)
      context.lineJoin = "round"
      context.lineWidth = 3
      context.strokeStyle = palette.hoverLabelBackground
      context.strokeText(data.label, box.left, box.bottom - 3)
      context.fillStyle = palette.label
      context.fillText(data.label, box.left, box.bottom - 3)
    },
    hover: (context, data: Labelled, settings) => {
      context.save()
      context.strokeStyle = palette.activeEdge
      context.lineWidth = 2
      context.beginPath()
      context.arc(data.x, data.y, data.size + 2.5, 0, Math.PI * 2)
      context.stroke()
      if (data.label) {
        const box = measure(context, data, settings)
        context.shadowColor = palette.hoverLabelShadow
        context.shadowBlur = 8
        context.fillStyle = palette.hoverLabelBackground
        context.beginPath()
        context.roundRect(box.left - 5, box.top - 1, box.right - box.left + 10, box.bottom - box.top + 3, 4)
        context.fill()
        context.shadowBlur = 0
        context.fillStyle = palette.hoverLabelText
        context.fillText(data.label, box.left, box.bottom - 3)
      }
      context.restore()
    },
  }
}
