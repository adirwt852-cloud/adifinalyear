# archify-mcp — Universal Architecture MCP Server for All AI Agents

A **read-only Model Context Protocol (MCP)** server that gives **any AI coding agent** instant, AST-grounded understanding of your codebase: dependency graphs, architectural layers, API routes, DB access points, and blast-radius impact analysis.

Supports both **stdio** (local IDEs & CLI agents) and **Streamable HTTP** (`--http`, `/mcp`) transports.

## Supported AI Agents
- **Claude Code** (`.mcp.json` / `claude mcp add`)
- **Claude Desktop** (`claude_desktop_config.json`)
- **Cursor** (`.cursor/mcp.json`)
- **VS Code / GitHub Copilot** (`.vscode/mcp.json`)
- **Windsurf** (`~/.codeium/windsurf/mcp_config.json`)
- **Kilo Code** (`.kilocode/mcp.json`)
- **Cline & Roo Code** (`cline_mcp_settings.json` / `.roo/mcp.json`)
- **OpenAI Codex CLI** (`~/.codex/config.toml`)
- **Gemini CLI / Antigravity** (`~/.gemini/settings.json`)
- **OpenCode** (`opencode.json`)
- **Zed Editor** (`settings.json` `context_servers`)
- **Remote / Web / SDK Agents** (Streamable HTTP at `/mcp`)

Ready-to-use templates for all of these are in `packages/archify-mcp/examples/`.

## Quick Config Generator

List all supported agent IDs:
```bash
node packages/archify-mcp/bin/archify-mcp.mjs --list-agents
```

Print a ready-to-paste config for any agent with your exact paths:
```bash
node packages/archify-mcp/bin/archify-mcp.mjs --print-config vscode --roots /path/to/your/project
node packages/archify-mcp/bin/archify-mcp.mjs --print-config codex --roots /path/to/your/project
node packages/archify-mcp/bin/archify-mcp.mjs --print-config all --roots /path/to/your/project
```

## Standalone Streamable HTTP Mode
```bash
node packages/archify-mcp/bin/archify-mcp.mjs --http --port 3100 --roots /path/to/your/project
# Endpoint: http://127.0.0.1:3100/mcp
```
Or if the GraphFlow web app is already running on port `3000`, connect any HTTP MCP client directly to `http://127.0.0.1:3000/mcp`.
