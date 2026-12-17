import { expect, it } from "vitest"
import { scannerLabels } from "./scanner-labels"
import { formatDate, healthLabel, kindLabel, percent, reasonLabel, runError } from "./scanner-view-model"

const de = scannerLabels.de
const en = scannerLabels.en

it("has the same keys in both languages", () =>
  expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort()))

it("names known review reasons and keeps unknown ones readable", () => {
  expect(reasonLabel("vermutlich-duplikat-von-seite-5", de)).toBe("Mögliches Duplikat")
  expect(reasonLabel("fortsetzung-fehlt", en)).toBe("Next page missing")
  expect(reasonLabel("sonderfall-xyz", de)).toBe("sonderfall xyz")
  expect(reasonLabel(null, de)).toBe("Prüfen")
})

it("maps health codes and falls back for new ones", () => {
  expect(healthLabel("platz-knapp", de)).toBe("Speicherplatz wird knapp")
  expect(healthLabel("ausgelagert:index-geschaeftlich", en)).toBe("Work moved off this disk")
  expect(healthLabel("neu-erfunden", en)).toBe("Notice from the sorter")
})

it("labels deadline kinds with a fallback", () => {
  expect(kindLabel("klage", de)).toBe("Klage")
  expect(kindLabel("unbekannt", en)).toBe("Other")
})

it("clamps the progress percentage", () => {
  expect(percent(0.944)).toBe(94)
  expect(percent(7)).toBe(100)
  expect(percent(-1)).toBe(0)
})

it("formats ISO dates for German only", () => {
  expect(formatDate("2027-01-15", "de", "–")).toBe("15.01.2027")
  expect(formatDate("2027-01-15", "en", "–")).toBe("2027-01-15")
  expect(formatDate("", "de", "ohne Datum")).toBe("ohne Datum")
  expect(formatDate("~2026-08", "de", "–")).toBe("~2026-08")
})

it("turns known run errors into plain text", () => {
  expect(runError("busy", de)).toBe("Es läuft bereits ein Auftrag.")
  expect(runError("Error: sorter-not-found", en)).toBe("The sorter program was not found.")
  expect(runError("kaputt", en)).toBe("kaputt")
})
