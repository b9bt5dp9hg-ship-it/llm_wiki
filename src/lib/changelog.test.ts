import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { CHANGELOG } from "@/lib/changelog"

function readJson(path: URL): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>
}

describe("release metadata", () => {
  it("uses the same app name and profile for every desktop build", () => {
    const shared = readJson(new URL("../../src-tauri/tauri.conf.json", import.meta.url))
    for (const platform of ["macos", "linux", "windows"]) {
      const overrides = readJson(new URL(`../../src-tauri/tauri.${platform}.conf.json`, import.meta.url))
      expect({ ...shared, ...overrides }).toMatchObject({
        productName: "LLM Wiki",
        identifier: "com.llmwiki.app",
      })
    }
  })

  it.skipIf(process.platform === "win32")("refuses a second Mac install location before touching a bundle", () => {
    const installer = fileURLToPath(new URL("../../scripts/install-macos-app.sh", import.meta.url))
    // Both paths are below a file, so even a regressed installer cannot install anything.
    const run = (dest: string) => spawnSync("/bin/bash", [installer, installer + "/input.app"], {
      encoding: "utf8", env: { PATH: "/usr/bin:/bin", LLMWIKI_DEST: dest },
    })
    const alternate = run(installer + "/other.app")
    expect(alternate.status).toBe(2)
    expect(alternate.stderr).toContain("Only /Applications/LLM Wiki.app")
    expect(run("/Applications/LLM Wiki.app").stderr).toContain("No app at")
  })

  it("keeps app manifests and the latest changelog version aligned", () => {
    const packageJson = readJson(new URL("../../package.json", import.meta.url))
    const tauriConfig = readJson(new URL("../../src-tauri/tauri.conf.json", import.meta.url))
    const cargoToml = readFileSync(
      new URL("../../src-tauri/Cargo.toml", import.meta.url),
      "utf8",
    )
    const cargoVersion = cargoToml.match(/^version\s*=\s*"([^"]+)"/m)?.[1]

    expect(CHANGELOG[0]?.version).toBe(packageJson.version)
    expect(tauriConfig.version).toBe(packageJson.version)
    expect(cargoVersion).toBe(packageJson.version)
  })
})
