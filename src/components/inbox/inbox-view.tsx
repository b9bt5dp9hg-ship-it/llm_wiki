import { useContext, useEffect, useMemo, useRef, useState } from "react"
import { FolderBookmark, WorkspaceContext, WorkspaceLink } from "@/components/workspace/workspace-context"
import { ArrowLeft, ArrowUpRight, BookOpen, CheckCircle2, CircleAlert, FileText, Inbox, LoaderCircle, PauseCircle, RefreshCw, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { getQueue, getQueueSummary, subscribeIngestQueue } from "@/lib/ingest-queue"
import { getFileName, getRelativePath, normalizePath } from "@/lib/path-utils"
import { searchWiki, type SearchResult } from "@/lib/search"
import {
  filterInbox, inboxFolders, inboxKey, makeInbox, projectTasks, readInbox, visibleInbox,
  type InboxDocument, type InboxFilter, type InboxRow,
} from "@/lib/source-inbox"
import { useWikiStore } from "@/stores/wiki-store"
import type { WikiProject } from "@/types/wiki"
import { inboxLanguage, languageKey, messages } from "./inbox-labels"

export function InboxView() {
  const project = useWikiStore((state) => state.project)
  return project && <ProjectInbox key={inboxKey(project)} project={project} />
}

const filters: InboxFilter[] = ["today", "week", "month", "review", "all"]
const increment = 40

function ProjectInbox({ project }: { project: WikiProject }) {
  const focus = useWikiStore((state) => state.inboxFocus)
  const setView = useWikiStore((state) => state.setActiveView)
  const focusedRow = useRef<HTMLLIElement>(null)
  const dataVersion = useWikiStore((state) => state.dataVersion)
  const open = useWikiStore((state) => state.openPathInPreview)
  const desk = useContext(WorkspaceContext)
  const [localLanguage, setLanguage] = useState(inboxLanguage)
  const language = desk?.language ?? localLanguage
  const t = messages[language]
  const { filter, query } = useWikiStore((state) => state.inboxFilters)
  const setFilters = useWikiStore((state) => state.setInboxFilters)
  const [loadedTicket, setLoadedTicket] = useState<string>()
  const folderKey = inboxKey(project)
  const [folder, setFolder] = useState(() => {
    try { return localStorage.getItem(folderKey) ?? "" } catch { return "" }
  })
  const [limit, setLimit] = useState(increment)
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState(false)
  const [documents, setDocuments] = useState<InboxDocument[]>([])
  const [tasks, setTasks] = useState(() => projectTasks(project, getQueue()))
  const [day, setDay] = useState(() => new Date().toDateString())
  const [expanded, setExpanded] = useState<string>()
  const [summary, setSummary] = useState(getQueueSummary)
  const paused = summary.paused || summary.blockedOnLlmConfig

  function chooseFolder(value: string) {
    setFolder(value)
    try {
      if (value) localStorage.setItem(folderKey, value)
      else localStorage.removeItem(folderKey)
    } catch { /* Filtering remains available without persistent preferences. */ }
  }

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setVersion((v) => v + 1), 400)
    }
    let first = true
    const stop = subscribeIngestQueue((queue) => {
      setTasks(projectTasks(project, queue))
      setSummary(getQueueSummary())
      if (!first) refresh()
      first = false
    })
    // Pause/resume with no active worker does not write a queue snapshot.
    const interval = setInterval(() => {
      const current = getQueueSummary()
      setSummary((s) => current.paused === s.paused &&
        current.blockedOnLlmConfig === s.blockedOnLlmConfig ? s : current)
      setDay(new Date().toDateString())
    }, 2000)
    window.addEventListener("focus", refresh)
    return () => {
      stop()
      clearInterval(interval)
      clearTimeout(timer)
      window.removeEventListener("focus", refresh)
    }
  }, [project])

  useEffect(() => {
    let stale = false
    setBusy(true)
    void readInbox(project).then((snapshot) => {
      if (stale) return
      setDocuments(snapshot)
      setLoadedTicket(focus?.requestId)
      setError(false)
    }, () => {
      if (!stale) setError(true)
    }).finally(() => { if (!stale) setBusy(false) })
    return () => { stale = true }
  }, [project, version, dataVersion, focus?.requestId])

  useEffect(() => { setLimit(increment) }, [filter, folder, query])
  const folders = useMemo(() => inboxFolders(documents), [documents])
  const rows = useMemo(() => makeInbox(documents, tasks, paused), [documents, tasks, paused])
  const groups = useMemo(() => {
    const now = new Date()
    const result = {} as Record<InboxFilter, InboxRow[]>
    const matching = filterInbox(rows, folder, query, "all", now)
    for (const key of filters) result[key] = key === "all" ? matching : filterInbox(matching, "", "", key, now)
    return result
  }, [rows, folder, query, day])
  const phase = error ? "unreadable" : loadedTicket === focus?.requestId ? "loaded" : "loading"
  const displayed = visibleInbox(rows, groups[filter], focus, phase)
  const selected = focus && displayed.length > 0 ? focus.requestId : null
  useEffect(() => {
    if (!selected) return
    setExpanded(undefined)
    focusedRow.current?.focus()
    focusedRow.current?.scrollIntoView({ block: "nearest" })
  }, [selected])
  const dateFormat = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", year: "numeric" })
  const openPath = (path: string) => {
    if (useWikiStore.getState().project?.id === project.id) open(normalizePath(project.path) + "/" + path)
  }

  return (
    <section lang={language} aria-label={t.title} className="flex h-full flex-col">
      <header className="shrink-0 space-y-4 border-b px-5 pt-5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight"><Inbox className="size-5" />{t.title}</h1>
            <p className="mt-1 text-xs text-muted-foreground">{t.subtitle}</p>
          </div>
          <div className="flex items-center gap-1">
            <WorkspaceLink />
            <Button size="sm" variant="ghost" title={language === "en" ? "Deutsch" : "English"}
              onClick={() => {
                const next = language === "en" ? "de" : "en"
                if (desk) return desk.changeLanguage(next)
                setLanguage(next)
                try { localStorage.setItem(languageKey, next) } catch { /* optional */ }
              }}>{language === "en" ? "DE" : "EN"}</Button>
            <Button size="icon-sm" variant="outline" aria-label={t.refresh} title={t.refresh} disabled={busy}
              onClick={() => setVersion((v) => v + 1)}><RefreshCw className={busy ? "animate-spin" : ""} /></Button>
          </div>
        </div>

        {focus ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
            <span className="text-sm font-medium">{t.focused}</span>
            <Button size="sm" variant="outline" onClick={() => setView("inbox")}>
              <ArrowLeft /> {t.back}
            </Button>
          </div>
        ) : <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-36 flex-1">
              <Search aria-hidden className="absolute top-2 left-2.5 size-4 text-muted-foreground" />
              <Input type="search" className="pl-8" aria-label={t.search} placeholder={t.search}
                value={query} onChange={(e) => setFilters({ query: e.target.value })} />
            </div>
            <select className="h-8 max-w-full rounded-lg border bg-background px-2 text-sm sm:max-w-60"
              aria-label={t.folder} value={folder} onChange={(e) => chooseFolder(e.target.value)}>
              <option value="">{t.folder}</option>
              {folder && !folders.includes(folder) && <option>{folder}</option>}
              {folders.map((name) => <option key={name}>{name}</option>)}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {filters.map((key) => (
              <Button key={key} size="sm" variant={filter === key ? "secondary" : "ghost"}
                aria-pressed={filter === key} onClick={() => setFilters({ filter: key })}>
                {t[key]} <span className="text-xs tabular-nums text-muted-foreground">{groups[key].length}</span>
              </Button>
            ))}
          </div>
        </>}
        {paused && <p role="status" className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
          <PauseCircle className="size-4" /> {summary.blockedOnLlmConfig ? t.noModel : t.paused}
        </p>}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5" aria-busy={busy}>
        {error && <p role="alert" className="py-6 text-sm text-destructive">{t.error}</p>}
        {error && !focus ? null : displayed.length ? (
          <ul className="divide-y" aria-label={t.files}>
            {displayed.slice(0, limit).map((row) => {
              const ready = row.status === "ready"
              const running = ["pending", "processing", "paused"].includes(row.status)
              const Icon = ready ? CheckCircle2 : running ? (row.status === "paused" ? PauseCircle : LoaderCircle) : CircleAlert
              return (
                <li key={row.path} ref={focus ? focusedRow : undefined} tabIndex={focus ? -1 : undefined}
                  className={focus ? "my-4 space-y-3 rounded-lg border-l-4 border-primary bg-muted/40 p-4 outline-none" : "space-y-2 py-4"}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 basis-44">
                      <h2 className="text-sm font-medium wrap-anywhere" title={getFileName(row.path)}>{row.title}</h2>
                      <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">
                        {dateFormat.format(row.addedAt)}{row.folder && " · " + row.folder}
                      </p>
                    </div>
                    <span className={"inline-flex items-center gap-1.5 text-xs font-medium " +
                      (ready ? "text-emerald-700 dark:text-emerald-300" : running ? "text-muted-foreground" : "text-amber-700 dark:text-amber-300")}>
                      <Icon className={"size-3.5 " + (row.status === "processing" ? "animate-spin" : "")} /> {row.status === "unverified" && !error ? t.waiting : t.status[row.status]}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <FolderBookmark path={row.path} />
                    <Button size="sm" variant="outline" onClick={() => openPath(row.path)}><FileText /> {t.pdf}</Button>
                    {row.pages.length === 1 && <Button size="sm" variant="secondary" onClick={() => openPath(row.pages[0])}>
                      <BookOpen /> {t.open}</Button>}
                    <Button size="sm" variant="ghost" aria-expanded={expanded === row.path}
                      onClick={() => setExpanded(expanded === row.path ? undefined : row.path)}>
                      <Search /> {t.related}
                    </Button>
                  </div>
                  {row.pages.length > 1 && <details className="text-sm">
                    <summary className="cursor-pointer text-xs text-muted-foreground">{t.choose} ({row.pages.length})</summary>
                    {row.pages.map((path, i) => <button key={path} className="block w-full py-2 text-left hover:underline"
                      onClick={() => openPath(path)}>{row.pageTitles[i]}
                      <span className="block truncate text-xs text-muted-foreground">{getFileName(path)}</span>
                    </button>)}
                  </details>}
                  {expanded === row.path && <Related project={project} row={row} openPath={openPath} t={t}
                    close={() => setExpanded(undefined)} />}
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-3 py-12 text-center text-sm text-muted-foreground">
            <Inbox className="size-8" />
            <p>{busy ? t.waiting : focus ? t.unavailable : documents.length ? t.empty : t.noFiles}</p>
            {!focus && (folder || query || documents.length) && !busy ? <Button variant="outline" size="sm"
              onClick={() => { setFilters({ filter: "all", query: "" }); chooseFolder("") }}>{t.clear}</Button> : null}
          </div>
        )}
        {!error && displayed.length > limit && <Button variant="outline" className="my-4"
          onClick={() => setLimit(limit + increment)}>{t.more}</Button>}
      </div>
    </section>
  )
}

function Related({ project, row, openPath, t, close }: {
  project: WikiProject; row: InboxRow; openPath: (path: string) => void; t: typeof messages.en; close: () => void
}) {
  const [query, setQuery] = useState(row.title)
  const [submitted, setSubmitted] = useState(row.title)
  const linked = JSON.stringify(row.pages)
  const [results, setResults] = useState<SearchResult[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let stale = false
    setResults(undefined)
    setError(false)
    void searchWiki(project.path, submitted, { keywordOnly: true }).then((list) => {
      if (stale) return
      const pages = new Set<string>(JSON.parse(linked))
      const candidates = list.map((item) => ({ ...item, path: getRelativePath(item.path, project.path) }))
      setResults(candidates.filter(({ path }) => path.startsWith("wiki/") && path.endsWith(".md") &&
        !pages.has(path)).slice(0, 5))
    }, () => { if (!stale) setError(true) })
    return () => { stale = true }
  }, [project.path, submitted, linked])
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs">
      <form className="flex items-center gap-1" onSubmit={(event) => {
        event.preventDefault()
        if (query.trim()) setSubmitted(query.trim())
      }}>
        <Input aria-label={t.relatedQuery} value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button type="submit" variant="outline" size="icon" aria-label={t.relatedQuery}><Search /></Button>
        <Button type="button" variant="ghost" size="icon" aria-label={t.close} onClick={close}><X /></Button>
      </form>
      {error ? <p role="alert">{t.relatedError}</p> : !results ? <p role="status">{t.waiting}</p>
        : results.length ? results.map((item) => <button className="flex w-full items-center gap-2 py-1 text-left hover:underline"
          key={item.path} onClick={() => openPath(item.path)}>
          <ArrowUpRight className="size-3.5 shrink-0" />
          <span className="truncate">{item.title || getFileName(item.path)}</span>
        </button>) : <p>{t.relatedEmpty}</p>}
    </div>
  )
}
