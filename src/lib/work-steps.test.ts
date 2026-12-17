import { describe, expect, it } from "vitest"
import { mergeSteps, renameStep } from "./work-steps"

describe("reusing work steps", () => {
  it("only imports text and keeps existing progress when a template overlaps", () => {
    const current = [{ text: "Beträge prüfen", done: true }]
    const other = [{ text: "BETRA\u0308GE   prüfen", done: false }, { text: "Plan", done: true }]
    const merged = mergeSteps(current, other.map(step => step.text))
    expect(merged).toEqual([...current, { text: "Plan", done: false }])
    expect(other[1].done).toBe(true)
    expect(current).toHaveLength(1)
    expect(mergeSteps(merged!, ["plan"])).toBe(merged)
  })

  it("resets a copied checklist and never shares mutable state", () => {
    const archived = [{ text: "Ergebnis festhalten", done: true }]
    const copy = mergeSteps([], archived.map(step => step.text))!
    expect(copy[0].done).toBe(false)
    expect(copy[0]).not.toBe(archived[0])
    expect(mergeSteps([], [" Text ", "text", "Text"])!).toEqual([{ text: "Text", done: false }])
  })

  it("renames a single step without conflating it with a different task", () => {
    const steps = [{ text: "Gerät", done: true }, { text: "PR", done: false }]
    expect(renameStep(steps, 0, " Prüfen ")).toEqual([{ text: "Prüfen", done: true }, steps[1]])
    expect(renameStep(steps, 0, "pr")).toBeNull()
    expect(renameStep(steps, 0, "\u202Ehide")).toBeNull()
    expect(renameStep(steps, 2, "Invented")).toBeNull()
  })

  it("never applies a partial or empty line import on bad input or at the limit", () => {
    const text = Array.from({ length: 39 }, (_, i) => String(i))
    const steps = mergeSteps([], text)!
    expect(mergeSteps(steps, ["Unique", "Other"])).toBeNull()
    expect(mergeSteps(steps, ["8", "Other"])).toHaveLength(40)
    expect(mergeSteps([], ["Keep", ""])).toBeNull()
    expect(mergeSteps([], ["x\u2028[ ] Next"])).toBeNull()
    expect(mergeSteps([], ["x".repeat(161)])).toBeNull()
    expect(steps).toHaveLength(39)
  })
})
