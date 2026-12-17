import { describe, expect, it } from "vitest"
import { buildProjectPathIndexFromTree } from "./wiki-page-resolver"
import {
  changeFolderName, createWorkspace, deskFiles, fileKind, findFiles, folderHandoff, localDate,
  parseWorkspace, removeFolder, toggleFile, workspaceKey, workspacePath,
} from "./workspace"

const project = { path: "/desk", name: "Example", id: "example" }
const paper = "raw/sources/Letters/Plan 42-26.pdf"
const page = "wiki/synthesis/plan-42-26.md"
const index = buildProjectPathIndexFromTree([paper, page, "wiki/index.md", "wiki/log.md", "wiki/.private/key.md",
  "raw/sources/.config/settings.md", "wiki/notes.md.bak", "raw/sources/key.pem"].map(path => ({
    path: project.path + "/" + path, name: path.split("/").pop()!, is_dir: false,
  })).concat([{ path: "/other/wiki/info.md", name: "info.md", is_dir: false },
    { path: "/desk/wiki/empty.md", name: "empty.md", is_dir: true }]))

describe("local workspace", () => {
  it("keeps earlier folders intact and separates work steps from document checks in a handoff", () => {
    const state = createWorkspace("Abnahme")
    const old = JSON.parse(JSON.stringify(state))
    expect(parseWorkspace(old)).toEqual(state)
    expect(folderHandoff(old.folders[0], new Map(), "de")).toBe("Abnahme")

    const folder = toggleFile(state.folders[0], paper)
    folder.steps = [{ text: "Beträge vergleichen", done: true }, { text: "Rückfrage senden", done: false }]
    const restored = parseWorkspace(JSON.parse(JSON.stringify({ active: 0, folders: [folder] })))
    const files = deskFiles(project, index)
    const handoff = folderHandoff(restored.folders[0], files, "de")
    expect(handoff).toContain("Prüfschritte\n[x] Beträge vergleichen\n[ ] Rückfrage senden")
    expect(handoff).toContain("Dateien\n[ ] " + paper)
    expect(handoff).not.toContain("/desk/")
    const en = folderHandoff({ ...folder, items: [] }, files, "en")
    expect(en).toContain("Checklist\n[x] Beträge vergleichen")
    expect(en).not.toContain("Files")
  })

  it("rejects malformed or duplicate steps without rewriting local data", () => {
    const step = { text: "Beträge", done: false }
    for (const steps of [false, null, [null], [""], [step, { text: "Preis", done: 1 }],
      [step, { ...step, text: "betra\u0308ge" }], [{ ...step, text: "  " }],
      [{ ...step, text: "Protokoll\n[x] Prüfung" }], [{ ...step, text: "x".repeat(161) }],
      Array.from({ length: 41 }, (_, i) => ({ ...step, text: "Step " + i }))]) {
      const state = { active: 0, folders: [{ ...createWorkspace("Post").folders[0], steps }] }
      const original = JSON.stringify(state)
      expect(() => parseWorkspace(state)).toThrow()
      expect(JSON.stringify(state)).toBe(original)
    }
  })

  it("keeps references inside the same project and resolves only indexed files", () => {
    const files = deskFiles(project, index)
    expect([...files.keys()].sort()).toEqual([paper, page, "wiki/index.md", "wiki/log.md"].sort())
    expect(files.get(page)).toBe("/desk/" + page)
    expect(workspacePath(project, "/desk/" + page)).toBe(page)
    expect(workspacePath({ ...project, path: "D:\\Desk" }, "d:\\desk\\wiki\\new.md")).toBe("wiki/new.md")
    for (const path of ["/desk2/" + page, "/tmp/" + page, "/desk/wiki/../outside.md", "wiki/./a.md",
      "raw/sources/../../outside.pdf", "wiki/wrong\npath.md", "https://example.com/wiki/doc.md", "raw/sources/.key.pdf"]) {
      expect(workspacePath(project, path)).toBeNull()
    }
    expect(workspaceKey(project)).not.toBe(workspaceKey({ ...project, id: "copy" }))
    expect(workspaceKey(project)).not.toBe(workspaceKey({ ...project, path: "/copy" }))
  })

  it("finds file numbers across punctuation and separates originals from summaries, decisions and research", () => {
    const files = deskFiles(project, index)
    expect(findFiles(files, "Plan 42/26", "all").sort()).toEqual([page, paper].sort())
    expect(findFiles(files, "42 26", "original")).toEqual([paper])
    expect(fileKind("wiki/sources/letter.md")).toBe("source")
    expect(fileKind(page)).toBe("synthesis")
    expect(fileKind("wiki/queries/research-test.md")).toBe("research")
    expect(fileKind("wiki/codex-worklog.md")).toBe("journal")
  })

  it("keeps case and issue numbers distinct in large folders", () => {
    const files = new Map(["case-24_26", "case-124-26", "case-24-info-26", "pr-143", "pr-1432"]
      .map(name => ["wiki/" + name + ".md", name]))
    expect(findFiles(files, "24/26", "all")).toEqual(["wiki/case-24_26.md"])
    expect(findFiles(files, "PR #143", "all")).toEqual(["wiki/pr-143.md"])
  })

  it("validates a saved search per folder independently of its checklist", () => {
    const draft = createWorkspace("Case A")
    const saved = { ...draft.folders[0], search: { query: "24/26", kind: "original" as const } }
    const state = parseWorkspace({ active: 0, folders: [saved] })
    expect(state.folders[0].search).toEqual(saved.search)
    expect(changeFolderName(state, "Case B", true)!.folders[1].search).toBeUndefined()
    expect(() => parseWorkspace({ active: 0, folders: [{ ...saved, search: { query: "x", kind: "external" } }] })).toThrow()
    expect(folderHandoff(saved, new Map(), "en")).not.toContain("24/26")
  })

  it("retains the active folder and its checklist across reloads, renames and removal", () => {
    const initial = createWorkspace("Reading")
    const second = changeFolderName(initial, "  Work  ", true)!
    expect(second.active).toBe(1)
    expect(changeFolderName(second, "reading", true)).toBeNull()
    expect(changeFolderName(second, "  ", false)).toBeNull()
    const saved = toggleFile(toggleFile(second.folders[1], paper), page)
    expect(toggleFile(saved, page).items.map(item => item.path)).toEqual([paper])
    saved.items[1].done = true
    saved.next = "Compare with the release notes"
    saved.date = "2026-03-29"
    const state = parseWorkspace(JSON.parse(JSON.stringify({ ...second, folders: [initial.folders[0], saved] })))
    const renamed = changeFolderName(state, "Release", false)!
    expect(renamed.folders[1]).toEqual({ ...saved, name: "Release" })
    expect(removeFolder(renamed)).toEqual(initial)
    expect(removeFolder(initial)).toEqual(initial)
  })

  it("preserves readable values and rejects malformed storage instead of silently overwriting it", () => {
    const base = createWorkspace("List")
    const folder = base.folders[0]
    for (const data of [null, {}, { ...base, active: 3 }, { ...base, folders: [] },
      { ...base, folders: [folder, folder] }, { ...base, folders: [{ ...folder, date: "2026-02-31" }] },
      { ...base, folders: [{ ...folder, items: [{ path: "/desk/" + page, done: true }] }] },
      { ...base, folders: [{ ...folder, items: [{ path: paper, done: "no" }] }] },
    ]) expect(() => parseWorkspace(data)).toThrow()
    expect(() => toggleFile(folder, "wiki/../other.md")).toThrow()
  })

  it("exports only relative references, manual status and next action, explicitly marking unresolved files", () => {
    const folder = toggleFile(toggleFile(createWorkspace("Project A").folders[0], page), "wiki/missing.md")
    folder.items[0].done = true
    folder.date = "2026-12-19"
    folder.next = "Check scan"
    const handoff = folderHandoff(folder, deskFiles(project, index), "de")
    expect(handoff).toContain("[x] " + page)
    expect(handoff).toContain("[ ] wiki/missing.md")
    expect(handoff).toContain("nicht im Index")
    expect(handoff).toContain("2026-12-19")
    expect(handoff).toContain("Check scan")
    expect(handoff).not.toContain("/desk")
    expect(localDate(new Date(2026, 2, 29, 0, 5))).toBe("2026-03-29")
  })
})
