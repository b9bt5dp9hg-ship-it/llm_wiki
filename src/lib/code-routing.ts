import type { FolderProbe, NodeSummary } from "@/commands/code-graph"

/** Source code belongs to the code graph, everything else to the wiki. */
export function routeImportedFolder(probe: FolderProbe): "code" | "wiki" {
  return probe.isCodeRepo ? "code" : "wiki"
}

/** graphify writes functions as `name()` and methods as `.name()`. */
export function plainName(label: string): string {
  return label.trim().replace(/\(\)$/, "").replace(/^\./, "")
}

export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1)
const withoutExtension = (name: string) => name.replace(/(?<=.)\.[^./]+$/, "")

export function wikiMentionQuery(node: NodeSummary): string {
  const inFile = fileName(node.file ?? "")
  const file = withoutExtension(inFile)
  const name = plainName(node.label)
  const symbol = name === inFile ? file : name
  return [...new Set([symbol, file])].filter(Boolean).join(" ")
}

/** Keyword search also returns pages that only share a common word. */
export function mentions<T extends { title: string; snippet: string }>(pages: T[], node: NodeSummary): T[] {
  const name = plainName(node.label).toLowerCase()
  const file = node.file ? fileName(node.file).toLowerCase() : undefined
  return pages.filter((page) => {
    const text = `${page.title}\n${page.snippet}`.toLowerCase()
    return text.includes(name) || (file !== undefined && text.includes(file))
  })
}
