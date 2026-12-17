import type { WikiState } from "@/stores/wiki-store"

export type NavView = WikiState["activeView"]

/** Chat, everything about the wiki, and source code as an area of its own. */
export const NAV_GROUPS: NavView[][] = [
  ["chat"],
  ["wiki", "inbox", "sources", "search", "graph", "lint", "review"],
  ["code"],
]
