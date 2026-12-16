import { useEffect, useMemo, useState } from "react"
import { CalendarClock, FolderOpen, Plus, Search, Star, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { inboxLanguage } from "@/components/inbox/inbox-labels"
import { useLocalSetting } from "@/components/workspace/use-local-setting"
import { namedIconButtonProps, revealOnHoverOrFocusClass, selectRowProps } from "@/components/list-row-a11y"
import { getRecentProjects, removeFromRecentProjects } from "@/lib/project-store"
import { readProjectRegistry, type ProjectRegistryEntry } from "@/lib/project-identity"
import { filterProjects, missingHistoryPaths, parseFavorites, projectCatalog, projectLocationKey, type ProjectFilter } from "@/lib/project-catalog"
import { fileExists } from "@/commands/fs"
import type { WikiProject } from "@/types/wiki"
import type { FollowUp } from "@/lib/follow-ups"
import { FollowUpList } from "./follow-up-list"
import logo from "@/assets/logo.jpg"

interface WelcomeScreenProps {
  onCreateProject: () => void
  onOpenProject: () => void
  onSelectProject: (project: WikiProject, followUp?: FollowUp) => void
}

export function WelcomeScreen({ onCreateProject, onOpenProject, onSelectProject }: WelcomeScreenProps) {
  const { t } = useTranslation()
  const de = inboxLanguage() === "de"
  const [recents, setRecents] = useState<WikiProject[]>([])
  const [registry, setRegistry] = useState<ProjectRegistryEntry[]>([])
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const [loadError, setLoadError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<ProjectFilter>("recent")
  const [query, setQuery] = useState("")
  const [showFollowUps, setShowFollowUps] = useState(false)
  const favorites = useLocalSetting<string[]>("project-favorites:v1", [], parseFavorites)

  useEffect(() => {
    let current = true
    Promise.allSettled([getRecentProjects(), readProjectRegistry()]).then(([history, projects]) => {
      if (!current) return
      if (history.status === "fulfilled" && Array.isArray(history.value)) {
        setRecents(history.value)
        if (!history.value.length) setFilter("all")
      } else {
        setLoadError(true)
        setFilter("all")
      }
      if (projects.status === "fulfilled") setRegistry(Object.values(projects.value))
      else setLoadError(true)
      setLoading(false)
      if (projects.status === "fulfilled" && history.status === "fulfilled" && Array.isArray(history.value)) {
        void missingHistoryPaths(history.value, Object.values(projects.value), fileExists).then(paths => {
          if (current && paths.size) setMissing(paths)
        })
      }
    })
    return () => { current = false }
  }, [])

  const catalog = useMemo(() => projectCatalog(recents, registry, missing), [recents, registry, missing])
  const matches = filterProjects(catalog, filter, query, favorites.value)
  const labels = {
    recent: de ? "Zuletzt" : t("welcome.recentProjects"),
    favorites: de ? "Favoriten" : "Favorites",
    all: de ? "Alle Projekte" : "All projects",
  }
  const search = de ? "Projekte nach Name oder Pfad suchen" : "Find projects by name or path"

  async function handleRemoveRecent(project: WikiProject) {
    try {
      const row = catalog.find(entry => entry.project === project)
      if (!row?.recentPaths.length) return
      await removeFromRecentProjects(row.recentPaths)
      setRecents(await getRecentProjects())
    } catch { setLoadError(true) }
  }

  return (
    <main className="flex h-full flex-col overflow-y-auto bg-background px-5 py-8">
      <div className="mx-auto my-auto flex w-full max-w-xl flex-col gap-5">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img className="size-10 rounded-xl" src={logo} alt="" />
            <h1 className="text-2xl font-semibold tracking-tight">{t("app.title")}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={onCreateProject}><Plus />{de ? "Neues Projekt" : t("welcome.newProject")}</Button>
            <Button variant="outline" onClick={onOpenProject}>
              <FolderOpen />{de ? "Projekt öffnen" : t("welcome.openProject")}
            </Button>
          </div>
        </header>
        {loadError && <p role="alert" className="text-sm text-destructive">
          {de ? "Projektliste unvollständig. Du kannst einen Ordner direkt öffnen." : "Project list incomplete. You can still open a folder."}
        </p>}
        {favorites.error && <p role="alert" className="text-sm text-destructive">
          {de ? "Favoriten können derzeit nicht gespeichert werden." : "Favorites cannot be saved right now."}
        </p>}
        {!loading && catalog.length > 0 && (showFollowUps ? (
          <FollowUpList catalog={catalog} de={de} onBack={() => setShowFollowUps(false)}
            onOpen={item => onSelectProject(item.project, item)} />
        ) : (
          <section aria-label={labels.all} className="space-y-3">
            <div className="relative">
              <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input type="search" autoFocus aria-label={search} placeholder={search} value={query} className="h-9 pl-9"
                onChange={event => {
                  if (!query && filter === "recent" && event.target.value) setFilter("all")
                  setQuery(event.target.value)
                }}
                onKeyDown={event => {
                  if (event.key === "Escape") setQuery("")
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1) {
                    onSelectProject(matches[0])
                  }
                }} />
            </div>
            <div className="flex flex-wrap gap-1">
              {(["recent", "favorites", "all"] as const).map(key => (
                <Button key={key} size="sm" variant={filter === key ? "secondary" : "ghost"}
                  aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {labels[key]} <span className="tabular-nums text-muted-foreground">
                    {filterProjects(catalog, key, query, favorites.value).length}
                  </span>
                </Button>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setShowFollowUps(true)}>
                <CalendarClock />{de ? "Wiedervorlagen" : "Follow-ups"}
              </Button>
            </div>
            {matches.length ? (
              <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-xl border">
                {matches.map(project => {
                  const key = projectLocationKey(project)
                  const favorite = favorites.value.includes(key)
                  const star = favorite ? (de ? "Aus Favoriten entfernen" : "Unfavorite") : (de ? "Als Favorit merken" : "Favorite")
                  return (
                    <li key={key} className="group flex items-center gap-1 px-2 hover:bg-muted/50">
                      <Button size="icon-sm" variant="ghost" aria-pressed={favorite} title={star}
                        aria-label={star + " · " + project.name}
                        onClick={() => favorites.save(favorite ? favorites.value.filter(id => id !== key)
                          : [...favorites.value, key])}>
                        <Star className={favorite ? "fill-amber-400 text-amber-700 dark:text-amber-400" : "text-muted-foreground"} />
                      </Button>
                      <button {...selectRowProps(false)} onClick={() => onSelectProject(project)}
                        className="min-w-0 flex-1 rounded px-2 py-2.5 text-left">
                        <span className="block truncate text-sm font-medium">{project.name}</span>
                        <span className="block truncate text-xs text-muted-foreground" title={project.path}>{project.path}</span>
                      </button>
                      {filter === "recent" && <button
                        {...namedIconButtonProps(de ? project.name + " aus dem Verlauf entfernen" : t("welcome.removeRecent", { name: project.name }))}
                        onClick={() => void handleRemoveRecent(project)}
                        className={"rounded p-2 text-muted-foreground hover:bg-destructive/10 " + revealOnHoverOrFocusClass}>
                        <X className="size-4" aria-hidden="true" />
                      </button>}
                    </li>
                  )
                })}
              </ul>
            ) : <p role="status" className="rounded-xl border p-5 text-center text-sm text-muted-foreground">
              {filter === "favorites" && !query
                ? (de ? "Markiere Projekte mit dem Stern, um sie hier zu sehen." : "Star a project to see it here.")
                : (de ? "Keine passenden Projekte" : "No matching projects")}
            </p>}
          </section>
        ))}
      </div>
    </main>
  )
}
