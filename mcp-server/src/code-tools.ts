import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js"
import type { LlmWikiApiClient } from "./api-client.js"

const SPLIT = "For source code only; use llm_wiki_search for notes, documents and everything else."
const REPO = { type: "string", description: "Repository id or name from llm_wiki_code_repos." }
const SYMBOL = "Node id from llm_wiki_code_search, or an exact symbol name."

const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]) => ({
  name, description: `${description} ${SPLIT}`,
  inputSchema: { type: "object" as const, properties, required, additionalProperties: false },
})

export const CODE_TOOLS = [
  tool("llm_wiki_code_repos", "List the code repositories known to LLM Wiki and the state of their code graphs.", {}, []),
  tool("llm_wiki_code_search", "Find functions, types and files by name or path in the code graphs.", {
    query: { type: "string", description: "Symbol name, part of it, or part of a file path." },
    repo: { ...REPO, description: `${REPO.description} Defaults to all repositories.` },
    top_k: { type: "number", description: "Maximum number of hits, up to 50." },
  }, ["query"]),
  tool("llm_wiki_code_node", "Show where a symbol is and what it calls, imports, contains and is used by.", {
    repo: REPO, id: { type: "string", description: SYMBOL },
  }, ["repo", "id"]),
  tool("llm_wiki_code_path", "Find the shortest connection between two symbols.", {
    repo: REPO,
    from: { type: "string", description: SYMBOL },
    to: { type: "string", description: SYMBOL },
    directed: { type: "boolean", description: "Follow the direction of calls and imports. Defaults to true." },
  }, ["repo", "from", "to"]),
  tool("llm_wiki_code_dependents", "List what depends on a symbol, for judging the effect of a change.", {
    repo: REPO, id: { type: "string", description: SYMBOL },
    depth: { type: "number", description: "Steps to follow, 1 to 3. Defaults to 1." },
  }, ["repo", "id"]),
]

export function isCodeTool(name: string): boolean {
  return CODE_TOOLS.some((known) => known.name === name)
}

export async function callCodeTool(client: LlmWikiApiClient, name: string, args: Record<string, unknown>): Promise<string> {
  const text = (key: string): string => {
    const value = args[key]
    if (typeof value !== "string" || value.trim() === "") throw new McpError(ErrorCode.InvalidParams, `${key} is required`)
    return value
  }
  const number = (key: string) => (typeof args[key] === "number" && Number.isFinite(args[key]) ? args[key] : undefined)
  switch (name) {
    case "llm_wiki_code_repos": return describeRepos(await client.codeRepos())
    case "llm_wiki_code_search":
      return client.codeSearch(text("query"), { repo: args.repo === undefined ? undefined : text("repo"), topK: number("top_k") })
    case "llm_wiki_code_node": return client.codeQuery(text("repo"), "node", { id: text("id") })
    case "llm_wiki_code_path":
      return client.codeQuery(text("repo"), "path", {
        from: text("from"), to: text("to"), directed: typeof args.directed === "boolean" ? args.directed : undefined,
      })
    case "llm_wiki_code_dependents": return client.codeQuery(text("repo"), "dependents", { id: text("id"), depth: number("depth") })
    default: throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`)
  }
}

function describeRepos(repos: Record<string, unknown>[]): string {
  if (repos.length === 0) return "No code repositories yet. Add one in the Code area of the LLM Wiki app."
  return repos.map((repo) => {
    const commit = typeof repo.builtAtCommit === "string" ? ` of commit ${repo.builtAtCommit.slice(0, 8)}` : ""
    const age = repo.fresh === true ? ", up to date" : repo.fresh === false ? ", older than the repository" : ""
    const state = repo.exists !== true ? "folder not found"
      : repo.hasGraph !== true ? "no code graph yet"
        : `graph${commit}${age}${repo.loadError ? ", newest file unreadable" : ""}`
    return `- ${String(repo.name)} (id: ${String(repo.id)}): ${state}`
  }).join("\n")
}
