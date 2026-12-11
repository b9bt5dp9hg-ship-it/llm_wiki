# Installed macOS validation

Validated 2026-10-10T01:16:19.090847+02:00.

- Installed `/Applications/LLM Wiki.app`, version 0.6.12, binary SHA-256 `1df9a6e67a0b063952e594e1b5d6a6f5f7803f731f04bbea1645d730230b925b`; local ad-hoc signature verified.
- Five ownership/socket regression tests passed, including twelve concurrent claims. Codex transport/usability: 27 tests; MCP: 41 tests. TypeScript/Vite, MCP build, native macOS release passed.
- Four simultaneous secondary launches returned 0; primary PID unchanged. Minimized window restored. Clean quit and regular application restart passed. Initial post-swap launch stayed at Loading; clean restart resolved it; subsequent regular launch loaded the project normally. No definitive root cause established for that transient first launch.
- Private runtime directory mode 0700; lock/socket 0600. Independent scoped code/security review confirmed atomic ownership and same-UID signaling fixes.
- Codex CLI active, gpt-6-astra, existing ChatGPT login; functional provider test passed before bundle replacement and configuration persisted afterward.
- Ollama service enabled with nomic-embed-text, finite 768-dimension vectors. Page embedding completed and post-install hybrid search returned vector hits.
- Permanently removed legacy com.llmwiki.neuraldev metadata and two hidden /Applications/.LLM-Wiki-before-*-20261006.app bundles plus replaced old live bundle. Wiki content and existing source worktrees retained. Queue helper restored.
- Source commits: f5df9d0 and c9c2cd6. Existing API/watcher baseline patches remain uncommitted and preserved in this isolated worktree.
- Limits: Windows/Linux runtime and cross-UID runtime not tested. MCP npm install reported six existing dependency advisories; no unrelated dependency migration performed. This enforces one instance for the current macOS account/application identity; it is not a machine-wide exclusion across separate OS users.
