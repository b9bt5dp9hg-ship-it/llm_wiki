import { useEffect, useMemo, useState } from "react"
import { ArrowLeft, ChevronRight, RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToday } from "@/components/workspace/use-today"
import { groupFollowUps, readFollowUps, type FollowUp } from "@/lib/follow-ups"
import { workspaceKey } from "@/lib/workspace"
import type { WikiProject } from "@/types/wiki"

interface Props {
  catalog: readonly { project: WikiProject }[]
  de: boolean
  onBack: () => void
  onOpen: (item: FollowUp) => void
}

export function FollowUpList({ catalog, de, onBack, onOpen }: Props) {
  const today = useToday()
  const [query, setQuery] = useState("")
  const [version, setVersion] = useState(0)
  const { entries, unavailable } = useMemo(() =>
    readFollowUps(catalog.map(row => row.project), key => localStorage.getItem(key)), [catalog, version])
  useEffect(() => {
    const refresh = () => setVersion(v => v + 1)
    window.addEventListener("storage", refresh)
    return () => window.removeEventListener("storage", refresh)
  }, [])

  const groups = groupFollowUps(entries, today, query)
  const results = [...groups.overdue, ...groups.today, ...groups.upcoming]
  const title = de ? "Wiedervorlagen" : "Follow-ups"
  const search = de ? "Projekt, Mappe oder Aktenzeichen suchen" : "Find a project, folder or reference"
  const back = de ? "Zur Projektliste" : "Back to projects"
  const refresh = de ? "Aktualisieren" : "Refresh"
  const labels = de
    ? { overdue: "Überfällig", today: "Heute", upcoming: "Demnächst" }
    : { overdue: "Overdue", today: "Today", upcoming: "Upcoming" }
  const format = new Intl.DateTimeFormat(de ? "de" : "en", { day: "numeric", month: "short", year: "numeric" })
  const paths = new Map<string, number>()
  for (const { project } of catalog) paths.set(project.name, (paths.get(project.name) ?? 0) + 1)

  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft />{back}</Button>
        <Button size="icon-sm" variant="ghost" title={refresh} aria-label={refresh}
          onClick={() => setVersion(v => v + 1)}><RefreshCw /></Button>
      </div>
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">
          {de ? "Manuell gesetzte Termine aus deinen lokalen Arbeitsmappen." : "Dates you set in your local working folders."}
        </p>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
        <Input type="search" autoFocus aria-label={search} placeholder={de ? "Projekt, Mappe, Aktenzeichen" : "Project, folder, reference"}
          value={query} className="h-9 pl-9"
          onChange={event => setQuery(event.target.value)} onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Escape") { if (query) setQuery(""); else onBack() }
            if (event.key === "Enter" && results.length === 1) onOpen(results[0])
          }} />
      </div>
      {unavailable > 0 && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
        {de ? "Nicht alle Arbeitsmappen konnten gelesen werden." : "Some working folders could not be read."}
      </p>}
      {results.length ? (
        <div key={query} className="max-h-[50vh] overflow-y-auto rounded-xl border">
          {(["overdue", "today", "upcoming"] as const).map(group => groups[group].length > 0 && (
            <section key={group} aria-label={labels[group]}>
              <h3 className={"flex items-center gap-2 bg-muted/60 px-3 py-2 text-xs font-medium " +
                (group === "overdue" ? "text-amber-800 dark:text-amber-300" : group === "today" ? "text-teal-800 dark:text-teal-300" : "text-muted-foreground")}>
                {labels[group]} <span className="tabular-nums">{groups[group].length}</span>
              </h3>
              <ul className="divide-y">
                {groups[group].map(item => (
                  <li key={JSON.stringify([workspaceKey(item.project), item.name])}>
                    <button type="button" onClick={() => onOpen(item)}
                      className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium [overflow-wrap:anywhere]">{item.name}</span>
                        <span className="block truncate text-xs text-muted-foreground" title={item.project.path}>
                          {item.project.name}{(paths.get(item.project.name) ?? 0) > 1 && " · " + item.project.path}
                        </span>
                      </span>
                      <time className="text-xs tabular-nums text-muted-foreground" dateTime={item.date}>
                        {format.format(new Date(item.date + "T12:00:00"))}
                      </time>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : <p role="status" className="rounded-xl border p-5 text-center text-sm text-muted-foreground">
        {query.trim()
          ? (de ? "Keine passenden Wiedervorlagen." : "No matching follow-ups.")
          : unavailable
            ? (de ? "Keine Termine in den lesbaren Mappen." : "No dates in the available folders.")
            : (de ? "Wähle in einer Arbeitsmappe ein Datum unter „Wiedervorlage“." : "Set a follow-up date in a working folder.")}
      </p>}
    </section>
  )
}
