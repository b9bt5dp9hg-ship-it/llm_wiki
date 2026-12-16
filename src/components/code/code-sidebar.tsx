import { useMemo, useState } from "react"
import { FolderPlus, Hammer, LoaderCircle, RefreshCw, TriangleAlert, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { CodeRepo, Overview } from "@/commands/code-graph"
import { communityColor } from "@/lib/code-graph-layout"
import { cn } from "@/lib/utils"
import { useCodeStore } from "@/stores/code-store"
import { useCodeLabels } from "./code-labels"
import { errorText, repoBadge, type RepoBadge } from "./code-view-model"

const badgeTone: Record<RepoBadge, string> = {
  fresh: "bg-emerald-500", stale: "bg-amber-500", damaged: "bg-destructive", missing: "bg-destructive",
  noGraph: "bg-muted-foreground/40", unknown: "bg-muted-foreground/40",
}

interface CodeSidebarProps {
  overview: Overview | null
  dark: boolean
  onAdd: () => void
  onRemove: (repo: CodeRepo) => void
}

export function CodeSidebar({ overview, dark, onAdd, onRemove }: CodeSidebarProps) {
  const { t, language } = useCodeLabels()
  const repos = useCodeStore((s) => s.repos)
  const selectedRepoId = useCodeStore((s) => s.selectedRepoId)
  const focus = useCodeStore((s) => s.focus)
  const setFocus = useCodeStore((s) => s.setFocus)
  const selectRepo = useCodeStore((s) => s.selectRepo)
  const [filter, setFilter] = useState("")
  const number = new Intl.NumberFormat(language)
  const areas = useMemo(() => {
    const wanted = filter.trim().toLowerCase()
    return (overview?.communities ?? []).filter((area) => area.name.toLowerCase().includes(wanted))
  }, [overview, filter])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between border-b pr-2 pl-4">
        <h1 className="text-sm font-semibold">{t.repos}</h1>
        <Button size="icon-sm" variant="ghost" aria-label={t.addRepo} title={t.addRepo} onClick={onAdd}><FolderPlus /></Button>
      </header>
      <ul className="max-h-[45%] shrink-0 space-y-0.5 overflow-y-auto p-2">
        {repos.map((repo) => (
          <RepoRow key={repo.id} repo={repo} selected={repo.id === selectedRepoId}
            onSelect={() => selectRepo(repo.id)} onRemove={() => onRemove(repo)} />
        ))}
      </ul>
      {overview && (
        <>
          <div className="shrink-0 space-y-2 border-t px-4 pt-3 pb-2">
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold">{t.areas}</h2>
              <span className="text-xs text-muted-foreground tabular-nums">{number.format(overview.communities.length)}</span>
            </div>
            <Input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t.filterAreas} aria-label={t.filterAreas} className="h-7 text-xs md:text-xs" />
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {areas.map((area) => {
              const active = focus.kind === "community" && focus.id === area.id
              return (
                <li key={area.id}>
                  <button type="button" aria-current={active || undefined} title={area.name}
                    onClick={() => setFocus({ kind: "community", id: area.id })}
                    className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring", active && "bg-accent font-medium text-accent-foreground")}>
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: communityColor(area.id, dark) }} />
                    <span className="min-w-0 flex-1 truncate">{area.name}</span>
                    <span className="text-muted-foreground tabular-nums">{number.format(area.size)}</span>
                  </button>
                </li>
              )
            })}
            {areas.length === 0 && <li className="px-2 py-3 text-xs text-muted-foreground">{t.noAreas}</li>}
          </ul>
        </>
      )}
    </div>
  )
}

function RepoRow({ repo, selected, onSelect, onRemove }: { repo: CodeRepo; selected: boolean; onSelect: () => void; onRemove: () => void }) {
  const { t } = useCodeLabels()
  const badge = repoBadge(repo)
  const hint = badge === "stale" ? t.staleHint : badge === "damaged" ? t.damagedHint : badge === "missing" ? t.missingHint : undefined
  return (
    <li className={cn("group rounded-md", selected ? "bg-accent text-accent-foreground" : "hover:bg-accent/60")}>
      <div className="flex items-center gap-1 pr-1">
        <button type="button" onClick={onSelect} aria-current={selected || undefined} title={repo.root}
          className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="block truncate text-sm font-medium">{repo.name}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground" title={hint}>
            <span className={cn("size-1.5 shrink-0 rounded-full", badgeTone[badge])} />{t[badge]}
          </span>
        </button>
        <Button size="icon-xs" variant="ghost" aria-label={`${t.removeRepo}: ${repo.name}`} title={t.removeRepo} onClick={onRemove}
          className="text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"><X /></Button>
      </div>
      {selected && repo.exists && <div className="px-2 pb-2"><UpdateButton repo={repo} /></div>}
    </li>
  )
}

export function UpdateButton({ repo, prominent = false }: { repo: CodeRepo; prominent?: boolean }) {
  const { t, language } = useCodeLabels()
  const update = useCodeStore((s) => s.updates[repo.id])
  const startUpdate = useCodeStore((s) => s.startUpdate)
  if (update && update.phase !== "failed") {
    return (
      <p role="status" className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
        <span className="shrink-0">{t[update.phase]}</span>
        {update.message && <span className="truncate font-mono text-[11px]" title={update.message}>{update.message}</span>}
      </p>
    )
  }
  return (
    <div className="space-y-1.5">
      <Button size={prominent ? "default" : "xs"} variant={prominent ? "default" : "outline"} onClick={() => void startUpdate(repo.id)}>
        {repo.hasGraph ? <RefreshCw /> : <Hammer />}{repo.hasGraph ? t.update : t.build}
      </Button>
      {update && (
        <details open className="text-left text-xs text-destructive">
          <summary className="cursor-pointer"><TriangleAlert className="mr-1 inline size-3.5" />{t.failed}</summary>
          <pre className="mt-1 max-h-40 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap text-foreground">{errorText(update.message ?? t.failed, language)}</pre>
        </details>
      )}
    </div>
  )
}
