/**
 * Shared detection of "the provider refuses to work right now, but will
 * again later" errors: rate limits, usage / weekly / session limits, spent
 * credits and temporary overload. The queues (ingest, dedup) pause and
 * retry later on these instead of burning their retry budget and marking
 * every task as failed.
 *
 * Message sources:
 *   - HTTP providers: 429 / 529, "rate limit", "too many requests",
 *     "quota", "overloaded_error", "credit balance is too low".
 *   - claude CLI (Claude Code subscription): it exits with code 1 and no
 *     stderr and prints the limit text on stdout, which `buildExitError`
 *     passes on verbatim, e.g.
 *     "You've hit your weekly limit · resets Dec 1 at 6pm (Europe/Berlin)
 *      · out of usage credits".
 *
 * The patterns are deliberately phrase-shaped. A bare "limit" or "credit"
 * would also match permanent errors such as "context length limit" and
 * keep an unfixable task paused forever.
 */

/** How long a queue stays paused after a usage-limit error. */
export const USAGE_LIMIT_AUTO_RESUME_MS = 15 * 60 * 1000

// Numbers that follow these words are positions / sizes, not HTTP statuses
// ("Unexpected token in JSON at position 429").
const POSITION_NUMBER =
  /\b(?:position|pos|line|column|col|offset|char|chars|byte|bytes|index|row|size|length)\s*[:=]?\s*\d+/gi

const USAGE_LIMIT_PATTERN = new RegExp(
  [
    // HTTP status: 429 Too Many Requests, 529 Overloaded.
    "\\b(?:429|529)\\b",
    "rate[_\\s-]*limit",
    "too\\s+many\\s+requests",
    "overloaded",
    // "quota", "insufficient_quota", "quota exceeded" — but not "quotation".
    "(?:^|[^a-z])quotas?(?![a-z])",
    // "usage limit", "weekly limit", "5-hour limit", "session limit", ...
    "usage\\s+limit",
    "(?:weekly|daily|monthly|hourly|session|5-hour|five-hour)\\s+limit",
    // "You've hit your weekly limit", "reached your limit".
    "(?:hit|reached)\\s+your\\s+(?:[\\w-]+\\s+){0,2}limit",
    // "out of usage credits", "out of credits", "usage credits".
    "out\\s+of\\s+(?:usage\\s+)?credits",
    "usage\\s+credits",
    // Anthropic API: "Your credit balance is too low to access the API".
    "credit\\s+balance\\s+is\\s+too\\s+low",
  ].join("|"),
  "i",
)

export function isUsageLimitError(message: string): boolean {
  return USAGE_LIMIT_PATTERN.test(message.replace(POSITION_NUMBER, " "))
}
