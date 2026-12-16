import { useContext, useEffect, useMemo, useRef, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { ArrowUpRight, BookOpen, ClipboardList, Inbox, LibraryBig, Plus } from "lucide-react"
import { messages } from "@/components/inbox/inbox-labels"
import { Button } from "@/components/ui/button"
import { deskFiles, localDate } from "@/lib/workspace"
import { useReviewStore } from "@/stores/review-store"
import { useWikiStore } from "@/stores/wiki-store"
import { WorkspaceContext } from "./workspace-context"
import { deskLabels } from "./workspace-labels"
import { FolderPanel, FolderNameForm } from "./folder-panel"
import { FileFinder } from "./file-finder"

const shortcuts = [
  ["wiki/index.md", "index"], ["wiki/codex-status.md", "status"],
  ["wiki/codex-worklog.md", "worklog"], ["wiki/log.md", "log"],
] as const

export function WorkspaceHome() {
  const desk = useContext(WorkspaceContext)
  const index = useWikiStore(s => s.projectPathIndex)
  const setView = useWikiStore(s => s.setActiveView)
  const pending = useReviewStore(s => s.items.filter(item => !item.resolved).length)
  const project = desk?.project
  const files = useMemo(() => project && deskFiles(project, index), [project, index])
  const [unavailable, setUnavailable] = useState(false)
  const navigation = useRef(0)
  useEffect(() => {
    setUnavailable(false)
    return () => { navigation.current++ }
  }, [project, desk?.state.active])

  async function open(path: string) {
    const target = files?.get(path)
    if (!project || !target) return
    const request = ++navigation.current
    setUnavailable(false)
    try {
      await invoke("verify_workspace_file", {
        projectId: project.id, projectPath: project.path, relativePath: path,
      })
      const current = useWikiStore.getState()
      if (request !== navigation.current || current.project !== project ||
        current.activeView !== "wiki" || current.selectedFile) return
      if (!current.projectPathIndex.byPath.has(target)) return setUnavailable(true)
      current.openPathInPreview(target)
    } catch {
      if (request === navigation.current) setUnavailable(true)
    }
  }
  const [creating, setCreating] = useState(false)
  const selectedFolder = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const list = selectedFolder.current?.parentElement
    if (!list) return
    const reveal = () => {
      const item = selectedFolder.current
      if (!item) return
      if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop
      const bottom = item.offsetTop + item.offsetHeight
      if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    return () => observer.disconnect()
  }, [desk?.state.active, desk?.state.folders.length])
  const [today, setToday] = useState(() => localDate(new Date()))
  useEffect(() => {
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const update = () => setToday(localDate(new Date()))
    const timer = window.setTimeout(update, +midnight - +now + 50)
    window.addEventListener("focus", update)
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", update) }
  }, [today])
  if (!desk || !files) return null
  const { state, save, language, changeLanguage } = desk
  const t = deskLabels[language]
  const dateFormat = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", year: "numeric" })

  return (
    <section lang={language} aria-label={t.title} className="@container h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-5 @xl:px-7 @xl:py-7">
        <header className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <LibraryBig className="size-7 shrink-0 text-teal-700 dark:text-teal-300" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">{t.title}</p>
                <h1 className="truncate text-2xl font-semibold tracking-tight" title={desk.project.name}>{desk.project.name}</h1>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Button size="sm" variant="outline" onClick={() => setView("inbox")}><Inbox />{messages[language].title}</Button>
              <Button size="sm" variant="ghost" onClick={() => setView("review")}>
                <ClipboardList />{t.review} {pending > 0 && <span className="tabular-nums">{pending}</span>}
              </Button>
              <Button size="sm" variant="ghost" title={language === "en" ? "Deutsch" : "English"}
                onClick={() => changeLanguage(language === "de" ? "en" : "de")}>{language === "en" ? "DE" : "EN"}</Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            {shortcuts.map(([path, label]) => {
              const target = files.get(path)
              return target && <button key={path} type="button" className="flex items-center gap-1.5 hover:underline"
                onClick={() => void open(path)} title={path}>
                <BookOpen className="size-3.5 text-muted-foreground" />{t[label]}<ArrowUpRight className="size-3 opacity-60" />
              </button>
            })}
          </div>
        </header>
        {unavailable && <p role="alert" className="sticky top-0 z-10 rounded-lg border bg-background p-3 text-sm text-destructive">
          {t.unavailable}
        </p>}

        <div className="grid min-w-0 overflow-hidden rounded-xl border @2xl:grid-cols-[minmax(11rem,28%)_minmax(0,1fr)]">
          <aside className="min-w-0 border-b bg-muted/40 p-3 @2xl:border-r @2xl:border-b-0">
            <div className="mb-2 flex items-center justify-between gap-1 pl-2">
              <h2 className="text-sm font-semibold">{t.folders}</h2>
              <Button variant="ghost" size="icon-sm" aria-label={t.create} title={t.create} aria-expanded={creating}
                onClick={() => setCreating(!creating)}><Plus /></Button>
            </div>
            {creating && <FolderNameForm create onClose={() => setCreating(false)} />}
            <div className="relative max-h-40 space-y-1 overflow-y-auto @2xl:max-h-96">
              {state.folders.map((folder, i) => {
                const due = folder.date && folder.date <= today
                return <button key={folder.name} type="button" aria-pressed={i === state.active}
                  ref={i === state.active ? selectedFolder : null}
                  className="block w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted aria-pressed:bg-teal-700/10 aria-pressed:text-teal-900 dark:aria-pressed:text-teal-200"
                  onClick={() => { setCreating(false); save({ ...state, active: i }) }}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium" title={folder.name}>{folder.name}</span>
                    <span className="text-xs tabular-nums opacity-80">{folder.items.length}</span>
                  </span>
                  {folder.date && <span className={due ? "text-xs font-medium text-amber-800 dark:text-amber-300" : "text-xs text-muted-foreground"}>
                    {folder.date === today ? t.today : (due ? t.overdue + " · " : "") + dateFormat.format(new Date(folder.date + "T12:00:00"))}
                  </span>}
                </button>
              })}
            </div>
          </aside>
          <FolderPanel key={state.active + ":" + state.folders.length} files={files} open={open} />
        </div>

        <FileFinder files={files} open={open} />
        <p className="pb-2 text-xs text-muted-foreground">{t.local}</p>
      </div>
    </section>
  )
}
