import { useCallback, useEffect, useMemo, useState } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { Code2, FolderPlus, LoaderCircle, TriangleAlert } from "lucide-react"
import {
  addCodeRepo, codeCommunity, codeDependents, codeNeighborhood, codeNode, codeOverview, codePath, removeCodeRepo,
  type CodeRepo, type NodeDetail, type Overview, type SubGraph,
} from "@/commands/code-graph"
import { useResolvedDarkMode } from "@/components/graph/graph-view"
import { Button } from "@/components/ui/button"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { buildOverview, buildSubgraph, layoutGraph, layoutPath } from "@/lib/code-graph-layout"
import { useAppDialog } from "@/stores/app-dialog-store"
import { useCodeStore, type CodeFocus } from "@/stores/code-store"
import { CodeGraphCanvas } from "./code-graph-canvas"
import { useCodeLabels } from "./code-labels"
import { AreaPanel, CodeNodePanel, RepoSummary } from "./code-node-panel"
import { CodeSidebar, UpdateButton } from "./code-sidebar"
import { CodeToolbar } from "./code-toolbar"
import { breadcrumb, emptyText, errorText, filteredRelations } from "./code-view-model"

const OVERVIEW_AREAS = 60
const AREA_NODES = 200
const NEIGHBORS = 120
const DEPENDENTS = 200
const DEPENDENT_DEPTH = 2

/** What the canvas shows; `sub` is null for the overview and for a missing path. */
interface Shown { focus: CodeFocus; sub: SubGraph | null; directed: boolean }

async function loadFocus(repoId: string, focus: CodeFocus, options: { depth: number; relations: string[] | null; directed: boolean }): Promise<SubGraph | null> {
  switch (focus.kind) {
    case "overview": return null
    case "community": {
      const sub = await codeCommunity(repoId, focus.id, AREA_NODES)
      const { relations } = options
      return relations ? { ...sub, edges: sub.edges.filter((edge) => relations.includes(edge.relation)) } : sub
    }
    case "node": return codeNeighborhood(repoId, focus.id, options.depth, NEIGHBORS, options.relations)
    case "dependents": return codeDependents(repoId, focus.id, DEPENDENT_DEPTH, DEPENDENTS)
    case "path": {
      const nodes = await codePath(repoId, focus.from, focus.to, options.directed)
      return nodes && {
        nodes, truncated: false,
        edges: nodes.slice(1).map((node, i) => ({ source: nodes[i].id, target: node.id, relation: "path" })),
      }
    }
  }
}

function useNarrow(): boolean {
  const query = "(max-width: 1099px)"
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setNarrow(media.matches)
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])
  return narrow
}

export function CodeView() {
  const { t, language } = useCodeLabels()
  const dialog = useAppDialog()
  const loaded = useCodeStore((s) => s.loaded)
  const listError = useCodeStore((s) => s.error)
  const repos = useCodeStore((s) => s.repos)
  const loadRepos = useCodeStore((s) => s.loadRepos)
  const selectRepo = useCodeStore((s) => s.selectRepo)
  const selectedRepoId = useCodeStore((s) => s.selectedRepoId)
  const repo = repos.find((one) => one.id === selectedRepoId) ?? null

  useEffect(() => {
    const refresh = () => void loadRepos()
    refresh()
    // Commits and rebuilds also happen outside the app.
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [loadRepos])

  const addRepo = useCallback(async () => {
    const folder = await open({ directory: true, title: t.addRepo })
    if (typeof folder !== "string") return
    try {
      const added = await addCodeRepo(folder)
      await loadRepos()
      selectRepo(added.id)
    } catch (error) {
      await dialog.alert({ title: t.addRepo, message: errorText(error, language) })
    }
  }, [dialog, language, loadRepos, selectRepo, t])

  const removeRepo = useCallback(async (gone: CodeRepo) => {
    const message = language === "de"
      ? `„${gone.name}“ verschwindet aus der Liste. Ordner und Graph bleiben erhalten.`
      : `“${gone.name}” disappears from the list. The folder and its graph stay.`
    if (!await dialog.confirm({ title: t.removeRepo, message })) return
    try {
      await removeCodeRepo(gone.id)
      await loadRepos()
    } catch (error) {
      await dialog.alert({ title: t.removeRepo, message: errorText(error, language) })
    }
  }, [dialog, language, loadRepos, t])

  if (!loaded) return <Notice busy text={t.loading} />
  if (listError) return <Notice problem text={errorText(listError, language)}><Button variant="outline" onClick={() => void loadRepos()}>{t.retry}</Button></Notice>
  if (!repo) {
    return <Notice icon={<Code2 className="size-7" />} title={t.noRepos} text={t.noReposHint}><Button onClick={() => void addRepo()}><FolderPlus />{t.addRepo}</Button></Notice>
  }
  return <RepoView key={repo.id} repo={repo} onAdd={() => void addRepo()} onRemove={(gone) => void removeRepo(gone)} />
}

function RepoView({ repo, onAdd, onRemove }: { repo: CodeRepo; onAdd: () => void; onRemove: (repo: CodeRepo) => void }) {
  const { t, language } = useCodeLabels()
  const dark = useResolvedDarkMode()
  const narrow = useNarrow()
  const { focus, selectedNodeId, relationFilter, depth, directedPath, pathStart } = useCodeStore()
  const { setFocus, selectNode, showNode, markPathStart, setDirectedPath, loadRepos } = useCodeStore.getState()
  const [overview, setOverview] = useState<Overview | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  const [detail, setDetail] = useState<NodeDetail | null>(null)
  const [selectedArea, setSelectedArea] = useState<number | null>(null)
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [overviewProblem, setOverviewProblem] = useState<string | null>(null)
  const [focusProblem, setFocusProblem] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  // Changes when this app or anything else writes a new graph.
  const version = `${repo.graphModified}:${attempt}`

  useEffect(() => {
    if (!repo.hasGraph) return setOverview(null)
    let stale = false
    codeOverview(repo.id).then(
      (next) => { if (!stale) { setOverview(next); setOverviewProblem(null) } },
      (error) => { if (!stale) setOverviewProblem(errorText(error, language)) },
    // Only now is it known whether the newest graph file could be read.
    ).finally(() => { if (!stale) void loadRepos() })
    return () => { stale = true }
  }, [repo.id, repo.hasGraph, version, language, loadRepos])

  useEffect(() => {
    if (!repo.hasGraph) return
    let stale = false
    setFocusProblem(null)
    loadFocus(repo.id, focus, { depth, relations: filteredRelations(relationFilter), directed: directedPath }).then(
      (sub) => {
        if (stale) return
        setShown({ focus, sub, directed: directedPath })
        if (sub) setLabels((known) => ({ ...known, ...Object.fromEntries(sub.nodes.map((node) => [node.id, node.label])) }))
      },
      (error) => { if (!stale) { setShown({ focus, sub: null, directed: directedPath }); setFocusProblem(errorText(error, language)) } },
    )
    return () => { stale = true }
  }, [repo.id, repo.hasGraph, focus, depth, relationFilter, directedPath, version, language])

  useEffect(() => {
    if (!selectedNodeId || !repo.hasGraph) return setDetail(null)
    let stale = false
    codeNode(repo.id, selectedNodeId).then(
      (next) => {
        if (stale) return
        setDetail(next)
        setLabels((known) => ({ ...known, [next.node.id]: next.node.label }))
      },
      () => { if (!stale) { setDetail(null); selectNode(null) } },
    )
    return () => { stale = true }
  }, [repo.id, repo.hasGraph, selectedNodeId, version, selectNode])

  useEffect(() => setSelectedArea(focus.kind === "community" ? focus.id : null), [focus])

  const current = shown?.focus === focus ? shown : null
  const graph = useMemo(() => {
    if (!shown) return null
    if (shown.focus.kind === "overview") {
      if (!overview) return null
      const built = buildOverview(overview, OVERVIEW_AREAS)
      layoutGraph(built, 1)
      return built
    }
    if (!shown.sub) return null
    if (shown.focus.kind === "path") {
      const built = buildSubgraph(shown.sub, { highlight: shown.sub.nodes.map((node) => node.id) })
      layoutPath(built, shown.sub.nodes.map((node) => node.id), shown.directed)
      return built
    }
    const center = shown.focus.kind === "community" ? [] : [shown.focus.id]
    const built = buildSubgraph(shown.sub, { highlight: center })
    layoutGraph(built, 1)
    return built
  }, [shown, overview])

  const areaName = useCallback((id: number | null) => overview?.communities.find((area) => area.id === id)?.name, [overview])
  const isOverview = focus.kind === "overview"
  const problem = focusProblem ?? (isOverview ? overviewProblem : null)
  const closePanel = () => { selectNode(null); setSelectedArea(null) }
  const pick = (id: string) => {
    if (isOverview) { selectNode(null); setSelectedArea(Number(id.slice(2))) } else selectNode(id)
  }
  const openPicked = (id: string) => {
    if (isOverview) setFocus({ kind: "community", id: Number(id.slice(2)) })
    else showNode(id)
  }

  const subject = focus.kind === "node" || focus.kind === "dependents" ? focus.id : focus.kind === "path" ? focus.from : null
  const subjectCommunity = focus.kind === "community" ? focus.id
    : detail && detail.node.id === subject ? detail.node.community : null
  const names = breadcrumb(focus, {
    repo: repo.name,
    community: areaName(subjectCommunity),
    node: subject ? (labels[subject] ?? "…") + (focus.kind === "dependents" ? ` · ${t.dependents}` : "") : undefined,
    target: focus.kind === "path" ? labels[focus.to] : undefined,
  })
  const crumbs = names.map((label, i) => ({
    label,
    onClick: i === 0 ? () => { closePanel(); setFocus({ kind: "overview" }) }
      : i === 1 && subjectCommunity !== null ? () => setFocus({ kind: "community", id: subjectCommunity }) : undefined,
  }))

  const area = selectedArea === null ? null : overview?.communities.find((one) => one.id === selectedArea) ?? null
  const panel = detail
    ? <CodeNodePanel repo={repo} detail={detail} dark={dark} onClose={() => selectNode(null)} />
    : area && overview
      ? <AreaPanel area={area} overview={overview} dark={dark} opened={focus.kind === "community"} onClose={() => setSelectedArea(null)} onPick={setSelectedArea} />
      : null

  const empty = current && !problem ? emptyText(focus, current.sub, current.directed, language) : null

  const center = !repo.hasGraph ? (
    <Notice icon={<Code2 className="size-7" />} title={repo.exists ? t.noGraph : t.missing} text={repo.exists ? t.noGraphHint : t.missingHint}>
      {repo.exists && <UpdateButton repo={repo} prominent />}
    </Notice>
  ) : (
    <div className="flex h-full min-h-0 flex-col">
      <CodeToolbar repoId={repo.id} crumbs={crumbs} areaName={areaName} />
      {pathStart && (
        <div role="status" className="flex shrink-0 items-center gap-2 border-b bg-accent/50 px-4 py-1.5 text-xs">
          <span className="min-w-0 flex-1 truncate">{t.pathHint} <span className="font-mono font-medium">{pathStart.label}</span></span>
          <Button size="xs" variant="ghost" onClick={() => markPathStart(null)}>{t.cancel}</Button>
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {graph && !problem && !(empty && focus.kind === "path") && (
          <CodeGraphCanvas graph={graph} viewKey={JSON.stringify(shown?.focus)} selectedId={isOverview ? (selectedArea === null ? null : `c:${selectedArea}`) : selectedNodeId} onSelect={pick} onOpen={openPicked} />
        )}
        {problem && <Notice problem text={problem}><Button variant="outline" onClick={() => setAttempt(attempt + 1)}>{t.retry}</Button></Notice>}
        {!graph && !problem && !empty && <Notice busy text={t.loading} />}
        {empty && (focus.kind === "path"
          ? <Notice text={empty}>{current?.directed && <Button variant="outline" onClick={() => setDirectedPath(false)}>{t.ignoreDirection}</Button>}</Notice>
          : <p className="absolute top-3 left-1/2 -translate-x-1/2 rounded-md border bg-popover px-3 py-1.5 text-xs shadow-sm">{empty}</p>)}
        {!problem && (current?.sub?.truncated || (isOverview && (overview?.communities.length ?? 0) > OVERVIEW_AREAS)) && (
          <p className="pointer-events-none absolute bottom-3 left-3 rounded-md bg-background/85 px-2 py-1 text-[11px] text-muted-foreground">{t.truncated}</p>
        )}
        {narrow && panel && <aside className="absolute inset-y-0 right-0 z-20 w-[340px] max-w-[85%] border-l bg-background shadow-xl">{panel}</aside>}
      </div>
    </div>
  )

  return (
    <div className="h-full" onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented && panel) closePanel() }}>
      <ResizablePanelGroup>
        <ResizablePanel id="code-repos" defaultSize="22%" minSize={220} maxSize="35%">
          <CodeSidebar overview={repo.hasGraph ? overview : null} dark={dark} onAdd={onAdd} onRemove={onRemove} />
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel id="code-graph" minSize={320}>{center}</ResizablePanel>
        {!narrow && <ResizableHandle />}
        {!narrow && (
          <ResizablePanel id="code-details" defaultSize="28%" minSize={300} maxSize="45%">
            {panel ?? <RepoSummary repo={repo} overview={repo.hasGraph ? overview : null} />}
          </ResizablePanel>
        )}
      </ResizablePanelGroup>
    </div>
  )
}

function Notice({ title, text, icon, busy, problem, children }: {
  title?: string; text: string; icon?: React.ReactNode; busy?: boolean; problem?: boolean; children?: React.ReactNode
}) {
  return (
    <div role={problem ? "alert" : "status"} className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <span className={problem ? "text-destructive" : "text-muted-foreground"}>
        {busy ? <LoaderCircle className="size-6 animate-spin" /> : problem ? <TriangleAlert className="size-6" /> : icon}
      </span>
      {title && <h2 className="text-base font-semibold">{title}</h2>}
      <p className="max-w-md text-sm leading-relaxed text-muted-foreground">{text}</p>
      {children}
    </div>
  )
}
