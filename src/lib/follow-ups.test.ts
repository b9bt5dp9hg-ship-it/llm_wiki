import { describe, expect, it, vi } from "vitest"
import { calendarDay, groupFollowUps, readFollowUps, selectFollowUp } from "./follow-ups"
import { createWorkspace, workspaceKey } from "./workspace"

const post = { id: "p", name: "Post", path: "/Shelf/A" }
const copy = { ...post, path: "/Shelf/B" }
const coding = { id: "c", name: "Entwicklung", path: "/Shelf/Code" }

function folder(name: string, date: string) {
  return { name, date, next: "Private note", items: [{ path: "wiki/confidential.md", done: false }],
    steps: [{ text: "Internal step", done: true }], search: { query: "sensitive", kind: "all" as const } }
}

describe("follow-ups across catalog projects", () => {
  it("only requests known project keys and returns the minimum needed to open each dated folder", () => {
    const data = new Map([
      [workspaceKey(post), JSON.stringify({ active: 0, folders: [folder("Inbox", ""), folder("Amt 24/26", "2026-12-10")] })],
      [workspaceKey(copy), JSON.stringify({ active: 0, folders: [folder("Copy only", "2026-12-09")] })],
      [workspaceKey(coding), JSON.stringify({ active: 0, folders: [folder("Build", "2026-12-14")] })],
    ])
    const get = vi.fn((key: string) => data.get(key) ?? null)
    const result = readFollowUps([post, coding], get)
    expect(get.mock.calls).toEqual([[workspaceKey(post)], [workspaceKey(coding)]])
    expect(result).toEqual({ unavailable: 0, entries: [
      { project: post, name: "Amt 24/26", date: "2026-12-10" },
      { project: coding, name: "Build", date: "2026-12-14" },
    ] })
  })

  it("distinguishes no local data from invalid or inaccessible folders without hiding good dates", () => {
    const missing = { ...coding, id: "new", path: "/Shelf/New" }
    const result = readFollowUps([post, copy, missing, coding], key => {
      if (key === workspaceKey(copy)) throw new Error("blocked")
      if (key === workspaceKey(missing)) return null
      if (key === workspaceKey(coding)) return JSON.stringify({ active: 0, folders: [folder("Build", "2027-02-29")] })
      return JSON.stringify({ active: 0, folders: [folder("Post", "2026-12-15")] })
    })
    expect(result.unavailable).toBe(2)
    expect(result.entries.map(item => item.name)).toEqual(["Post"])
  })

  it("sorts calendar groups without mutating state and matches exact file references across project and folder", () => {
    const entries = [
      { project: coding, name: "PR #1143", date: "2026-12-17" },
      { project: post, name: "Amt 24-26", date: "2026-12-14" },
      { project: post, name: "Amt 124-26", date: "2026-12-11" },
      { project: coding, name: "PR #143", date: "2026-12-16" },
    ]
    const today = "2026-12-16"
    expect(groupFollowUps(entries, today, "")).toEqual({
      overdue: [entries[2], entries[1]], today: [entries[3]], upcoming: [entries[0]],
    })
    expect(groupFollowUps(entries, today, "Post 24/26").overdue).toEqual([entries[1]])
    expect(groupFollowUps(entries, today, "Entwicklung #143").upcoming).toEqual([])
    expect(groupFollowUps(entries, today, "Entwicklung #143").today).toEqual([entries[3]])
    expect(entries[0].name).toBe("PR #1143")
  })

  it("rejects replaced projects, changed dates and same-id copies, and survives folder reordering", () => {
    const state = createWorkspace("First")
    const target = { project: post, name: "Amt", date: "2026-12-17" }
    state.folders.push(folder("Other", target.date), folder(target.name, target.date))
    expect(selectFollowUp(state, post, target)?.active).toBe(2)
    expect(state.active).toBe(0)
    expect(selectFollowUp(state, copy, target)).toBeNull()
    expect(selectFollowUp(state, { ...post, id: "replacement" }, target)).toBeNull()
    expect(selectFollowUp(state, post, { ...target, date: "2026-12-18" })).toBeNull()
    expect(selectFollowUp(state, post, { ...target, name: "Removed" })).toBeNull()
  })

  it("uses local days across year changes, leap days and clock changes", () => {
    expect(calendarDay(new Date(2026, 11, 31, 23, 55), 1)).toBe("2027-01-01")
    expect(calendarDay(new Date(2028, 1, 28, 12), 1)).toBe("2028-02-29")
    expect(calendarDay(new Date(2026, 2, 28, 23, 55), 7)).toBe("2026-04-04")
    expect(calendarDay(new Date(2026, 9, 25, 0, 5), 1)).toBe("2026-10-26")
  })
})
