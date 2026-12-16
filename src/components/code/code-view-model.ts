import type { CodeRepo, NodeSummary, RelationGroup, SubGraph } from "@/commands/code-graph"
import type { InboxLanguage } from "@/components/inbox/inbox-labels"
import type { CodeFocus } from "@/stores/code-store"
import { codeLabels } from "./code-labels"

export type RepoBadge = "fresh" | "stale" | "missing" | "noGraph" | "unknown" | "damaged"

export function repoBadge(repo: CodeRepo): RepoBadge {
  if (!repo.exists) return "missing"
  if (!repo.hasGraph) return "noGraph"
  if (repo.loadError) return "damaged"
  return repo.fresh === null ? "unknown" : repo.fresh ? "fresh" : "stale"
}

export const RELATION_FILTERS = {
  rel_calls: ["calls", "indirect_call", "dispatches_to"],
  rel_imports: ["imports", "imports_from", "dynamic_import", "re_exports"],
  rel_references: ["references", "cites", "uses", "inherits", "implements", "conceptually_related_to", "shares_data_with", "semantically_similar_to", "rationale_for"],
  rel_contains: ["contains", "method", "defines", "declares", "case_of"],
} as const
export type RelationFilter = keyof typeof RELATION_FILTERS

/** Relation names behind the chosen chips; `null` means no restriction. */
export function filteredRelations(chosen: string[]): string[] | null {
  const relations = chosen.flatMap((key) => RELATION_FILTERS[key as RelationFilter] ?? [])
  return relations.length ? relations : null
}

type Pair = [out: string, incoming: string]
/** In order of interest: who uses what first, the mere structure last. */
const RELATIONS: Record<string, Record<InboxLanguage, Pair>> = {
  calls: { de: ["Ruft auf", "Aufgerufen von"], en: ["Calls", "Called by"] },
  indirect_call: { de: ["Ruft indirekt auf", "Indirekt aufgerufen von"], en: ["Calls indirectly", "Called indirectly by"] },
  dispatches_to: { de: ["Leitet weiter an", "Erhält Aufrufe von"], en: ["Dispatches to", "Receives calls from"] },
  references: { de: ["Verweist auf", "Verwiesen von"], en: ["References", "Referenced by"] },
  inherits: { de: ["Erbt von", "Vererbt an"], en: ["Inherits from", "Inherited by"] },
  implements: { de: ["Setzt um", "Umgesetzt von"], en: ["Implements", "Implemented by"] },
  imports: { de: ["Importiert", "Importiert von"], en: ["Imports", "Imported by"] },
  imports_from: { de: ["Importiert", "Importiert von"], en: ["Imports", "Imported by"] },
  dynamic_import: { de: ["Lädt bei Bedarf", "Bei Bedarf geladen von"], en: ["Loads on demand", "Loaded on demand by"] },
  re_exports: { de: ["Reicht weiter", "Weitergereicht von"], en: ["Re-exports", "Re-exported by"] },
  rationale_for: { de: ["Begründet", "Begründung"], en: ["Explains", "Rationale"] },
  cites: { de: ["Zitiert", "Zitiert von"], en: ["Cites", "Cited by"] },
  contains: { de: ["Enthält", "Enthalten in"], en: ["Contains", "Contained in"] },
  method: { de: ["Methoden", "Methode von"], en: ["Methods", "Method of"] },
  defines: { de: ["Definiert", "Definiert in"], en: ["Defines", "Defined in"] },
  declares: { de: ["Deklariert", "Deklariert in"], en: ["Declares", "Declared in"] },
  case_of: { de: ["Fall von", "Fälle"], en: ["Case of", "Cases"] },
}

export function relationLabel(relation: string, direction: "in" | "out", language: InboxLanguage): string {
  const known = RELATIONS[relation]?.[language]
  if (known) return known[direction === "out" ? 0 : 1]
  const name = relation.replace(/_/g, " ")
  return direction === "out" ? name : `${name} (${language === "de" ? "eingehend" : "incoming"})`
}

export interface RelationSection { title: string; total: number; nodes: NodeSummary[] }

/** One section per title; structure last, callers before callees. */
export function mergeRelations(groups: RelationGroup[], language: InboxLanguage): RelationSection[] {
  const order = Object.keys(RELATIONS)
  const rank = ({ relation, direction }: RelationGroup) => {
    const position = order.indexOf(relation)
    const structure = order.indexOf("contains")
    return (position < 0 ? structure - 0.5 : position) * 2 + (direction === "in" ? 0 : 1)
  }
  const sections = new Map<string, RelationSection>()
  for (const group of [...groups].sort((a, b) => rank(a) - rank(b))) {
    const title = relationLabel(group.relation, group.direction, language)
    const section = sections.get(title) ?? { title, total: 0, nodes: [] }
    const fresh = group.nodes.filter((node) => !section.nodes.some((known) => known.id === node.id))
    section.total += group.total - (group.nodes.length - fresh.length)
    section.nodes = [...section.nodes, ...fresh]
    sections.set(title, section)
  }
  return [...sections.values()]
}

export function breadcrumb(
  focus: CodeFocus,
  names: { repo: string; community?: string; node?: string; target?: string },
): string[] {
  if (focus.kind === "overview") return [names.repo]
  if (focus.kind === "path") return [names.repo, `${names.node ?? "…"} → ${names.target ?? "…"}`]
  return [names.repo, names.community, focus.kind === "community" ? undefined : names.node]
    .filter((part): part is string => Boolean(part))
}

/** Why an answered view shows nothing; `null` when there is something to see. */
export function emptyText(focus: CodeFocus, sub: SubGraph | null, directed: boolean, language: InboxLanguage): string | null {
  const t = codeLabels[language]
  if (focus.kind === "path") return sub ? null : directed ? t.noPathDirected : t.noPath
  if (!sub || sub.edges.length > 0) return null
  return focus.kind === "dependents" ? t.noDependents : t.noEdges
}

export function locationOf(node: NodeSummary): string {
  if (!node.file) return ""
  return node.line === null ? node.file : `${node.file}:${node.line}`
}

export const shortCommit = (commit: string | null) => commit?.slice(0, 8) ?? "–"

export function kindLabel(kind: string, language: InboxLanguage): string {
  const labels: Record<string, string> = codeLabels[language]
  return labels[`kind_${kind}`] ?? kind
}

/** The backend answers with stable codes or readable text. */
export function errorText(error: unknown, language: InboxLanguage): string {
  const t = codeLabels[language]
  const text = error instanceof Error ? error.message : String(error)
  const known: Record<string, string> = {
    "busy": t.busy, "graphify-missing": t.graphifyMissing, "repo-missing": t.missingHint,
    "graph-missing": t.noGraphHint, "not-found": t.notFound,
  }
  return known[text] ?? text
}
