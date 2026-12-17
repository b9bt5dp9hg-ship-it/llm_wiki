import { useEffect, useState } from "react"
import { Code2 } from "lucide-react"
import { searchCode, type RepoHit } from "@/commands/code-graph"
import { useCodeStore } from "@/stores/code-store"
import { useCodeLabels } from "./code-labels"
import { locationOf } from "./code-view-model"

/** Matches from all code graphs, shown above the wiki results. */
export function CodeHits({ query }: { query: string }) {
  const { t } = useCodeLabels()
  const openNode = useCodeStore((s) => s.openNode)
  const [hits, setHits] = useState<RepoHit[]>([])
  useEffect(() => {
    let stale = false
    setHits([])
    if (query.trim()) {
      searchCode(null, query, 5).then((found) => { if (!stale) setHits(found) }, () => { /* The wiki results stand on their own. */ })
    }
    return () => { stale = true }
  }, [query])
  if (hits.length === 0) return null
  return (
    <section className="shrink-0 border-b px-3 py-3" aria-label={t.codeHits}>
      <h3 className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Code2 aria-hidden className="h-3.5 w-3.5" />{t.codeHits}</h3>
      <ul>
        {hits.map(({ repoId, repoName, node }) => (
          <li key={`${repoId}:${node.id}`}>
            <button type="button" onClick={() => openNode(repoId, node.id)}
              className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
              <span className="max-w-[45%] shrink-0 truncate font-mono text-[13px]">{node.label}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{locationOf(node)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{repoName}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
