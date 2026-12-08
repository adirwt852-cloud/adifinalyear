# Universal AI Agent Guide (GraphFlow + Archify MCP)

This repository includes a **read-only Model Context Protocol (MCP) server** (`packages/archify-mcp`) that works with **all MCP-compatible AI coding agents** — including Claude Code, Claude Desktop, Cursor, VS Code Copilot, Windsurf, Kilo Code, Cline, Roo Code, OpenAI Codex CLI, Gemini CLI / Antigravity, OpenCode, Zed, and Streamable HTTP agents.

## Available MCP Tools
1. `analyze_project_architecture` — High-level modules, layers, hotspots, and findings.
2. `list_modules_and_components` — Filter modules, files, React components, API routes, or DB queries.
3. `get_dependency_graph` — Export module/file/full-stack graphs in Mermaid, Archify IR, or JSON.
4. `inspect_module_or_file` — Inspect incoming/outgoing dependencies and symbols for any module or file.
5. `get_source_context` — Read bounded, secret-redacted source code snippets.
6. `analyze_impact_blast_radius` — Simulate what breaks vs stays safe if a route/component/service/DB/file changes, returning a color-highlighted Mermaid graph + Archify IR + plain-English explanation.
7. `analyze_diff_and_highlight_graph` — Compare Git/GitHub/local edits, highlight Added/Deleted/Modified/Impacted nodes on a graph, and explain changes in plain English.
8. `analyze_api_contracts_and_drift` — Detect frontend-to-backend route/field mismatches and dynamic calls with a highlighted contract graph.
9. `generate_explanatory_graph` — Generate an all-in-one visual Mermaid diagram + plain-English explanation for overview, blast radius, diff, or API contracts.
10. `answer_architecture_question` — Investigate architecture questions grounded in AST evidence.
11. `generate_architecture_docs` — Generate Markdown + Mermaid architecture documentation.

## Quick Connect (Any Agent)
- **Local stdio (all desktop/IDE/CLI agents):**
  `node packages/archify-mcp/bin/archify-mcp.mjs --roots /path/to/your/project`
- **Streamable HTTP (remote/web/SDK agents):**
  - When GraphFlow server is running: `http://127.0.0.1:3000/mcp`
  - Standalone HTTP MCP server: `node packages/archify-mcp/bin/archify-mcp.mjs --http --port 3100 --roots /path/to/your/project`
- **Print ready-to-paste config for your agent:**
  `node packages/archify-mcp/bin/archify-mcp.mjs --print-config <agent|all>`
