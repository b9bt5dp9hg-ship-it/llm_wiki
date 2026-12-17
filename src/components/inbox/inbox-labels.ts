export type InboxLanguage = "en" | "de"
export const languageKey = "source-inbox:language"

export function inboxLanguage(): InboxLanguage {
  try {
    const saved = localStorage.getItem(languageKey)
    if (saved === "de" || saved === "en") return saved
  } catch { /* Local preferences are optional. */ }
  return typeof navigator !== "undefined" && /^de\b/i.test(navigator.language) ? "de" : "en"
}

export const messages = {
  de: {
    title: "Posteingang", subtitle: "PDFs und ihre Quellen im aktuellen Projekt",
    focused: "Ausgewähltes PDF", back: "Zurück zu meinen Filtern", unavailable: "Das ausgewählte PDF ist nicht mehr verfügbar.",
    today: "Heute", week: "Letzte 7 Tage", month: "Letzte 30 Tage", review: "Prüfen", all: "Alle",
    search: "Titel, Dateiname oder Ordner", folder: "Alle Ordner", clear: "Filter zurücksetzen",
    refresh: "Aktualisieren", waiting: "Lade Dokumente …", more: "Weitere anzeigen",
    error: "Der Posteingang konnte nicht vollständig gelesen werden. Bitte erneut laden.",
    empty: "Keine passenden Dokumente", noFiles: "Noch keine PDFs in diesem Projekt",
    files: "Dokumente", paused: "Analyse pausiert", noModel: "Analyse wartet auf Modell",
    open: "Wiki-Seite", pdf: "PDF öffnen", choose: "Seiten vergleichen", related: "Vorgang suchen",
    relatedQuery: "Im Projekt suchen", relatedEmpty: "Keine weiteren Seiten gefunden.",
    relatedError: "Die Suche ist derzeit nicht verfügbar.", close: "Schließen",
    status: {
      unverified: "Wiki-Status nicht verfügbar", ready: "Verknüpft", ambiguous: "Mehrere Seiten", missing: "Seite fehlt",
      absent: "PDF fehlt", pending: "Vorgemerkt", processing: "In Analyse",
      failed: "Analyse fehlgeschlagen", paused: "Pausiert", cancelled: "Abgebrochen",
    },
  },
  en: {
    title: "Inbox", subtitle: "PDFs and their source pages in this project",
    focused: "Selected PDF", back: "Back to my filters", unavailable: "The selected PDF is no longer available.",
    today: "Today", week: "Last 7 days", month: "Last 30 days", review: "Needs review", all: "All",
    search: "Title, filename or folder", folder: "All folders", clear: "Reset filters",
    refresh: "Refresh", waiting: "Loading documents…", more: "Show more",
    error: "The inbox could not be read completely. Please refresh.",
    empty: "No matching documents", noFiles: "No PDFs in this project yet",
    files: "Documents", paused: "Analysis paused", noModel: "Waiting for a model",
    open: "Wiki page", pdf: "Open PDF", choose: "Compare pages", related: "Find related",
    relatedQuery: "Search this project", relatedEmpty: "No other pages found.",
    relatedError: "Search is currently unavailable.", close: "Close",
    status: {
      unverified: "Wiki status unavailable", ready: "Linked", ambiguous: "Multiple pages", missing: "Missing page",
      absent: "Missing PDF", pending: "Queued", processing: "Processing",
      failed: "Analysis failed", paused: "Paused", cancelled: "Cancelled",
    },
  },
}
