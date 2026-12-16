import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { languageKey } from "@/components/inbox/inbox-labels"
import { useWikiStore } from "@/stores/wiki-store"
import { createWorkspace, workspaceKey } from "@/lib/workspace"
import { WorkspaceProvider, FolderBookmark } from "./workspace-context"
import { WorkspaceHome } from "./workspace-home"

const project = { id: "p", name: "Library", path: "/Shelf/A" }
const saved = new Map<string, string>()
const write = vi.fn()

function renderDesk() {
  return renderToStaticMarkup(
    <WorkspaceProvider project={project}>
      <WorkspaceHome />
      <FolderBookmark path="/Shelf/A/wiki/index.md" />
      <FolderBookmark path="/Shelf/B/wiki/other.md" />
    </WorkspaceProvider>,
  )
}

beforeEach(() => {
  saved.clear()
  saved.set(languageKey, "de")
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: write })
  useWikiStore.getState().setProject(project)
  useWikiStore.getState().setFileTree([{ name: "index.md", path: project.path + "/wiki/index.md", is_dir: false }])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  useWikiStore.setState(useWikiStore.getInitialState())
})

describe("workspace entry points", () => {
  it("restores step progress independently of file count and enables a handoff without files", () => {
    const state = createWorkspace("PR #143")
    state.folders[0].steps = [{ text: "Gerät prüfen", done: true }, { text: "Belege sichern", done: false }]
    saved.set(workspaceKey(project), JSON.stringify(state))
    const html = renderDesk()
    expect(html).toContain("Gerät prüfen")
    expect(html).toContain("Belege sichern")
    expect(html).toContain('aria-label="Prüfschritte"')
    const handoff = html.split("<button").find(part => part.split("</button>")[0].includes("Übergabe kopieren"))
    expect(handoff).toBeDefined()
    expect(handoff).not.toContain("disabled=\"\"")
    expect(write).not.toHaveBeenCalled()
  })

  it("uses the current project's local state, exposes available shortcuts and leaves storage untouched on open", () => {
    const state = createWorkspace("Receipts")
    state.folders[0].next = "Compare totals"
    state.folders[0].items = [{ path: "wiki/old.md", done: false }]
    saved.set(workspaceKey(project), JSON.stringify(state))
    const html = renderDesk()
    expect(html).toContain("Receipts")
    expect(html).toContain("Compare totals")
    expect(html).toContain("Posteingang")
    expect(html).toContain("Index")
    expect(html).toContain("Nicht im Index")
    expect(html).not.toContain("other.md")
    expect(html).not.toContain("/Shelf/")
    expect(write).not.toHaveBeenCalled()
  })

  it("isolates a copied project, offers an English fallback, and alerts on unreadable data", () => {
    saved.set(languageKey, "en")
    saved.set(workspaceKey({ ...project, path: "/Shelf/B" }), JSON.stringify(createWorkspace("Private folder")))
    saved.set(workspaceKey(project), "{")
    const html = renderDesk()
    expect(html).toContain("Workspace")
    expect(html).toContain('role="alert"')
    expect(html).not.toContain("Private folder")
    expect(write).not.toHaveBeenCalled()
  })
})
