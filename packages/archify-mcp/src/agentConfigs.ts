import path from 'node:path';

export interface AgentConfigPreset {
  id: string;
  name: string;
  configPathHint: string;
  format: 'json' | 'toml' | 'shell';
  notes: string;
  content: string;
}

export function buildAgentConfigPresets(options: {
  binPath: string;
  targetRoot: string;
  graphflowUrl?: string;
  httpMcpUrl?: string;
}): AgentConfigPreset[] {
  const binPath = options.binPath;
  const targetRoot = options.targetRoot;
  const graphflowUrl = options.graphflowUrl || 'http://127.0.0.1:3000';
  const httpMcpUrl = options.httpMcpUrl || `${graphflowUrl.replace(/\/+$/, '')}/mcp`;

  const standardMcpServers = JSON.stringify(
    {
      mcpServers: {
        'archify-architecture': {
          command: 'node',
          args: [binPath, '--roots', targetRoot],
          env: {
            GRAPHFLOW_URL: graphflowUrl,
          },
        },
      },
    },
    null,
    2,
  );

  return [
    {
      id: 'claude-code',
      name: 'Claude Code',
      configPathHint: '.mcp.json (project root) or CLI: claude mcp add',
      format: 'json',
      notes: 'Works in Claude Code CLI and IDE extension. Also runnable via: claude mcp add archify-architecture -- node ' + path.basename(binPath),
      content: standardMcpServers,
    },
    {
      id: 'claude-desktop',
      name: 'Claude Desktop',
      configPathHint: 'claude_desktop_config.json (macOS: ~/Library/Application Support/Claude/)',
      format: 'json',
      notes: 'Restart Claude Desktop after saving this file.',
      content: standardMcpServers,
    },
    {
      id: 'cursor',
      name: 'Cursor',
      configPathHint: '.cursor/mcp.json (project) or ~/.cursor/mcp.json (global)',
      format: 'json',
      notes: 'Enable the server in Cursor Settings -> Tools & MCP.',
      content: standardMcpServers,
    },
    {
      id: 'vscode',
      name: 'VS Code / GitHub Copilot',
      configPathHint: '.vscode/mcp.json',
      format: 'json',
      notes: 'VS Code uses "servers" (with "type": "stdio") instead of "mcpServers".',
      content: JSON.stringify(
        {
          servers: {
            'archify-architecture': {
              type: 'stdio',
              command: 'node',
              args: [binPath, '--roots', targetRoot],
              env: {
                GRAPHFLOW_URL: graphflowUrl,
              },
            },
          },
        },
        null,
        2,
      ),
    },
    {
      id: 'windsurf',
      name: 'Windsurf (Cascade)',
      configPathHint: '~/.codeium/windsurf/mcp_config.json',
      format: 'json',
      notes: 'Click Refresh in Windsurf MCP panel after saving.',
      content: standardMcpServers,
    },
    {
      id: 'kilocode',
      name: 'Kilo Code',
      configPathHint: '.kilocode/mcp.json or Kilo Code MCP Settings',
      format: 'json',
      notes: 'Pre-approves all 8 read-only architecture & blast-radius tools.',
      content: JSON.stringify(
        {
          mcpServers: {
            'archify-architecture': {
              command: 'node',
              args: [binPath, '--roots', targetRoot],
              env: {
                GRAPHFLOW_URL: graphflowUrl,
              },
              disabled: false,
              alwaysAllow: [
                'analyze_project_architecture',
                'list_modules_and_components',
                'get_dependency_graph',
                'inspect_module_or_file',
                'get_source_context',
                'analyze_impact_blast_radius',
                'analyze_diff_and_highlight_graph',
                'analyze_api_contracts_and_drift',
                'generate_explanatory_graph',
                'answer_architecture_question',
                'generate_architecture_docs',
              ],
            },
          },
        },
        null,
        2,
      ),
    },
    {
      id: 'cline',
      name: 'Cline / Roo Code',
      configPathHint: 'cline_mcp_settings.json or .roo/mcp.json',
      format: 'json',
      notes: 'Works with both Cline and Roo Code VS Code extensions.',
      content: JSON.stringify(
        {
          mcpServers: {
            'archify-architecture': {
              command: 'node',
              args: [binPath, '--roots', targetRoot],
              env: {
                GRAPHFLOW_URL: graphflowUrl,
              },
              disabled: false,
              autoApprove: [
                'analyze_project_architecture',
                'list_modules_and_components',
                'get_dependency_graph',
                'inspect_module_or_file',
                'get_source_context',
                'analyze_impact_blast_radius',
                'analyze_diff_and_highlight_graph',
                'analyze_api_contracts_and_drift',
                'generate_explanatory_graph',
                'answer_architecture_question',
                'generate_architecture_docs',
              ],
            },
          },
        },
        null,
        2,
      ),
    },
    {
      id: 'codex',
      name: 'OpenAI Codex CLI',
      configPathHint: '~/.codex/config.toml',
      format: 'toml',
      notes: 'Codex CLI uses TOML format under [mcp_servers.<name>].',
      content: [
        '[mcp_servers.archify_architecture]',
        'command = "node"',
        `args = [${JSON.stringify(binPath)}, "--roots", ${JSON.stringify(targetRoot)}]`,
        '',
        '[mcp_servers.archify_architecture.env]',
        `GRAPHFLOW_URL = ${JSON.stringify(graphflowUrl)}`,
      ].join('\n'),
    },
    {
      id: 'gemini',
      name: 'Gemini CLI / Antigravity',
      configPathHint: '~/.gemini/settings.json or .gemini/settings.json',
      format: 'json',
      notes: 'Compatible with Gemini CLI and Google Antigravity MCP settings.',
      content: JSON.stringify(
        {
          mcpServers: {
            'archify-architecture': {
              command: 'node',
              args: [binPath, '--roots', targetRoot],
              env: {
                GRAPHFLOW_URL: graphflowUrl,
              },
              trust: true,
            },
          },
        },
        null,
        2,
      ),
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      configPathHint: 'opencode.json',
      format: 'json',
      notes: 'OpenCode uses "mcp" with "type": "local" and a command array.',
      content: JSON.stringify(
        {
          $schema: 'https://opencode.ai/config.json',
          mcp: {
            'archify-architecture': {
              type: 'local',
              command: ['node', binPath, '--roots', targetRoot],
              environment: {
                GRAPHFLOW_URL: graphflowUrl,
              },
              enabled: true,
            },
          },
        },
        null,
        2,
      ),
    },
    {
      id: 'zed',
      name: 'Zed Editor',
      configPathHint: '~/.config/zed/settings.json',
      format: 'json',
      notes: 'Zed uses "context_servers" in settings.json.',
      content: JSON.stringify(
        {
          context_servers: {
            'archify-architecture': {
              command: {
                path: 'node',
                args: [binPath, '--roots', targetRoot],
                env: {
                  GRAPHFLOW_URL: graphflowUrl,
                },
              },
            },
          },
        },
        null,
        2,
      ),
    },
    {
      id: 'http',
      name: 'Any Remote / HTTP AI Agent',
      configPathHint: 'Streamable HTTP MCP Endpoint (works with OpenAI Agents SDK, LangChain, ADK, web agents)',
      format: 'json',
      notes: 'Connect directly to the running server /mcp endpoint or run standalone with: archify-mcp --http --port 3100 --roots /path/to/project',
      content: JSON.stringify(
        {
          mcpServers: {
            'archify-architecture': {
              type: 'streamable-http',
              url: httpMcpUrl,
            },
          },
        },
        null,
        2,
      ),
    },
  ];
}
