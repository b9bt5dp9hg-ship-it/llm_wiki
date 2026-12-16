import { Fragment, useEffect, useRef, useState } from "react"
import { ArrowLeft, ChevronRight, Search, X } from "lucide-react"
import { searchCode, type RepoHit } from "@/commands/code-graph"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isImeComposing } from "@/lib/keyboard-utils"
import { cn } from "@/lib/utils"
import { useCodeStore } from "@/stores/code-store"
import { useCodeLabels } from "./code-labels"
import { kindLabel, locationOf, RELATION_FILTERS, type RelationFilter } from "./code-view-model"

interface CodeToolbarProps {
  repoId: string
  crumbs: { label: string; onClick?: () => void }[]
  areaName: (id: number | null) => string | undefined
}

const filters = Object.keys(RELATION_FILTERS) as RelationFilter[]

export function CodeToolbar({ repoId, crumbs, areaName }: CodeToolbarProps) {
  const { t } = useCodeLabels()
  const focus = useCodeStore((s) => s.focus)
  const canGoBack = useCodeStore((s) => s.history.length > 0)
  const back = useCodeStore((s) => s.back)
  const chosen = useCodeStore((s) => s.relationFilter)
  const setChosen = useCodeStore((s) => s.setRelationFilter)
  const depth = useCodeStore((s) => s.depth)
  const setDepth = useCodeStore((s) => s.setDepth)
  const directed = useCodeStore((s) => s.directedPath)
  const setDirected = useCodeStore((s) => s.setDirectedPath)
  const filtersApply = focus.kind === "community" || focus.kind === "node"

  return (
    <div className="shrink-0 border-b">
      <div className="flex h-12 items-center gap-2 px-3">
        <Button size="icon-sm" variant="ghost" aria-label={t.back} title={t.back} disabled={!canGoBack} onClick={back}><ArrowLeft /></Button>
        <nav aria-label={t.overview} className="flex min-w-0 flex-1 items-center gap-1 text-sm">
          {crumbs.map((crumb, i) => {
            const last = i === crumbs.length - 1
            return (
              <Fragment key={`${i}-${crumb.label}`}>
                {i > 0 && <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
                {crumb.onClick && !last
                  ? <button type="button" onClick={crumb.onClick} className="min-w-8 shrink truncate rounded text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">{crumb.label}</button>
                  : <span aria-current={last ? "page" : undefined} title={crumb.label} className={cn("min-w-8 truncate", last ? "font-medium" : "shrink text-muted-foreground")}>{crumb.label}</span>}
              </Fragment>
            )
          })}
        </nav>
        <CodeSearch key={repoId} repoId={repoId} areaName={areaName} />
      </div>
      {(filtersApply || focus.kind === "path") && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 pb-2">
          {filtersApply && (
            <div role="group" aria-label={t.edges} className="flex flex-wrap gap-1">
              <Chip pressed={chosen.length === 0} onClick={() => setChosen([])}>{t.all}</Chip>
              {filters.map((key) => (
                <Chip key={key} pressed={chosen.includes(key)}
                  onClick={() => setChosen(chosen.includes(key) ? chosen.filter((other) => other !== key) : [...chosen, key])}>{t[key]}</Chip>
              ))}
            </div>
          )}
          {focus.kind === "node" && (
            <div role="group" aria-label={t.depth} className="flex items-center gap-1">
              <span className="mr-1 text-xs text-muted-foreground">{t.depth}</span>
              {([1, 2] as const).map((value) => <Chip key={value} pressed={depth === value} onClick={() => setDepth(value)}>{value}</Chip>)}
            </div>
          )}
          {focus.kind === "path" && (
            <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={directed} onChange={(event) => setDirected(event.target.checked)} className="accent-primary" />{t.directed}
            </label>
          )}
        </div>
      )}
    </div>
  )
}

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: React.ReactNode }) {
  return <Button size="xs" variant={pressed ? "secondary" : "ghost"} aria-pressed={pressed} onClick={onClick} className={pressed ? "" : "text-muted-foreground"}>{children}</Button>
}

function CodeSearch({ repoId, areaName }: Pick<CodeToolbarProps, "repoId" | "areaName">) {
  const { t, language } = useCodeLabels()
  const showNode = useCodeStore((s) => s.showNode)
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<RepoHit[] | null>(null)
  const answered = useRef("")
  const openFirst = useRef(false)
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "f") return
      event.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    window.addEventListener("keydown", focusSearch)
    return () => window.removeEventListener("keydown", focusSearch)
  }, [])

  const choose = (hit: RepoHit | undefined) => {
    if (!hit) return
    showNode(hit.node.id)
    setOpen(false)
    input.current?.blur()
  }
  const latestChoose = useRef(choose)
  useEffect(() => { latestChoose.current = choose })

  useEffect(() => {
    openFirst.current = false
    if (!query.trim()) return setHits(null)
    let stale = false
    const timer = setTimeout(() => {
      searchCode(repoId, query, 12).then(
        (found) => {
          if (stale) return
          answered.current = query
          setHits(found)
          setActive(0)
          if (openFirst.current) latestChoose.current(found[0])
          openFirst.current = false
        },
        () => { if (!stale) setHits([]) },
      )
    }, 120)
    return () => { stale = true; clearTimeout(timer) }
  }, [query, repoId])

  const shown = open && query.trim() !== "" && hits !== null

  return (
    <div className="relative w-72 max-w-[45%] shrink-0" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input ref={input} type="text" role="combobox" aria-expanded={shown} aria-controls="code-search-hits" aria-autocomplete="list"
        aria-activedescendant={shown && hits.length > 0 ? `code-search-hit-${active}` : undefined}
        value={query} placeholder={t.search} aria-label={t.search} autoComplete="off" autoCorrect="off" spellCheck={false}
        className="h-8 pr-8 pl-8 text-sm"
        onFocus={() => setOpen(true)}
        onChange={(event) => { setQuery(event.target.value); setOpen(true) }}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return
          if (event.key === "Escape") {
            // Closes the search only, not the details behind it.
            event.preventDefault()
            setOpen(false)
            input.current?.blur()
          }
          // Typed faster than the search answers: open the best hit once it is known.
          if (event.key === "Enter" && answered.current !== query) { openFirst.current = true; return }
          if (!shown || hits.length === 0) return
          if (event.key === "ArrowDown") { event.preventDefault(); setActive((active + 1) % hits.length) }
          if (event.key === "ArrowUp") { event.preventDefault(); setActive((active + hits.length - 1) % hits.length) }
          if (event.key === "Enter") choose(hits[active])
        }} />
      {query && (
        <Button size="icon-xs" variant="ghost" aria-label={t.clearSearch} title={t.clearSearch} className="absolute top-1 right-1"
          onClick={() => { setQuery(""); input.current?.focus() }}><X /></Button>
      )}
      {shown && (
        <ul id="code-search-hits" role="listbox" aria-label={t.search} className="absolute top-full right-0 z-30 mt-1 max-h-[70vh] w-[26rem] max-w-[80vw] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
          {hits.map((hit, i) => (
            <li key={hit.node.id} id={`code-search-hit-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(event) => event.preventDefault()} onMouseMove={() => setActive(i)} onClick={() => choose(hit)}
              className={cn("cursor-pointer rounded-md px-2 py-1.5", i === active && "bg-accent text-accent-foreground")}>
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 truncate font-mono text-[13px]">{hit.node.label}</span>
                {hit.node.kind !== "code" && <span className="shrink-0 text-[11px] text-muted-foreground">{kindLabel(hit.node.kind, language)}</span>}
                <span className="ml-auto max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">{areaName(hit.node.community)}</span>
              </div>
              {hit.node.file && <div dir="rtl" className="truncate text-left text-xs text-muted-foreground"><bdi dir="ltr">{locationOf(hit.node)}</bdi></div>}
            </li>
          ))}
          {hits.length === 0 && <li className="px-2 py-3 text-sm text-muted-foreground">{t.searchEmpty}</li>}
        </ul>
      )}
    </div>
  )
}
