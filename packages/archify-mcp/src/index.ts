import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { buildAgentConfigPresets } from './agentConfigs.js';
import { createArchifyMcpServer } from './server.js';

interface ParsedCli {
  help: boolean;
  roots: string[];
  graphflowUrl?: string;
  disableGraphflow: boolean;
  httpMode: boolean;
  port: number;
  host: string;
  listAgents: boolean;
  printConfigAgent?: string;
}

function parseCliArgs(argv: string[]): ParsedCli {
  const roots: string[] = [];
  let graphflowUrl = process.env.GRAPHFLOW_URL;
  let disableGraphflow = process.env.ARCHIFY_MCP_NO_GRAPHFLOW === '1';
  let help = false;
  let httpMode = false;
  let port = Number(process.env.ARCHIFY_MCP_PORT || 3100);
  let host = process.env.ARCHIFY_MCP_HOST || '127.0.0.1';
  let listAgents = false;
  let printConfigAgent: string | undefined;

  const envRoots = process.env.ARCHIFY_MCP_ALLOWED_ROOTS || process.env.ARCHIFY_MCP_ROOT || '';
  if (envRoots.trim()) {
    for (const part of envRoots.split(',')) {
      if (part.trim()) roots.push(part.trim());
    }
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--http') {
      httpMode = true;
    } else if (arg === '--port') {
      const next = Number(argv[++i]);
      if (!Number.isFinite(next) || next <= 0) throw new Error('--port requires a valid port number.');
      port = next;
    } else if (arg === '--host') {
      const next = argv[++i];
      if (!next) throw new Error('--host requires a hostname or IP.');
      host = next;
    } else if (arg === '--list-agents') {
      listAgents = true;
    } else if (arg === '--print-config') {
      const next = argv[++i];
      if (!next) throw new Error('--print-config requires an agent id (or "all").');
      printConfigAgent = next;
    } else if (arg.startsWith('--print-config=')) {
      printConfigAgent = arg.slice('--print-config='.length);
    } else if (arg === '--root' || arg === '--roots') {
      const next = argv[++i];
      if (!next) throw new Error(`${arg} requires a directory path.`);
      for (const p of next.split(',')) {
        if (p.trim()) roots.push(p.trim());
      }
    } else if (arg.startsWith('--roots=')) {
      for (const p of arg.slice('--roots='.length).split(',')) {
        if (p.trim()) roots.push(p.trim());
      }
    } else if (arg === '--graphflow-url') {
      const next = argv[++i];
      if (!next) throw new Error('--graphflow-url requires a local URL (e.g. http://127.0.0.1:3000).');
      graphflowUrl = next;
    } else if (arg === '--no-graphflow') {
      disableGraphflow = true;
    } else if (!arg.startsWith('-')) {
      roots.push(arg);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    help,
    roots,
    graphflowUrl,
    disableGraphflow,
    httpMode,
    port,
    host,
    listAgents,
    printConfigAgent,
  };
}

function printHelp() {
  process.stderr.write(`archify-mcp — Universal Read-Only Architecture MCP Server (stdio + Streamable HTTP)

Works with ALL MCP-compatible AI agents: Claude Code, Claude Desktop, Cursor,
VS Code Copilot, Windsurf, Kilo Code, Cline, Roo Code, OpenAI Codex CLI,
Gemini CLI / Antigravity, OpenCode, Zed, and HTTP/remote AI agents.

Usage:
  archify-mcp [--roots <dir1,dir2>] [--graphflow-url <local-url>] [--no-graphflow]
  archify-mcp --http [--port 3100] [--host 127.0.0.1] [--roots <dir1,dir2>]
  archify-mcp --list-agents
  archify-mcp --print-config <agent|all> [--roots <dir>]

Options:
  --roots <dirs>          Comma-separated allowed project directories (default: cwd)
  --graphflow-url <url>   Optional local GraphFlow server URL (default: http://127.0.0.1:3000)
  --no-graphflow          Run purely standalone without querying local GraphFlow
  --http                  Start as a Streamable HTTP MCP server at /mcp instead of stdio
  --port <port>           HTTP listen port when --http is enabled (default: 3100)
  --host <host>           HTTP listen host when --http is enabled (default: 127.0.0.1)
  --list-agents           List all supported AI agent config preset IDs
  --print-config <agent>  Print ready-to-paste MCP config for a specific agent or "all"
  -h, --help              Show this help message

Environment Variables:
  ARCHIFY_MCP_ALLOWED_ROOTS   Comma-separated allowed project roots
  GRAPHFLOW_URL               Optional loopback URL for GraphFlow integration
  ARCHIFY_MCP_NO_GRAPHFLOW=1  Disable GraphFlow integration
`);
}

function getBinPath(): string {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(__dirname, '..', 'bin', 'archify-mcp.mjs');
}

async function startHttpServer(options: {
  allowedRoots: string[];
  graphflowUrl?: string;
  disableGraphflow: boolean;
  port: number;
  host: string;
}) {
  const sharedAnalysisCache = new Map<string, any>();

  // Validate roots upfront on boot
  createArchifyMcpServer({
    allowedRoots: options.allowedRoots,
    graphflowUrl: options.graphflowUrl,
    disableGraphflow: options.disableGraphflow,
    analysisCache: sharedAnalysisCache,
  });

  const httpServer = http.createServer(async (req, res) => {
    const reqPath = (req.url || '/').split('?')[0];

    if (reqPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, transport: 'streamable-http', endpoint: '/mcp' }));
      return;
    }

    if (reqPath !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found. Use POST/GET /mcp for Streamable HTTP MCP.' }));
      return;
    }

    try {
      const { server } = createArchifyMcpServer({
        allowedRoots: options.allowedRoots,
        graphflowUrl: options.graphflowUrl,
        disableGraphflow: options.disableGraphflow,
        analysisCache: sharedAnalysisCache,
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });

      res.on('close', () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
      });

      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err: any) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32603, message: err?.message || 'Internal MCP server error' },
            id: null,
          }),
        );
      }
    }
  });

  httpServer.listen(options.port, options.host, () => {
    process.stderr.write(
      `[archify-mcp] Streamable HTTP MCP listening on http://${options.host}:${options.port}/mcp (read-only)\n`,
    );
  });
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.help) {
    printHelp();
    process.exit(0);
  }

  const effectiveRoots = parsed.roots.length > 0 ? parsed.roots : [path.resolve(process.cwd())];
  const presets = buildAgentConfigPresets({
    binPath: getBinPath(),
    targetRoot: path.resolve(effectiveRoots[0]),
    graphflowUrl: parsed.graphflowUrl || 'http://127.0.0.1:3000',
  });

  if (parsed.listAgents) {
    process.stdout.write(
      presets.map((p) => `${p.id.padEnd(16)} ${p.name} (${p.configPathHint})`).join('\n') + '\n',
    );
    process.exit(0);
  }

  if (parsed.printConfigAgent) {
    const query = parsed.printConfigAgent.trim().toLowerCase();
    const matched = query === 'all' ? presets : presets.filter((p) => p.id === query);
    if (matched.length === 0) {
      process.stderr.write(
        `Unknown agent "${parsed.printConfigAgent}". Available: ${presets.map((p) => p.id).join(', ')}, all\n`,
      );
      process.exit(1);
    }
    for (const p of matched) {
      if (matched.length > 1) {
        process.stdout.write(`=== ${p.name} (${p.configPathHint}) ===\n`);
      }
      process.stdout.write(`${p.content}\n\n`);
    }
    process.exit(0);
  }

  if (parsed.httpMode) {
    await startHttpServer({
      allowedRoots: effectiveRoots,
      graphflowUrl: parsed.graphflowUrl,
      disableGraphflow: parsed.disableGraphflow,
      port: parsed.port,
      host: parsed.host,
    });
    return;
  }

  const { server, allowedRoots } = createArchifyMcpServer({
    allowedRoots: effectiveRoots,
    graphflowUrl: parsed.graphflowUrl,
    disableGraphflow: parsed.disableGraphflow,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // IMPORTANT: stdio transport owns stdout exclusively for JSON-RPC frames.
  // Operational notices go only to stderr.
  process.stderr.write(
    `[archify-mcp] Listening on stdio (read-only). Allowed roots: ${allowedRoots.join(', ')}\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`[archify-mcp] Fatal startup error: ${err?.message || err}\n`);
  process.exit(1);
});
