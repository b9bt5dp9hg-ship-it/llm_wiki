import { expect, it, vi } from "vitest"
vi.mock("@/components/graph/graph-view", () => ({}))
import { createGraphDrawing, labelBox } from "./code-graph-drawing"

it("keeps labels inside the canvas", () => {
  expect(labelBox({ x: 100, y: 50, size: 5 }, 40, 12, 400)).toEqual({ left: 80, top: 58, right: 120, bottom: 72 })
  expect(labelBox({ x: 395, y: 50, size: 5 }, 40, 12, 400).right).toBe(396)
  expect(labelBox({ x: 2, y: 50, size: 5 }, 40, 12, 400).left).toBe(4)
  expect(labelBox({ x: 100, y: 50, size: 5, labelSide: "right" }, 40, 12, 400).left).toBe(111)
})

it("skips labels that would cover another one until the next frame", () => {
  const fillText = vi.fn()
  const context = { canvas: { clientWidth: 400 }, measureText: () => ({ width: 40 }), strokeText: vi.fn(), fillText } as never
  const drawing = createGraphDrawing({} as never)
  const settings = { labelSize: 12, labelFont: "x", labelWeight: "500" } as never
  const at = (x: number, label: string, forceLabel = false) => drawing.label(context, { x, y: 50, size: 5, label, forceLabel } as never, settings)
  at(100, "a"); at(110, "b"); at(200, "c"); at(105, "d", true)
  drawing.reset()
  at(110, "b")
  expect(fillText.mock.calls.map(([text]) => text)).toEqual(["a", "c", "d", "b"])
})
