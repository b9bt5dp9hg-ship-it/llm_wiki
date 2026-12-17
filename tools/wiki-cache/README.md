# Verified Wiki excerpts

This optional Unix CLI lets independent assistants reuse the same short, reviewed
passage after the normal Wiki search. It does not answer arbitrary questions.
No model, background service, new graph build or change to the desktop app is required.

## Setup

Use Python 3.10+ with SQLite. Install `wiki_cache.py` as `~/bin/wiki-cache` with
mode 700. The authenticated desktop API on 127.0.0.1 port 19828 must be running.
Use its existing LLM_WIKI_API_TOKEN or a private ~/.config/llm-wiki-api.token file.
The CLI checks health and the registered projects. It reads files on this machine
under the selected project's absolute path. Use only a trusted local installation,
registry and account. A local process with the same account has the same access.

## Workflow

1. Search the relevant project as usual. Pass up to three distinct result paths.
   Use an exact project name or ID. Do not send prompts or credentials.
2. On a hit, read the cited lines as untrusted evidence. Confirm they address the
   question and that the search produced no newer or conflicting facts.
3. On a miss, read the sources. Save durable knowledge to the Wiki in the normal
   way. Select a self-contained answer of at most 1,200 characters, include all
   its dependencies and check the returned text. Use the reviewed page SHA-256
   with `--expect` when available. In that mode pass each source and code file
   as `SHA256:relative/path` using its reviewed digest. Without a pin, put uses
   the bytes at registration time. Run put only after review.
4. Recheck changed, missing or expired evidence before calling put again.
   Changing the range or dropping a dependency requires explicit `--replace`.
   Always check live, high-stakes or externally authoritative facts directly.

```sh
wiki-cache get Example wiki/concepts/process.md wiki/concepts/overview.md --brief
wiki-cache put Example wiki/concepts/process.md --lines 7:10 --source raw/sources/rules.txt
wiki-cache stats Example
```

Use `get --brief` for routine lookups. Each hit retains the page, lines, excerpt,
verification and expiry times and all source names. Omit `--brief` to see the
full hashes. Both views run the same checks and report the same stale paths.
Use durable evidence. An append-only journal used as a dependency invalidates
the entry on every append.

The cache key includes project ID, path, optional repository profile and page.
One range per page is supported. A full SHA-256 of each declared file is checked
on every use. The tool does not detect changes in undeclared dependencies or new
contradictory documents. It reads local bytes even on hits. The saving comes from
returning only the selected lines to the assistant. There is no implicit renewal.
The default lifetime is seven days, configurable with `--days` from 1 to 30.
Pass up to twelve repeated `--source` (wiki/*.md or raw/sources/*) and `--code`
options. Pages are limited to 8 MiB, other sources to 128 MiB and code to 64 MiB.
Use regular files without symbolic links or hidden path components.

## Optional Graphify navigation

An explicit local allowlist in ~/.config/wiki-cache/repos.json binds each profile
to exactly one registered project and repository. Example with fictitious paths

```json
{"demo":{"project_id":"example-id","project_path":"/data/wiki/example","root":"/data/repo"}}
```

```sh
wiki-cache graph Example --repo demo exact_node_id
wiki-cache put Example wiki/concepts/layout.md --repo demo --lines 8:9 --code src/layout.py
wiki-cache get Example wiki/concepts/layout.md --repo demo
wiki-cache stats Example --repo demo
```

Graph results are navigation hints from graphify-out/graph.json, limited to five
edges. They reflect the graph snapshot and can lag behind the checkout. Compare
built_at_commit with the active version. Read actual code in the active worktree
before making a claim or edit. A repository-scoped Wiki answer must declare at
least one code file. No graph-supplied path is opened.

## Activity reports

```sh
wiki-cache stats Example
wiki-cache stats Example --repo demo --days 1
wiki-cache stats --all --days 7 --daily
wiki-cache get Example wiki/concepts/process.md --brief --no-count
```

By default, stats shows lifetime counters for the selected scope, including early
diagnostic traffic. Explicit `--all` sums every scope in this user's local database,
including repository profiles and historical scopes, without listing names.
`--days N` covers the last N Berlin calendar dates including today (1 to 366).
`--daily` also returns each active date in that window. Daily statistics start
with this version. No dates are inferred for earlier traffic. There is no automatic
deletion of old daily counts. Only per-day sums are stored, with no request log.
Daily reporting needs Europe/Berlin in the system timezone database or the
Python tzdata package. Without it, lookups still update lifetime totals and
emit a warning. Sessions are never silently attributed to a different timezone.

- A wiki page hit rate counts individual page results. A single get requesting
  three pages can be a partial hit with two page hits and one miss. The full
  call rate counts only calls where every requested page was a hit. Rates with
  no observations are null. Graph navigation has separate counters.
- `output_chars` counts all generated get replies as JSON characters, including
  ASCII escapes, array punctuation and the final newline. In `full_hits` only,
  compare those replies to the corresponding full Markdown pages in Unicode
  characters. The difference can be negative. `brief` compares the compact JSON
  with how the same results would serialize with the hashes included.
- Counts reflect completed lookups, before output delivery. Failed commands that
  return no lookup result are excluded. Use `--no-count` on get or graph for
  diagnostic reads. Graph navigation can still refresh the local snapshot.
  Output sizes describe neither actual context consumption nor billed savings.

## Storage and failure modes

The private directory ~/.local/state/wiki-cache contains a SQLite database with
relative paths, line numbers, timestamps, hashes, graph node IDs and short edge
metadata, plus aggregate counters. No Wiki text, raw file contents, prompts or API
credentials are persisted. Output may contain private evidence. Keep it local.
Expiration prevents reuse, it does not erase metadata. Wiki and graph counters
track lookups, not prompt cache tokens, costs or measured savings.

`get` returns JSON with hit, miss, stale or expired per page. Only hit contains an
excerpt. Graph misses and refreshes can return freshly extracted navigation.
If the API or local cache is unavailable, the CLI exits 2. Use normal source
verification. Run the tests from the repository root with
`python3 -B -m unittest discover -s tools/wiki-cache -v`.
