// The Code or Scanner area next to the real sidebar; ?area=scanner&state=active|idle|empty|missing,
// ?theme=dark and ?lang=de choose the look. Scanner data is invented (scanner-fixture.ts).
import { mockIPC } from "@tauri-apps/api/mocks"
import ReactDOM from "react-dom/client"
import "@/index.css"
import i18n from "@/i18n"
import { AppDialogHost } from "@/components/app-dialog-host"
import { CodeView } from "@/components/code/code-view"
import { ScannerView } from "@/components/scanner/scanner-view"
import { scannerFixture } from "./scanner-fixture"
import { languageKey } from "@/components/inbox/inbox-labels"
import { IconSidebar } from "@/components/layout/icon-sidebar"
import { useWikiStore } from "@/stores/wiki-store"

const options = new URLSearchParams(location.search)
const scanner = options.get("area") === "scanner"

mockIPC(async (command, args) => {
  if (command === "scanner_overview") return scannerFixture(options.get("state") ?? "idle")
  if (command === "scanner_run") return null
  if (!command.startsWith("code_")) return null
  const response = await fetch(`/invoke/${command}`, { method: "POST", body: JSON.stringify(args ?? {}) })
  const answer = await response.json() as { ok?: unknown; error?: string }
  if (answer.error !== undefined) throw answer.error
  return answer.ok
}, { shouldMockEvents: true })

document.documentElement.classList.toggle("dark", options.get("theme") === "dark")
localStorage.setItem(languageKey, options.get("lang") ?? "en")
void i18n.changeLanguage("en")
useWikiStore.getState().setActiveView(scanner ? "scanner" : "code")

ReactDOM.createRoot(document.getElementById("root")!).render(
  <div className="flex h-screen bg-background text-foreground">
    <IconSidebar onSwitchProject={() => {}} />
    <main className="min-w-0 flex-1 overflow-hidden">{scanner ? <ScannerView /> : <CodeView />}</main>
    <AppDialogHost />
  </div>,
)
