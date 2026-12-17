import type { NodeHoverDrawingFunction, NodeLabelDrawingFunction } from "sigma/rendering"
import type { GraphThemePalette } from "@/components/graph/graph-view"

interface Box { left: number; top: number; right: number; bottom: number }
interface Labelled { x: number; y: number; size: number; label?: string | null; labelSide?: string; forceLabel?: boolean }
interface Font { labelSize: number; labelFont: string; labelWeight: string }

const EDGE = 4
/** Smaller dots stay without a label until somebody zooms in. */
const MIN_LABELLED_SIZE = 4
/** The largest dots are named even where the name has to cross another dot. */
const ALWAYS_NAMED = 12

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

export type LabelSide = "below" | "above" | "right"

/** Where a label goes; always inside the canvas. */
export function labelBox(node: Pick<Labelled, "x" | "y" | "size">, side: LabelSide, textWidth: number, fontSize: number, canvasWidth: number): Box {
  const height = fontSize + 2
  const wanted = side === "right" ? node.x + node.size + 6 : node.x - textWidth / 2
  const left = Math.max(EDGE, Math.min(wanted, canvasWidth - textWidth - EDGE))
  const top = side === "right" ? node.y - height / 2 : side === "above" ? node.y - node.size - 3 - height : node.y + node.size + 3
  return { left, top, right: left + textWidth, bottom: top + height }
}

const sides = (node: Labelled): LabelSide[] => (node.labelSide === "right" ? ["right"] : ["below", "above", "right"])

/**
 * Draws labels that never cover each other and, but for the largest nodes, no node. Sigma
 * hands them over in no useful order, so they are collected while a frame is
 * drawn and placed at its end, the most important first.
 */
export function createGraphDrawing(palette: GraphThemePalette): {
  startFrame: () => void; endFrame: () => void; label: NodeLabelDrawingFunction; hover: NodeHoverDrawingFunction
} {
  let waiting: { context: CanvasRenderingContext2D; data: Labelled; settings: Font }[] = []
  const measure = (context: CanvasRenderingContext2D, data: Labelled, settings: Font, side: LabelSide) => {
    context.font = `${settings.labelWeight} ${settings.labelSize}px ${settings.labelFont}`
    return labelBox(data, side, context.measureText(data.label ?? "").width, settings.labelSize, context.canvas.clientWidth)
  }
  return {
    startFrame: () => { waiting = [] },
    label: (context, data: Labelled, settings) => { if (data.label) waiting.push({ context, data: { ...data }, settings }) },
    endFrame: () => {
      const discs = waiting.map(({ data: { x, y, size } }) => ({ left: x - size, top: y - size, right: x + size, bottom: y + size }))
      const placed: Box[] = []
      waiting.sort((a, b) => Number(b.data.forceLabel ?? false) - Number(a.data.forceLabel ?? false) || b.data.size - a.data.size)
      for (const [rank, { context, data, settings }] of waiting.entries()) {
        if (data.size < MIN_LABELLED_SIZE && !data.forceLabel) continue
        const boxes = sides(data).map((side) => measure(context, data, settings, side))
        const free = boxes.filter((wanted) => !placed.some((other) => overlaps(wanted, other)))
        const box = free.find((wanted) => !discs.some((disc) => overlaps(wanted, disc)))
          ?? (rank < ALWAYS_NAMED ? free[0] : undefined) ?? (data.forceLabel ? boxes[0] : undefined)
        if (!box) continue
        placed.push(box)
        context.lineJoin = "round"
        context.lineWidth = 3
        context.strokeStyle = palette.hoverLabelBackground
        context.strokeText(data.label!, box.left, box.bottom - 3)
        context.fillStyle = palette.label
        context.fillText(data.label!, box.left, box.bottom - 3)
      }
      waiting = []
    },
    hover: (context, data: Labelled, settings) => {
      context.save()
      context.strokeStyle = palette.activeEdge
      context.lineWidth = 2
      context.beginPath()
      context.arc(data.x, data.y, data.size + 2.5, 0, Math.PI * 2)
      context.stroke()
      if (data.label) {
        const box = measure(context, data, settings, sides(data)[0])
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
