import { expect, it } from "vitest"
import { codeLabels } from "./code-labels"

it("has the same keys in German and English", () =>
  expect(Object.keys(codeLabels.de).sort()).toEqual(Object.keys(codeLabels.en).sort()))
it("has no empty text", () =>
  expect([...Object.values(codeLabels.de), ...Object.values(codeLabels.en)].every((v) => v.trim().length > 0)).toBe(true))
