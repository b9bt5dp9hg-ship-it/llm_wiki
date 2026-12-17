import { expect, it, vi } from "vitest"
vi.mock("@/components/graph/graph-view", () => ({}))
import { createGraphDrawing, labelBox } from "./code-graph-drawing"

it("keeps labels inside the canvas", () => {
  const at = (x: number) => ({ x, y: 50, size: 5 })
  expect(labelBox(at(100), "below", 40, 12, 400)).toEqual({ left: 80, top: 58, right: 120, bottom: 72 })
  expect(labelBox(at(100), "above", 40, 12, 400)).toEqual({ left: 80, top: 28, right: 120, bottom: 42 })
  expect(labelBox(at(395), "below", 40, 12, 400).right).toBe(396)
  expect(labelBox(at(2), "below", 40, 12, 400).left).toBe(4)
  expect(labelBox(at(100), "right", 40, 12, 400).left).toBe(111)
})

it("places important labels first and leaves out what would cover something", () => {
  const fillText = vi.fn()
  const context = { canvas: { clientWidth: 400 }, measureText: () => ({ width: 40 }), strokeText: vi.fn(), fillText } as never
  const drawing = createGraphDrawing({} as never)
  const settings = { labelSize: 12, labelFont: "x", labelWeight: "500" } as never
  const at = (x: number, label: string, size = 5, forceLabel = false) =>
    drawing.label(context, { x, y: 50, size, label, forceLabel } as never, settings)
  const frame = (draw: () => void) => {
    fillText.mockClear()
    drawing.startFrame()
    draw()
    drawing.endFrame()
    return fillText.mock.calls.map(([text]) => text)
  }
  expect(frame(() => { at(100, "small"); at(130, "big", 9); at(200, "far") })).toEqual(["big", "small", "far"])
  expect(frame(() => { at(100, "a"); at(112, "b"); at(124, "c"); at(106, "forced", 5, true) })).toEqual(["forced", "a", "b"])
  expect(frame(() => at(112, "b"))).toEqual(["b"])
  // Dots too small for a name are not covered by one, except by the largest dots.
  const hemmedIn = (size: number) => {
    at(100, "a", size)
    for (let i = 0; i < 12; i++) at(300, "", 8)
    for (const [dx, dy] of [[0, 15], [0, -15], [20, 0]]) drawing.label(context, { x: 100 + dx, y: 50 + dy, size: 2, label: "tiny" } as never, settings)
  }
  expect(frame(() => hemmedIn(9))).toEqual(["a"])
})
