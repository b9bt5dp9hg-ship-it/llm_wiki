import { inboxLanguage, type InboxLanguage } from "@/components/inbox/inbox-labels"

const de = {
  title: "Code", subtitle: "Code-Graphen deiner Repositorys",
  repos: "Repositorys", addRepo: "Repository hinzufügen", removeRepo: "Aus der Liste entfernen",
  noRepos: "Noch kein Repository",
  noReposHint: "Wähle den Ordner eines Code-Projekts. Die App zeigt dann, wie seine Teile zusammenhängen und was voneinander abhängt. Der Ordner bleibt unverändert.",
  search: "Name oder Datei suchen", searchEmpty: "Nichts gefunden", clearSearch: "Suche leeren",
  areas: "Bereiche", filterAreas: "Bereiche filtern", noAreas: "Kein Bereich mit diesem Namen", overview: "Übersicht",
  back: "Zurück", loading: "Lade …", retry: "Erneut versuchen", close: "Schließen",
  fresh: "Aktuell", stale: "Veraltet", missing: "Ordner fehlt", noGraph: "Noch kein Graph", unknown: "Stand unbekannt", damaged: "Graph nicht lesbar",
  staleHint: "Seit dem letzten Bau gibt es neue Commits.",
  damagedHint: "Die neueste Graph-Datei ist nicht lesbar. Gezeigt wird, soweit vorhanden, der letzte lesbare Stand.",
  build: "Graph erstellen", update: "Graph aktualisieren", queued: "Wartet auf den Start", running: "Graph wird gebaut", failed: "Bau fehlgeschlagen",
  busy: "Der Graph wird schon gebaut.", details: "Einzelheiten",
  graphifyMissing: "graphify ist nicht installiert: uv tool install graphifyy",
  noGraphHint: "Für dieses Repository gibt es noch keinen Graphen. Der Bau liest den Ordner und kann einige Minuten dauern.",
  missingHint: "Der Ordner wurde verschoben oder gelöscht.", notFound: "Dieser Eintrag ist im aktuellen Graphen nicht mehr enthalten.",
  neighborhood: "Umgebung zeigen", dependents: "Wer hängt davon ab", pathStart: "Als Start für Pfad", pathTo: "Pfad hierher",
  pathHint: "Wähle jetzt das Ziel des Pfads. Start:", cancel: "Abbrechen",
  noPath: "Keine Verbindung gefunden.", noPathDirected: "In dieser Richtung gibt es keine Verbindung.", ignoreDirection: "Ohne Richtung suchen",
  noDependents: "Im Graphen hängt nichts davon ab.", noEdges: "Keine Verbindungen dieser Art.",
  directed: "Richtung beachten", depth: "Tiefe",
  openFile: "Datei öffnen", copyLocation: "Pfad:Zeile kopieren", copied: "Kopiert",
  openArea: "Bereich öffnen", topNodes: "Wichtigste Einträge", linkedAreas: "Verbunden mit",
  area: "Bereich", nodes: "Knoten", edges: "Verbindungen", commit: "Stand (Commit)", built: "Gebaut", skipped: "Übersprungene Kanten",
  summaryHint: "Klick wählt aus, Doppelklick öffnet. Je größer ein Punkt, desto mehr gehört dazu.",
  wikiMentions: "Im Wiki erwähnt", noMentions: "Keine Wiki-Seite nennt diesen Namen.",
  truncated: "Gekürzt: Es werden die wichtigsten Einträge gezeigt.", noRelations: "Keine bekannten Beziehungen.",
  routedToCode: "Code-Repository erkannt: im Code-Bereich hinzugefügt. Der Inhalt wurde nicht ins Wiki übernommen.", importAnyway: "Trotzdem ins Wiki importieren", showCode: "Code-Bereich öffnen",
  codeHits: "Im Code",
  all: "Alle", rel_calls: "Aufrufe", rel_imports: "Importe", rel_references: "Verweise", rel_contains: "Enthält",
  kind_code: "Code", kind_document: "Dokument", kind_concept: "Konzept", kind_rationale: "Begründung",
}

export type CodeLabels = Record<keyof typeof de, string>

const en: CodeLabels = {
  title: "Code", subtitle: "Code graphs of your repositories",
  repos: "Repositories", addRepo: "Add repository", removeRepo: "Remove from list",
  noRepos: "No repository yet",
  noReposHint: "Choose the folder of a code project. The app then shows how its parts connect and what depends on what. The folder stays unchanged.",
  search: "Find a name or file", searchEmpty: "Nothing found", clearSearch: "Clear search",
  areas: "Areas", filterAreas: "Filter areas", noAreas: "No area with this name", overview: "Overview",
  back: "Back", loading: "Loading …", retry: "Try again", close: "Close",
  fresh: "Up to date", stale: "Outdated", missing: "Folder missing", noGraph: "No graph yet", unknown: "State unknown", damaged: "Graph unreadable",
  staleHint: "There are new commits since the last build.",
  damagedHint: "The newest graph file cannot be read. The last readable state is shown if there is one.",
  build: "Create graph", update: "Update graph", queued: "Waiting to start", running: "Building graph", failed: "Build failed",
  busy: "The graph is already being built.", details: "Details",
  graphifyMissing: "graphify is not installed: uv tool install graphifyy",
  noGraphHint: "This repository has no graph yet. Building reads the folder and can take a few minutes.",
  missingHint: "The folder was moved or deleted.", notFound: "This entry is no longer part of the current graph.",
  neighborhood: "Show surroundings", dependents: "What depends on it", pathStart: "Start a path here", pathTo: "Path to here",
  pathHint: "Now choose where the path ends. Start:", cancel: "Cancel",
  noPath: "No connection found.", noPathDirected: "There is no connection in this direction.", ignoreDirection: "Ignore direction",
  noDependents: "Nothing in the graph depends on it.", noEdges: "No connections of this kind.",
  directed: "Follow direction", depth: "Depth",
  openFile: "Open file", copyLocation: "Copy path:line", copied: "Copied",
  openArea: "Open area", topNodes: "Most important entries", linkedAreas: "Connected to",
  area: "Area", nodes: "Nodes", edges: "Connections", commit: "State (commit)", built: "Built", skipped: "Skipped edges",
  summaryHint: "Click selects, double-click opens. The larger a dot, the more belongs to it.",
  wikiMentions: "Mentioned in the wiki", noMentions: "No wiki page mentions this name.",
  truncated: "Shortened: the most important entries are shown.", noRelations: "No known relations.",
  routedToCode: "Code repository detected: added to the Code area. Its content was not added to the wiki.", importAnyway: "Import into the wiki anyway", showCode: "Open Code area",
  codeHits: "In code",
  all: "All", rel_calls: "Calls", rel_imports: "Imports", rel_references: "References", rel_contains: "Contains",
  kind_code: "Code", kind_document: "Document", kind_concept: "Concept", kind_rationale: "Rationale",
}

export const codeLabels: Record<InboxLanguage, CodeLabels> = { de, en }

/** The language choice is shared with the inbox. */
export function useCodeLabels(): { t: CodeLabels; language: InboxLanguage } {
  const language = inboxLanguage()
  return { t: codeLabels[language], language }
}
