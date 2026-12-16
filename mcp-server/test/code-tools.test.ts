import assert from "node:assert/strict"
import { test } from "node:test"
import { LlmWikiApiClient } from "../src/api-client.js"
import { CODE_TOOLS, callCodeTool, isCodeTool } from "../src/code-tools.js"

type Call = { url: string; init?: RequestInit }

function clientAnswering(body: unknown, status = 200): { client: LlmWikiApiClient; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(url), init })
    return new Response(JSON.stringify(body), { status })
  }
  return { client: new LlmWikiApiClient({ baseUrl: "http://localhost:19828", fetchImpl }), calls }
}

test("offers five code tools that name the split between code and wiki", () => {
  assert.deepEqual(CODE_TOOLS.map((tool) => tool.name), [
    "llm_wiki_code_repos", "llm_wiki_code_search", "llm_wiki_code_node", "llm_wiki_code_path", "llm_wiki_code_dependents",
  ])
  assert.ok(CODE_TOOLS.every((tool) => tool.description.includes("llm_wiki_search")))
  assert.ok(isCodeTool("llm_wiki_code_path") && !isCodeTool("llm_wiki_search"))
})

test("searches through the app API", async () => {
  const { client, calls } = clientAnswering({ ok: true, text: "- verifyPurchase [code] server/verify.ts:3", results: [] })
  const text = await callCodeTool(client, "llm_wiki_code_search", { query: "verify", repo: "one", top_k: 5 })
  assert.equal(text, "- verifyPurchase [code] server/verify.ts:3")
  assert.equal(calls[0]?.url, "http://localhost:19828/api/v1/code/search")
  assert.equal(calls[0]?.init?.method, "POST")
  assert.equal(calls[0]?.init?.body, JSON.stringify({ query: "verify", repo: "one", topK: 5 }))
})

test("addresses one repository by encoded name", async () => {
  const { client, calls } = clientAnswering({ ok: true, text: "main → update" })
  await callCodeTool(client, "llm_wiki_code_path", { repo: "My App", from: "main", to: "update" })
  await callCodeTool(client, "llm_wiki_code_node", { repo: "one", id: "main" })
  await callCodeTool(client, "llm_wiki_code_dependents", { repo: "one", id: "main", depth: 2 })
  assert.deepEqual(calls.map((call) => call.url.split("/api/v1")[1]), ["/code/My%20App/path", "/code/one/node", "/code/one/dependents"])
  assert.equal(calls[2]?.init?.body, JSON.stringify({ id: "main", depth: 2 }))
})

test("lists repositories with the state of their graph", async () => {
  const { client, calls } = clientAnswering({ ok: true, repos: [
    { id: "one", name: "One", exists: true, hasGraph: true, fresh: false, builtAtCommit: "0123456789abcdef" },
    { id: "two", name: "Two", exists: true, hasGraph: false, fresh: null, builtAtCommit: null },
    { id: "gone", name: "Gone", exists: false, hasGraph: false, fresh: null },
  ] })
  const lines = (await callCodeTool(client, "llm_wiki_code_repos", {})).split("\n")
  assert.equal(calls[0]?.url, "http://localhost:19828/api/v1/code")
  assert.deepEqual(lines, [
    "- One (id: one): graph of commit 01234567, older than the repository",
    "- Two (id: two): no code graph yet",
    "- Gone (id: gone): folder not found",
  ])
  assert.match(await callCodeTool(clientAnswering({ ok: true, repos: [] }).client, "llm_wiki_code_repos", {}), /No code repositories/)
})

test("passes candidates of an ambiguous name on", async () => {
  const { client } = clientAnswering({ ok: false, error: "\"update\" is ambiguous\n- update id=a\n- update id=b", candidates: [] }, 409)
  await assert.rejects(callCodeTool(client, "llm_wiki_code_node", { repo: "one", id: "update" }), /id=a\n- update id=b/)
})

test("requires its arguments and explains when the app is offline", async () => {
  const { client, calls } = clientAnswering({ ok: true })
  await assert.rejects(callCodeTool(client, "llm_wiki_code_search", { query: " " }), /query is required/)
  assert.equal(calls.length, 0)
  const offline = new LlmWikiApiClient({ fetchImpl: async () => { throw new Error("refused") } })
  await assert.rejects(callCodeTool(offline, "llm_wiki_code_search", { query: "x" }), /LLM Wiki.*desktop app running/)
})
