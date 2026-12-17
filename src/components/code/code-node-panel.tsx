import { useEffect, useState } from "react"
import { Check, ChevronRight, Copy, ExternalLink, FileText, Flag, GitFork, Network, Route, X } from "lucide-react"
import { openCodeFile, type CodeRepo, type CommunitySummary, type NodeDetail, type Overview } from "@/commands/code-graph"
import { Button } from "@/components/ui/button"
import { communityColor } from "@/lib/code-graph-layout"
import { mentions, wikiMentionQuery } from "@/lib/code-routing"
import { searchWiki, type SearchResult } from "@/lib/search"
import { useCodeStore } from "@/stores/code-store"
import { useWikiStore } from "@/stores/wiki-store"
import { useCodeLabels } from "./code-labels"
import { errorText, kindLabel, locationOf, mergeRelations, shortCommit, type RelationSection } from "./code-view-model"

const FIRST_ROWS = 8

export function RepoSummary({ repo, overview }: { repo: CodeRepo; overview: Overview | null }) {
  const { t, language } = useCodeLabels()
  const number = new Intl.NumberFormat(language)
  const rows: [string, string][] = []
  if (overview) {
    rows.push(
      [t.nodes, number.format(overview.meta.nodeCount)],
      [t.edges, number.format(overview.meta.edgeCount)],
      [t.areas, number.format(overview.communities.length)],
    )
    if (overview.meta.skippedEdges > 0) rows.push([t.skipped, number.format(overview.meta.skippedEdges)])
  }
  if (repo.hasGraph) rows.push([t.commit, shortCommit(repo.builtAtCommit)])
  if (repo.graphModified) {
    const built = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" })
    rows.push([t.built, built.format(new Date(repo.graphModified))])
  }
  return (
    <div className="h-full overflow-y-auto p-4">
      <h2 className="truncate text-base font-semibold" title={repo.name}>{repo.name}</h2>
      <p className="mt-0.5 text-xs break-all text-muted-foreground">{repo.root}</p>
      {rows.length > 0 && <dl className="mt-4 divide-y border-y text-sm">
        {rows.map(([name, value]) => (
          <div key={name} className="flex items-baseline justify-between gap-3 py-2">
            <dt className="text-muted-foreground">{name}</dt><dd className="text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>}
      {repo.hasGraph && <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{t.summaryHint}</p>}
    </div>
  )
}

export function AreaPanel({ area, overview, dark, opened, onClose, onPick }: {
  area: CommunitySummary; overview: Overview; dark: boolean; opened: boolean; onClose: () => void; onPick: (id: number) => void
}) {
  const { t, language } = useCodeLabels()
  const setFocus = useCodeStore((s) => s.setFocus)
  const showNode = useCodeStore((s) => s.showNode)
  const number = new Intl.NumberFormat(language)
  const linked = overview.links
    .flatMap(({ a, b, weight }) => (a === area.id ? [{ id: b, weight }] : b === area.id ? [{ id: a, weight }] : []))
    .sort((a, b) => b.weight - a.weight).slice(0, 12)
    .flatMap(({ id, weight }) => {
      const other = overview.communities.find((one) => one.id === id)
      return other ? [{ other, weight }] : []
    })
  const go = (id: number) => (opened ? setFocus({ kind: "community", id }) : onPick(id))
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 space-y-2 border-b p-4">
        <div className="flex items-start gap-2">
          <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: communityColor(area.id, dark) }} />
          <h2 className="min-w-0 flex-1 text-sm leading-snug font-semibold break-words">{area.name}</h2>
          <Button size="icon-xs" variant="ghost" aria-label={t.close} title={t.close} onClick={onClose}><X /></Button>
        </div>
        <p className="text-xs text-muted-foreground">{t.area} · {number.format(area.size)} {t.nodes}</p>
        {!opened && <Button size="sm" variant="outline" onClick={() => setFocus({ kind: "community", id: area.id })}><Network />{t.openArea}</Button>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        <Section title={t.topNodes}>
          {area.top.map((node) => <NodeRow key={node.id} node={node} onClick={() => showNode(node.id)} />)}
        </Section>
        {linked.length > 0 && (
          <Section title={t.linkedAreas}>
            {linked.map(({ other, weight }) => (
              <button key={other.id} type="button" onClick={() => go(other.id)} title={other.name} className={rowClass}>
                <span className="flex items-center gap-2 text-xs">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: communityColor(other.id, dark) }} />
                  <span className="min-w-0 flex-1 truncate">{other.name}</span>
                  <span className="text-muted-foreground tabular-nums">{number.format(weight)}</span>
                </span>
              </button>
            ))}
          </Section>
        )}
      </div>
    </div>
  )
}

export function CodeNodePanel({ repo, detail, dark, onClose }: { repo: CodeRepo; detail: NodeDetail; dark: boolean; onClose: () => void }) {
  const { t, language } = useCodeLabels()
  const { node, communityName } = detail
  const setFocus = useCodeStore((s) => s.setFocus)
  const showNode = useCodeStore((s) => s.showNode)
  const pathStart = useCodeStore((s) => s.pathStart)
  const markPathStart = useCodeStore((s) => s.markPathStart)
  const showPathTo = useCodeStore((s) => s.showPathTo)
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const location = locationOf(node)
  const sections = mergeRelations(detail.relations, language)
  useEffect(() => { setCopied(false); setProblem(null) }, [node.id])

  async function copy() {
    await navigator.clipboard.writeText(location)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 space-y-2 border-b p-4">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 font-mono text-sm leading-snug font-semibold break-words select-text">{node.label}</h2>
          <Button size="icon-xs" variant="ghost" aria-label={t.close} title={t.close} onClick={onClose}><X /></Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{kindLabel(node.kind, language)}</span>
          {communityName && node.community !== null && (
            <button type="button" onClick={() => setFocus({ kind: "community", id: node.community! })} title={t.area}
              className="flex min-w-0 items-center gap-1.5 rounded outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: communityColor(node.community, dark) }} />
              <span className="truncate">{communityName}</span>
            </button>
          )}
        </div>
        {node.file && (
          <div className="flex items-center gap-1">
            <span className="min-w-0 flex-1 font-mono text-xs break-all text-muted-foreground select-text">{location}</span>
            <Button size="icon-xs" variant="ghost" aria-label={t.openFile} title={t.openFile}
              onClick={() => void openCodeFile(repo.id, node.file!).catch((error) => setProblem(errorText(error, language)))}><ExternalLink /></Button>
            <Button size="icon-xs" variant="ghost" aria-label={copied ? t.copied : t.copyLocation} title={copied ? t.copied : t.copyLocation}
              onClick={() => void copy().catch((error) => setProblem(errorText(error, language)))}>{copied ? <Check /> : <Copy />}</Button>
          </div>
        )}
        {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
        <div className="grid grid-cols-2 gap-1.5 pt-1">
          <Action icon={<Network />} onClick={() => showNode(node.id)}>{t.neighborhood}</Action>
          <Action icon={<GitFork />} onClick={() => setFocus({ kind: "dependents", id: node.id })}>{t.dependents}</Action>
          <Action icon={<Flag />} disabled={pathStart?.id === node.id} onClick={() => markPathStart({ id: node.id, label: node.label })}>{t.pathStart}</Action>
          <Action icon={<Route />} disabled={!pathStart || pathStart.id === node.id} onClick={() => showPathTo(node.id)}>{t.pathTo}</Action>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {sections.map((section) => <Relations key={`${node.id}-${section.title}`} section={section} />)}
        {sections.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">{t.noRelations}</p>}
        <WikiMentions key={node.id} node={node} />
      </div>
    </div>
  )
}

function Action({ icon, children, ...props }: { icon: React.ReactNode; children: string; disabled?: boolean; onClick: () => void }) {
  return <Button size="sm" variant="outline" title={children} className="min-w-0 justify-start" {...props}>{icon}<span className="truncate">{children}</span></Button>
}

function Section({ title, count, children }: { title: string; count?: string; children: React.ReactNode }) {
  return (
    <details open className="group/section px-2">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md px-1 py-1.5 text-xs font-semibold outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/section:rotate-90" />
        {title}{count && <span className="ml-auto pr-1 font-normal text-muted-foreground tabular-nums">{count}</span>}
      </summary>
      <div className="pb-2">{children}</div>
    </details>
  )
}

const rowClass = "block w-full rounded-md px-2 py-1 pl-6 text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"

function NodeRow({ node, onClick }: { node: NodeDetail["node"]; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title={`${node.label}\n${locationOf(node)}`} className={rowClass}>
      <span className="block truncate font-mono text-xs">{node.label}</span>
      {/* The end of a path says more than its start. */}
      {node.file && <span dir="rtl" className="block truncate text-left text-[11px] text-muted-foreground"><bdi dir="ltr">{locationOf(node)}</bdi></span>}
    </button>
  )
}

function Relations({ section }: { section: RelationSection }) {
  const { language } = useCodeLabels()
  const showNode = useCodeStore((s) => s.showNode)
  const [all, setAll] = useState(false)
  const rows = all ? section.nodes : section.nodes.slice(0, FIRST_ROWS)
  const hidden = section.nodes.length - rows.length
  const missing = section.total - section.nodes.length
  const more = language === "de" ? `${hidden} weitere zeigen` : `Show ${hidden} more`
  const rest = language === "de" ? `${missing} weitere sind hier nicht aufgeführt` : `${missing} more are not listed here`
  return (
    <Section title={section.title} count={String(section.total)}>
      <ul>
        {rows.map((node) => <li key={node.id}><NodeRow node={node} onClick={() => showNode(node.id)} /></li>)}
      </ul>
      {hidden > 0 && <Button size="xs" variant="link" className="ml-4" onClick={() => setAll(true)}>{more}</Button>}
      {hidden === 0 && missing > 0 && <p className="px-2 pl-6 text-[11px] text-muted-foreground">{rest}</p>}
    </Section>
  )
}

function WikiMentions({ node }: { node: NodeDetail["node"] }) {
  const { t } = useCodeLabels()
  const project = useWikiStore((s) => s.project)
  const open = useWikiStore((s) => s.openPathInPreview)
  const [pages, setPages] = useState<SearchResult[] | null>(null)
  useEffect(() => {
    if (!project) return
    let stale = false
    searchWiki(project.path, wikiMentionQuery(node), { keywordOnly: true }).then(
      (results) => { if (!stale) setPages(mentions(results, node).slice(0, 5)) },
      () => { if (!stale) setPages([]) },
    )
    return () => { stale = true }
  }, [node, project])
  if (!project || pages === null) return null
  return (
    <div className="mt-1 border-t pt-1">
      <Section title={t.wikiMentions}>
        {pages.map((page) => (
          <button key={page.path} type="button" onClick={() => open(page.path)} title={page.title} className={rowClass}>
            <span className="flex items-center gap-1.5 text-xs"><FileText aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{page.title}</span></span>
          </button>
        ))}
        {pages.length === 0 && <p className="px-2 pl-6 text-xs text-muted-foreground">{t.noMentions}</p>}
      </Section>
    </div>
  )
}
