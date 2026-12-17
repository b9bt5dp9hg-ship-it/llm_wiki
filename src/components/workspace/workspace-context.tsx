import { createContext, useContext, useState, type ReactNode } from "react"
import { Bookmark, BookmarkCheck, PanelsTopLeft } from "lucide-react"
import { inboxLanguage, languageKey, type InboxLanguage } from "@/components/inbox/inbox-labels"
import { Button } from "@/components/ui/button"
import { createWorkspace, parseWorkspace, toggleFile, updateFolder, workspaceKey, workspacePath, type FolderSearch, type Workspace } from "@/lib/workspace"
import { previewHasUnsavedEdits } from "@/lib/preview-file-session"
import { getFileName } from "@/lib/path-utils"
import { useWikiStore } from "@/stores/wiki-store"
import { useAppDialog } from "@/stores/app-dialog-store"
import type { WikiProject } from "@/types/wiki"
import { deskLabels } from "./workspace-labels"
import { useLocalSetting } from "./use-local-setting"
import { selectFollowUp } from "@/lib/follow-ups"

type Finder = FolderSearch & { limit: number; browse?: boolean }

function initialFinder(state: Workspace): Finder {
  const search = state.folders[state.active].search
  return { query: search?.query ?? "", kind: search?.kind ?? "all", limit: 15 }
}

type Desk = {
  project: WikiProject
  state: Workspace
  save: (state: Workspace, options?: { keepDraft: boolean }) => boolean
  language: InboxLanguage
  changeLanguage: (language: InboxLanguage) => void
  finder: Finder
  setFinder: (value: Finder) => void
}

export const WorkspaceContext = createContext<Desk | null>(null)

export function WorkspaceProvider({ project, children }: { project: WikiProject; children: ReactNode }) {
  // Only the opening request may choose the initial folder. Later store
  // updates must not steal focus or reset a search the user has edited.
  const [followUp] = useState(() => useWikiStore.getState().projectFollowUp)
  const [language, setLanguage] = useState(inboxLanguage)
  const t = deskLabels[language]
  const { value: state, save: persist, error } = useLocalSetting(workspaceKey(project), createWorkspace(t.initial), data => {
    const stored = parseWorkspace(data)
    return followUp ? selectFollowUp(stored, project, followUp) ?? stored : stored
  })
  const [changed, setChanged] = useState(() => !!followUp && !selectFollowUp(state, project, followUp))
  const [finder, setFinder] = useState(() => initialFinder(state))
  const save: Desk["save"] = (next, options) => {
    if (!persist(next, options)) return false
    setChanged(false)
    if (next.active !== state.active || next.folders.length !== state.folders.length) setFinder(initialFinder(next))
    return true
  }
  function changeLanguage(next: InboxLanguage) {
    setLanguage(next)
    try { localStorage.setItem(languageKey, next) } catch { /* Optional display preference. */ }
  }

  return (
    <WorkspaceContext.Provider value={{ project, state, save, language, changeLanguage, finder, setFinder }}>
      {error && <p role="alert" className="shrink-0 border-b px-4 py-2 text-sm text-destructive">{t.unsaved}</p>}
      {changed && !error && <p role="status" className="shrink-0 border-b px-4 py-2 text-sm">{t.changedDate}</p>}
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </WorkspaceContext.Provider>
  )
}

export function FolderBookmark({ path }: { path: string }) {
  const desk = useContext(WorkspaceContext)
  if (!desk) return null
  const relative = workspacePath(desk.project, path)
  if (!relative) return null
  const { language, state, save } = desk
  const t = deskLabels[language]
  const folder = state.folders[state.active]
  const active = folder.items.some(item => item.path === relative)
  const label = (active ? t.remove : t.add) + " · " + folder.name + " · " + getFileName(relative)
  return (
    <Button size="icon-sm" variant={active ? "secondary" : "ghost"}
      aria-label={label} title={label} aria-pressed={active}
      onClick={() => save(updateFolder(state, toggleFile(folder, relative)))}>
      {active ? <BookmarkCheck className="text-teal-700 dark:text-teal-300" /> : <Bookmark />}
    </Button>
  )
}

export function WorkspaceLink() {
  const desk = useContext(WorkspaceContext)
  const dialog = useAppDialog()
  if (!desk) return null
  const t = deskLabels[desk.language]
  const folder = desk.state.folders[desk.state.active]
  const label = t.home + " · " + folder.name
  return (
    <Button variant="ghost" size="sm" className="max-w-40" aria-label={label} title={label}
      onClick={() => {
        if (previewHasUnsavedEdits()) {
          void dialog.alert({ message: t.busy })
          return
        }
        const wiki = useWikiStore.getState()
        wiki.setActiveView("wiki")
        wiki.closePreview()
      }}>
      <PanelsTopLeft className="shrink-0" />
      <span className="truncate">{folder.name}</span>
    </Button>
  )
}
