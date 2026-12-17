import type { ScannerAction } from "@/commands/scanner"
import type { ScannerLabels } from "./scanner-labels"

const REASON_PREFIXES: [string, keyof ScannerLabels][] = [
  ["unlesbar", "reason_unlesbar"], ["unleserlich", "reason_unlesbar"],
  ["vermutlich-duplikat", "reason_duplikat"], ["duplikat", "reason_duplikat"],
  ["fortsetzung", "reason_fortsetzung"], ["kein-datum", "reason_kein"], ["sphaere", "reason_sphaere"],
]

/** The sorter parks files as `<name>__<reason>.pdf`; known reasons get a plain label. */
export function reasonLabel(reason: string | null, t: ScannerLabels): string {
  if (!reason) return t.reason_other
  const hit = REASON_PREFIXES.find(([prefix]) => reason.startsWith(prefix))
  return hit ? t[hit[1]] : reason.replace(/-/g, " ")
}

const HEALTH_PREFIXES: [string, keyof ScannerLabels][] = [
  ["platz", "health_platz"], ["wiki-ueberfaellig", "health_wiki"], ["ausgelagert", "health_ausgelagert"],
]

export function healthLabel(code: string, t: ScannerLabels): string {
  const hit = HEALTH_PREFIXES.find(([prefix]) => code.startsWith(prefix))
  return hit ? t[hit[1]] : t.health_other
}

export function kindLabel(kind: string, t: ScannerLabels): string {
  return (t as Record<string, string>)[`kind_${kind}`] ?? t.kind_sonstige
}

/** Whole-number percentage for the progress bar. */
export function percent(progress: number): number {
  return Math.round(Math.min(1, Math.max(0, progress)) * 100)
}

/** `2027-01-15` → `15.01.2027` (de) or unchanged (en); anything else passes through. */
export function formatDate(date: string, language: "de" | "en", fallback: string): string {
  if (!date) return fallback
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  return match && language === "de" ? `${match[3]}.${match[2]}.${match[1]}` : date
}

export function runError(error: unknown, t: ScannerLabels): string {
  const text = String(error)
  if (text.includes("busy")) return t.busy
  if (text.includes("sorter-not-found")) return t.missingBinary
  return text
}

export const ACTIONS: { action: ScannerAction; label: keyof ScannerLabels }[] = [
  { action: "uebernehmen", label: "process" },
  { action: "nachholen", label: "catchUp" },
  { action: "prueffaelle", label: "reviewRun" },
  { action: "fristen-nur-auftraege", label: "deadlineRun" },
]
