import type { WikiProject } from "@/types/wiki"
import { localFileQuery } from "./local-file-query"
import { localDate, parseWorkspace, workspaceKey, type Workspace } from "./workspace"

export interface FollowUp {
  project: WikiProject
  name: string
  date: string
}

// Only read keys for projects visible in the picker. Do not retain notes,
// document paths, step labels or saved searches in the cross-project view.
export function readFollowUps(projects: readonly WikiProject[], get: (key: string) => string | null) {
  const entries: FollowUp[] = []
  let unavailable = 0
  for (const { id, name, path } of projects) {
    const project = { id, name, path }
    try {
      const raw = get(workspaceKey(project))
      if (raw === null) continue
      const { folders } = parseWorkspace(JSON.parse(raw))
      for (const folder of folders) {
        if (folder.date) entries.push({ project, name: folder.name, date: folder.date })
      }
    } catch { unavailable++ }
  }
  return { entries, unavailable }
}

export function groupFollowUps(entries: readonly FollowUp[], today: string, query: string) {
  const matches = localFileQuery(query)
  const groups: Record<"overdue" | "today" | "upcoming", FollowUp[]> = { overdue: [], today: [], upcoming: [] }
  for (const item of entries) {
    if (!matches(item.project.name, item.name)) continue
    groups[item.date < today ? "overdue" : item.date === today ? "today" : "upcoming"].push(item)
  }
  for (const group of Object.values(groups)) {
    group.sort((a, b) => a.date.localeCompare(b.date) || a.project.name.localeCompare(b.project.name)
      || a.name.localeCompare(b.name))
  }
  return groups
}

// Never use a saved array index. Project identity or the folder may have
// changed between viewing the list and opening the project.
export function selectFollowUp(state: Workspace, project: WikiProject, target: FollowUp): Workspace | null {
  if (workspaceKey(project) !== workspaceKey(target.project) || !target.date) return null
  const active = state.folders.findIndex(f => f.name === target.name && f.date === target.date)
  return active < 0 ? null : { ...state, active }
}

export function calendarDay(now: Date, offset: number) {
  return localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12))
}
