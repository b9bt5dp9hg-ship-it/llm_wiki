// Step text becomes editable, local folder content when the user imports it.
// Changing the interface language later must not rewrite someone's checklist.
export const stepTemplates = {
  de: [
    { id: "letters", name: "Behördenpost", steps: [
      "Absender und Aktenzeichen abgleichen",
      "Genannte Fristen prüfen und notieren",
      "Anlagen auf Vollständigkeit prüfen",
      "Antwort und Versandnachweis ablegen",
    ] },
    { id: "costs", name: "Belege und Nebenkosten", steps: [
      "Objekt und Abrechnungszeitraum prüfen",
      "Positionen mit den Originalbelegen abgleichen",
      "Verteilerschlüssel und Rechenweg prüfen",
      "Abweichungen und Rückfragen festhalten",
    ] },
    { id: "sources", name: "Quellenvergleich", steps: [
      "Originale und Fundstellen zuordnen",
      "Aussagen mit den Originalen abgleichen",
      "Widersprüche und fehlende Belege festhalten",
      "Ergebnis mit Quellenverweisen dokumentieren",
    ] },
    { id: "release", name: "App- und Spieleabnahme", steps: [
      "Pull Request, Commit und Build zuordnen",
      "Testergebnisse und offene CI-Läufe prüfen",
      "Kernablauf auf dem Zielgerät prüfen",
      "Offene Fehler und Freigabestand dokumentieren",
    ] },
    { id: "weekly", name: "Anbauprotokoll", steps: [
      "Zeitraum und Beobachtungen festhalten",
      "Fotos und Messwerte zuordnen",
      "Mit der Vorwoche vergleichen",
      "Nächsten Kontrolltermin eintragen",
    ] },
  ],
  en: [
    { id: "letters", name: "Official correspondence", steps: [
      "Verify sender and case reference",
      "Check and note any stated deadlines",
      "Check that all attachments are present",
      "File the reply and proof of dispatch",
    ] },
    { id: "costs", name: "Receipts and service charges", steps: [
      "Verify property and billing period",
      "Match line items to original receipts",
      "Check allocation and calculations",
      "Note discrepancies and questions",
    ] },
    { id: "sources", name: "Source comparison", steps: [
      "Match references to original documents",
      "Check claims against the originals",
      "Record conflicts and missing evidence",
      "Document findings with references",
    ] },
    { id: "release", name: "App and game acceptance", steps: [
      "Match pull request, commit and build",
      "Review test results and pending CI runs",
      "Test the main workflow on the target device",
      "Record open issues and approval status",
    ] },
    { id: "weekly", name: "Growing log", steps: [
      "Note the dates and observations",
      "Attach photos and measurements",
      "Compare with the previous week",
      "Schedule the next check",
    ] },
  ],
} as const
