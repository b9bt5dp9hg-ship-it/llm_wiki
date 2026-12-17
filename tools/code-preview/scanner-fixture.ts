// Invented data for looking at the Scanner area in a browser; nothing here comes from real scans.
import type { ScannerOverview } from "@/commands/scanner"

const base: ScannerOverview = {
  available: true,
  status: null,
  intakeWaves: 0,
  review: [
    { name: "2026-03-02_Beispiel-Bank_Kontoauszug-Maerz__unlesbar.pdf", reason: "unlesbar" },
    { name: "2026-04-11_Muster-Versicherung_Schreiben__vermutlich-duplikat-von-seite-4.pdf", reason: "vermutlich-duplikat-von-seite-4" },
    { name: "2026-05-20_Stadtwerke-Beispielstadt_Jahresrechnung__fortsetzung-fehlt.pdf", reason: "fortsetzung-fehlt" },
    { name: "2026-06-01_Unbekannt_Scan__kein-datum-erkennbar.pdf", reason: "kein-datum-erkennbar" },
    { name: "Scan-ohne-Namen__sonderfall-xyz.pdf", reason: "sonderfall-xyz" },
  ],
  reviewTotal: 23,
  recent: [
    { scanned: "2026-12-16", documentDate: "2026-12-10", sender: "Muster-Versicherung", subject: "Beitragsrechnung-2027", folder: "privat/03_Finanzen", path: "/x/1.pdf" },
    { scanned: "2026-12-16", documentDate: "2026-12-09", sender: "Beispiel-Bank", subject: "Kontoauszug-November", folder: "privat/03_Finanzen", path: "/x/2.pdf" },
    { scanned: "2026-12-15", documentDate: "2026-12-01", sender: "Stadtwerke-Beispielstadt", subject: "Abschlagsplan-2027", folder: "geschaeftlich/11_Admin", path: "/x/3.pdf" },
  ],
  deadlines: [
    { id: "1", date: "2027-01-15", kind: "beobachten", title: "Antwort der Hausverwaltung abwarten", action: "", parties: "Beispiel-Verwaltung", caseNumber: "" },
    { id: "2", date: "2027-02-01", kind: "stellungnahme", title: "Stellungnahme zum Schreiben vom 3.12.", action: "", parties: "Muster-Gericht", caseNumber: "1 X 123/45" },
    { id: "3", date: "2027-02-20", kind: "zahlung", title: "Rechnung begleichen", action: "", parties: "Muster-Versicherung", caseNumber: "" },
    { id: "4", date: "", kind: "sonstige", title: "", action: "Beleg nachreichen", parties: "", caseNumber: "" },
  ],
  deadlinesOpen: 61,
  health: ["platz-knapp", "wiki-ueberfaellig", "neu-erfunden"],
}

export function scannerFixture(state: string): ScannerOverview {
  const now = Date.now() / 1000
  switch (state) {
    case "active":
      return { ...base, intakeWaves: 2, status: {
        phase: "ocr", text: "OCR: 4 von 9 Seiten gelesen", progress: 0.38, pages: 9, documents: 0, filed: 0,
        wikiSources: [], updated: now, active: true,
      } }
    case "empty":
      return { ...base, review: [], reviewTotal: 0, recent: [], deadlines: [], deadlinesOpen: 0, health: [] }
    case "missing":
      return { ...base, available: false, review: [], recent: [], deadlines: [], health: [], reviewTotal: 0, deadlinesOpen: 0 }
    default:
      return { ...base, status: {
        phase: "wiki-uebergeben", text: "Lokal abgelegt — LLM Wiki verarbeitet die Dokumente", progress: 0.94,
        pages: 9, documents: 8, filed: 8, wikiSources: [], updated: now - 3600, active: false,
      } }
  }
}
