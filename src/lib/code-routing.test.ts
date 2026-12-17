import { expect, it } from "vitest"
import type { FolderProbe, NodeSummary } from "@/commands/code-graph"
import { mentions, routeImportedFolder, wikiMentionQuery } from "./code-routing"

const probe = (change: Partial<FolderProbe>): FolderProbe => ({
  isGit: true, codeFiles: 9, totalFiles: 10, hasGraph: false, isCodeRepo: true, ...change,
})
const node = (label: string, file: string | null): NodeSummary => ({
  id: label, label, kind: "code", file, line: 1, community: 0, degree: 0,
})

it("routes code repositories to the code area", () => {
  expect(routeImportedFolder(probe({ isCodeRepo: true }))).toBe("code")
  expect(routeImportedFolder(probe({ isCodeRepo: false }))).toBe("wiki")
})

it("builds a wiki query from a code node", () => {
  expect(wikiMentionQuery(node("verifyPurchase", "server/verify.ts"))).toBe("verifyPurchase verify")
  expect(wikiMentionQuery(node("verifyPurchase()", "server/verify.ts"))).toBe("verifyPurchase verify")
  expect(wikiMentionQuery(node(".save()", "client/Store.swift"))).toBe("save Store")
  expect(wikiMentionQuery(node("server.ts", "server/server.ts"))).toBe("server")
  expect(wikiMentionQuery(node("README", null))).toBe("README")
})

it("keeps only pages that really name the symbol or its file", () => {
  const page = (title: string, snippet: string) => ({ title, snippet })
  const pages = [page("Kauf", "Der Server ruft verifyPurchase() auf"), page("Verify", "to verify a purchase"), page("Dateien", "siehe server/verify.ts")]
  expect(mentions(pages, node("verifyPurchase()", "server/verify.ts")).map((p) => p.title)).toEqual(["Kauf", "Dateien"])
})
