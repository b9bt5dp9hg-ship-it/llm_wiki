import { inboxLanguage, type InboxLanguage } from "@/components/inbox/inbox-labels"

const de = {
  title: "Scanner", subtitle: "Dokumente vom iPhone, sortiert und im Wiki",
  unavailable: "Der Scan-Sortierer ist auf diesem Mac nicht eingerichtet.",
  unavailableHint: "Es gibt weder Eingangs- noch Ausgangsordner. Nach der Einrichtung erscheinen hier Status, Prüfablage und Fristen.",
  retry: "Erneut versuchen", loading: "Lade …",
  working: "Arbeitet", idle: "Bereit", lastRun: "Letzter Lauf",
  pages: "Seiten", documents: "Dokumente", filed: "Abgelegt", waves: "Wartende Scans",
  wikiHandedOver: "An das Wiki übergeben",
  actions: "Aktionen", process: "Eingang jetzt verarbeiten", catchUp: "Ablage nachbeurteilen", reviewRun: "Prüfablage neu aufteilen", deadlineRun: "Fristen aus Scans erkennen",
  started: "Gestartet. Der Fortschritt erscheint oben.", busy: "Es läuft bereits ein Auftrag.", missingBinary: "Das Sortierprogramm wurde nicht gefunden.",
  review: "Zur Prüfung", reviewEmpty: "Nichts zu prüfen.", reviewMore: "weitere nicht gezeigt",
  recent: "Zuletzt abgelegt", recentEmpty: "Noch nichts abgelegt.",
  deadlines: "Offene Fristen", deadlinesEmpty: "Keine offenen Fristen.", deadlinesMore: "weitere nicht gezeigt", noDate: "ohne Datum",
  health: "Hinweise",
  reason_unlesbar: "Unleserlich", reason_duplikat: "Mögliches Duplikat", reason_fortsetzung: "Folgeseite fehlt", reason_kein: "Kein Datum erkennbar", reason_sphaere: "Zuordnung unklar", reason_other: "Prüfen",
  health_platz: "Speicherplatz wird knapp", health_wiki: "Wiki-Übergabe überfällig", health_ausgelagert: "Arbeit ausgelagert", health_other: "Hinweis des Sortierers",
  kind_klage: "Klage", kind_beobachten: "Beobachten", kind_vorlage: "Vorlage", kind_stellungnahme: "Stellungnahme", kind_zahlung: "Zahlung", kind_antwort: "Antwort", kind_beschwerde: "Beschwerde", kind_widerspruch: "Widerspruch", kind_termin: "Termin", kind_kuendigung: "Kündigung", kind_sonstige: "Sonstiges",
}

export type ScannerLabels = Record<keyof typeof de, string>

const en: ScannerLabels = {
  title: "Scanner", subtitle: "Documents from the iPhone, sorted and in the wiki",
  unavailable: "The scan sorter is not set up on this Mac.",
  unavailableHint: "There is neither an intake nor an output folder. Once it is set up, status, review folder and deadlines show here.",
  retry: "Try again", loading: "Loading …",
  working: "Working", idle: "Ready", lastRun: "Last run",
  pages: "Pages", documents: "Documents", filed: "Filed", waves: "Scans waiting",
  wikiHandedOver: "Handed over to the wiki",
  actions: "Actions", process: "Process the intake now", catchUp: "Re-judge filed documents", reviewRun: "Re-split the review folder", deadlineRun: "Detect deadlines from scans",
  started: "Started. Progress shows at the top.", busy: "A job is already running.", missingBinary: "The sorter program was not found.",
  review: "To review", reviewEmpty: "Nothing to review.", reviewMore: "more not shown",
  recent: "Filed recently", recentEmpty: "Nothing filed yet.",
  deadlines: "Open deadlines", deadlinesEmpty: "No open deadlines.", deadlinesMore: "more not shown", noDate: "no date",
  health: "Notices",
  reason_unlesbar: "Unreadable", reason_duplikat: "Possible duplicate", reason_fortsetzung: "Next page missing", reason_kein: "No date found", reason_sphaere: "Assignment unclear", reason_other: "Review",
  health_platz: "Disk space is running low", health_wiki: "Wiki hand-over overdue", health_ausgelagert: "Work moved off this disk", health_other: "Notice from the sorter",
  kind_klage: "Lawsuit", kind_beobachten: "Watch", kind_vorlage: "Submission", kind_stellungnahme: "Statement", kind_zahlung: "Payment", kind_antwort: "Reply", kind_beschwerde: "Complaint", kind_widerspruch: "Objection", kind_termin: "Appointment", kind_kuendigung: "Termination", kind_sonstige: "Other",
}

export const scannerLabels: Record<InboxLanguage, ScannerLabels> = { de, en }

export function useScannerLabels(): { t: ScannerLabels; language: InboxLanguage } {
  const language = inboxLanguage()
  return { t: scannerLabels[language], language }
}
