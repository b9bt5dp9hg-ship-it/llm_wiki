import { useContext, useDeferredValue, useMemo } from "react"
import { FileText, NotebookPen, Pin, PinOff, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fileKind, fileKinds, findFiles, updateFolder, type DeskFiles } from "@/lib/workspace"
import { getFileName } from "@/lib/path-utils"
import { FolderBookmark, WorkspaceContext } from "./workspace-context"
import { deskLabels } from "./workspace-labels"

export type WorkspaceFiles = { files: DeskFiles; open: (path: string) => void }

interface RowProps {
  path: string
  available: boolean
  open: (path: string) => void
  done?: boolean
  onCheck?: () => void
}

export function FileRow({ path, available, open, done, onCheck }: RowProps) {
  const { language } = useContext(WorkspaceContext)!
  const t = deskLabels[language]
  const kind = fileKind(path)
  const name = getFileName(path)
  const Icon = kind === "original" ? FileText : NotebookPen
  return (
    <li className="flex items-center gap-2 py-1">
      {onCheck ? (
        <input type="checkbox" className="size-4 shrink-0 accent-teal-700" checked={done}
          aria-label={t.check + " · " + name} onChange={onCheck} />
      ) : <Icon className="size-4 shrink-0 text-muted-foreground" />}
      <button type="button" className="min-w-0 flex-1 rounded-md px-1.5 py-1 text-left enabled:hover:bg-muted"
        disabled={!available} onClick={() => open(path)} title={path}>
        <span className="block truncate text-sm font-medium">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {!available && <span className="text-amber-800 dark:text-amber-300">{t.missing} · </span>}
          {t.kinds[kind]} · {path.slice(0, -name.length - 1)}
        </span>
      </button>
      <FolderBookmark path={path} />
    </li>
  )
}

export function FileFinder({ files, open }: WorkspaceFiles) {
  const { language, finder, setFinder, state, save } = useContext(WorkspaceContext)!
  const t = deskLabels[language]
  const { query, kind, limit, browse } = finder
  const saved = state.folders[state.active].search
  const pinned = saved?.query === query.trim() && saved.kind === kind
  const canSave = Boolean(query.trim()) || kind !== "all"
  const deferred = useDeferredValue(query)
  const matches = useMemo(() => !deferred.trim() && kind === "all" && !browse ? null : findFiles(files, deferred, kind),
    [files, deferred, kind, browse])
  return (
    <section className="space-y-3" aria-label={t.search}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{t.search}</h2>
        <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
          {matches && matches.length}
        </span>
        <div className="ml-auto flex flex-wrap gap-1">
          {saved && !pinned && <Button variant="ghost" size="sm" onClick={() => setFinder({ ...saved, limit: 15 })}>
            <Pin />{t.loadSearch}
          </Button>}
          {canSave && <Button variant="ghost" size="sm" aria-pressed={pinned}
            onClick={() => save(updateFolder(state, { search: pinned ? undefined : { query: query.trim(), kind } }))}>
            {pinned ? <><PinOff />{t.forget}</> : <><Pin />{t.remember}</>}
          </Button>}
        </div>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
        <Input type="search" maxLength={200} className="h-9 pr-10 pl-9" placeholder={t.query} aria-label={t.query} value={query}
          onChange={event => setFinder({ kind, query: event.target.value, limit: 15 })} />
        {(query || kind !== "all" || browse) && <Button size="icon-sm" variant="ghost" className="absolute top-1 right-1"
          aria-label={t.clear} title={t.clear} onClick={() => setFinder({ kind: "all", query: "", limit: 15 })}>
          <X />
        </Button>}
      </div>
      <div className="flex flex-wrap gap-1">
        {fileKinds.map(key =>
          <Button size="sm" key={key} variant={key === kind ? "secondary" : "ghost"} aria-pressed={key === kind}
            onClick={() => setFinder({ query, kind: key, limit: 15, browse: true })}>{t.kinds[key]}</Button>)}
      </div>
      {matches && <div aria-busy={deferred !== query}>
        {!matches.length ? <p className="text-sm text-muted-foreground">{t.none}</p> :
          <ul className="divide-y border-y">
            {matches.slice(0, limit).map(path => <FileRow key={path} path={path} available open={open} />)}
          </ul>}
        {matches.length > limit && <Button variant="outline" className="mt-3" size="sm"
          onClick={() => setFinder({ ...finder, limit: limit + 30 })}>{t.more}</Button>}
      </div>}
    </section>
  )
}
