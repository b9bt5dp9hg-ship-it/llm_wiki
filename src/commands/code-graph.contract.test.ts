import { readFileSync } from "node:fs"
import { expect, it, vi } from "vitest"

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }))
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }))

import { CODE_COMMANDS } from "./code-graph"

const lib = readFileSync("src-tauri/src/lib.rs", "utf8")
const native = readFileSync("src-tauri/src/commands/code_graph.rs", "utf8")

it("lists thirteen commands", () => expect(CODE_COMMANDS).toHaveLength(13))
it.each(CODE_COMMANDS)("registers %s in the Tauri handler", (name) => {
  expect(lib).toContain(`commands::code_graph::${name},`)
  expect(native).toMatch(new RegExp(`#\\[tauri::command\\]\\npub async fn ${name}\\(`))
})
