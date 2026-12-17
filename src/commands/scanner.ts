import { invoke } from "@tauri-apps/api/core"

export interface ScannerStatus {
  phase: string
  text: string
  progress: number
  pages: number
  documents: number
  filed: number
  wikiSources: string[]
  updated: number
  active: boolean
}

export interface ReviewItem { name: string; reason: string | null }

export interface FiledItem {
  scanned: string
  documentDate: string
  sender: string
  subject: string
  folder: string
  path: string
}

export interface Deadline {
  id: string
  date: string
  kind: string
  title: string
  action: string
  parties: string
  caseNumber: string
}

export interface ScannerOverview {
  available: boolean
  status: ScannerStatus | null
  intakeWaves: number
  review: ReviewItem[]
  reviewTotal: number
  recent: FiledItem[]
  deadlines: Deadline[]
  deadlinesOpen: number
  health: string[]
}

/** The only jobs the app may hand to the scan sorter. */
export type ScannerAction = "uebernehmen" | "nachholen" | "prueffaelle" | "fristen-nur-auftraege"

export const scannerOverview = () => invoke<ScannerOverview>("scanner_overview")
export const scannerRun = (action: ScannerAction) => invoke<void>("scanner_run", { action })
