import { describe, expect, it } from "vitest"
import { isUsageLimitError } from "@/lib/usage-limit"

describe("isUsageLimitError", () => {
  it("recognises the claude CLI weekly-limit message (incident 2026-11-29)", () => {
    const message =
      "claude CLI exited with code 1 (no stderr). Captured stdout output that LLM Wiki couldn't parse — " +
      "pasting it here so you can see what the CLI actually emitted:\n" +
      "You've hit your weekly limit · resets Dec 1 at 6pm (Europe/Berlin) · out of usage credits"
    expect(isUsageLimitError(message)).toBe(true)
  })

  it.each([
    "You've hit your weekly limit · resets Dec 1 at 6pm (Europe/Berlin)",
    "You've hit your limit",
    "You have hit your 5-hour limit",
    "You've reached your usage limit",
    "weekly limit reached",
    "Session limit reached",
    "out of usage credits",
    "You are out of credits",
    "Your credit balance is too low to access the Anthropic API.",
    "429 usage limit exceeded",
    "429 rate limit exceeded",
    "HTTP 429 Too Many Requests",
    "LLM request failed (429)",
    "rate_limit_error: This request would exceed the rate limit",
    "Rate-limit hit",
    "Too many requests, slow down",
    "529 Overloaded",
    '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}',
    "insufficient_quota: You exceeded your current quota",
    "You exceeded your current quota, please check your plan",
    "Quota exceeded for quota metric",
  ])("treats %j as a usage limit", (message) => {
    expect(isUsageLimitError(message)).toBe(true)
  })

  it.each([
    "File not found",
    "ENOENT: no such file or directory, open 'raw/sources/a.pdf'",
    "Unexpected token < in JSON at position 0",
    "Unexpected token in JSON at position 429",
    "Unexpected end of JSON input at line 529 column 3",
    "This model's maximum context length is 200000 tokens. context length exceeded",
    "prompt is too long: 250000 tokens > 200000 maximum",
    "Ingest produced no output files",
    "Invalid API key",
    "Claude Code CLI is not authenticated.",
    "claude CLI exited with code 2: Unknown flag: --foo",
    "claude CLI exited silently with code 127.",
    "Failed to parse quotation marks in frontmatter",
    "Request timed out after 600 seconds",
    "Page limit of the PDF exceeded the context",
    "Project not found in registry (was it deleted?)",
    "",
  ])("does not treat %j as a usage limit", (message) => {
    expect(isUsageLimitError(message)).toBe(false)
  })
})
