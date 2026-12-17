import type { WikiState } from "@/stores/wiki-store"

export type NavView = WikiState["activeView"]

/** Chat, everything about the wiki, and the areas of their own: source code and the scanner. */
export const NAV_GROUPS: NavView[][] = [
  ["chat"],
  ["wiki", "inbox", "sources", "search", "graph", "lint", "review"],
  ["code", "scanner"],
]
