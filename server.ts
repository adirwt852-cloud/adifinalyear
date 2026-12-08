process.env.ARCHIFY_UPDATE_CHECK_DISABLED = '1';
process.env.ARCHIFY_UPDATE_NOTICE_DISABLED = '1';

import express, { Request, Response } from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { FrontendScanner } from './packages/scanner/src/frontendScanner';
import { BackendScanner } from './packages/scanner/src/backendScanner';
import { RouteMatcher } from './packages/scanner/src/routeMatcher';
import { GraphBuilder } from './packages/graph-builder/src/graphBuilder';
import { WhatIfSimulator } from './packages/simulator/src/simulator';
import { HtmlReporter } from './packages/reporter/src/htmlReporter';
import { PrCommentFormatter } from './packages/reporter/src/prCommentFormatter';
import { graphflowToArchifyIr } from './packages/reporter/src/archifyBridge';
import {
  compareLocalVsGithub,
  detectApiContractDrift,
  generateMermaidDiagram,
  resolveProjectDirectories,
  fetchAndCacheGithubRepo,
} from './packages/scanner/src/featureAnalyzers';
import { DependencyGraph, SimulationResult } from './packages/graph-builder/src/types';
import { startAnalysisView } from './archify/modules/code-analysis/bin/serve.mjs';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createArchifyMcpServer } from './packages/archify-mcp/src/server';
import { buildAgentConfigPresets } from './packages/archify-mcp/src/agentConfigs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARCHIFY_DIR = path.resolve(__dirname, 'archify');

const ARCHIFY_EXAMPLES = [
  { type: 'architecture', file: 'web-app.architecture.json', title: 'Sample Web App (Architecture)' },
  { type: 'architecture', file: 'brand-aware-delivery.architecture.json', title: 'Brand-Aware Delivery (Architecture)' },
  { type: 'architecture', file: 'production-deployment.architecture.json', title: 'Production Deployment (Architecture)' },
  { type: 'workflow', file: 'agent-tool-call.workflow.json', title: 'Agent Tool Call (Workflow)' },
  { type: 'sequence', file: 'cache-miss-request.sequence.json', title: 'Cache Miss Request (Sequence)' },
  { type: 'dataflow', file: 'product-analytics.dataflow.json', title: 'Product Analytics (Dataflow)' },
  { type: 'lifecycle', file: 'agent-run.lifecycle.json', title: 'Agent Run (Lifecycle)' },
  { type: 'erd', file: 'orders.erd.json', title: 'Orders Schema (ERD)' },
  { type: 'tree', file: 'payment-platform.tree.json', title: 'Payment Platform (Tree)' },
  { type: 'class', file: 'payments.class.json', title: 'Payments Model (Class)' },
  { type: 'timeline', file: 'payment-incident.timeline.json', title: 'Payment Incident (Timeline)' },
  { type: 'waterfall', file: 'checkout-request.waterfall.json', title: 'Checkout Request (Waterfall)' },
  { type: 'explainer', file: 'delivery.explainer.json', title: 'Archify Delivery (Explainer)' },
];

async function renderArchifyDiagram(type: string, inputPath: string, outputPath: string) {
  if (type === 'explainer') {
    await execFileAsync(
      process.execPath,
      [path.join(ARCHIFY_DIR, 'bin/archify.mjs'), 'deliver', 'explainer', inputPath, outputPath, '--no-update-notice'],
      { cwd: __dirname, maxBuffer: 16 * 1024 * 1024 },
    );
    return;
  }
  const renderer = path.join(ARCHIFY_DIR, `renderers/${type}/render-${type}.mjs`);
  await execFileAsync(process.execPath, [renderer, inputPath, outputPath], {
    cwd: __dirname,
    maxBuffer: 16 * 1024 * 1024,
  });
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.ARCHIFY_PORT || 3000);
  const HOST = process.env.ARCHIFY_HOST || '0.0.0.0';

  const archifyTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-combined-'));
  const archifyServeDir = path.join(archifyTmpDir, 'serve');
  const archifyCacheDir = path.join(archifyTmpDir, 'cache');
  fs.mkdirSync(archifyCacheDir, { recursive: true });

  // Start Archify's interactive diagram + Code Analysis server on loopback
  const repoTarget = path.resolve(__dirname, process.env.ARCHIFY_REPO_TARGET || 'archify/bin');
  const irPath = path.resolve(__dirname, process.env.ARCHIFY_IR_PATH || 'archify/examples/web-app.architecture.json');
  const archifyView = await startAnalysisView([repoTarget, '--ir', irPath, '--language', 'ts', '--out', archifyServeDir]);
  const archifyTargetUrl = new URL(archifyView.url);

  function proxyToArchify(req: Request, res: Response, targetPath: string) {
    const upstream = http.request(
      {
        hostname: archifyTargetUrl.hostname,
        port: archifyTargetUrl.port,
        path: targetPath,
        method: req.method,
        headers: {
          ...req.headers,
          host: archifyTargetUrl.host,
          origin: archifyView.url,
        },
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
      }
      res.end(JSON.stringify({ error: `Archify proxy error: ${err.message}` }));
    });
    req.pipe(upstream);
  }

  // Proxy Archify interactive viewer and Code Analysis RPCs BEFORE express.json()
  app.get('/archify', (req, res) => proxyToArchify(req, res, '/'));
  app.get('/archify/', (req, res) => {
    const q = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    proxyToArchify(req, res, `/${q}`);
  });
  app.post('/analyze', (req, res) => proxyToArchify(req, res, '/analyze'));
  app.post('/task', (req, res) => proxyToArchify(req, res, '/task'));
  app.post('/review', (req, res) => proxyToArchify(req, res, '/review'));

  // Parse JSON only for /api routes
  app.use('/api', express.json());

  app.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Dynamic Active Project State (Local Folder OR Live GitHub Repo)
  interface ActiveProjectState {
    mode: 'local' | 'github';
    name: string;
    rootDir: string;
    frontendDir: string;
    backendDir: string;
    watchDir: string | null;
    repoUrl?: string;
    branch?: string;
    tempCloneDir?: string;
    fileCount?: number;
    lastSyncedAt: string;
  }

  const initialDirs = resolveProjectDirectories(
    process.env.GRAPHFLOW_PROJECT_ROOT || path.resolve('./fixtures/standard'),
  );

  let activeProject: ActiveProjectState = {
    mode: 'local',
    name: process.env.GRAPHFLOW_PROJECT_ROOT
      ? path.basename(initialDirs.rootDir)
      : 'Sample Full-Stack App (fixtures/standard)',
    rootDir: initialDirs.rootDir,
    frontendDir: initialDirs.frontendDir,
    backendDir: initialDirs.backendDir,
    watchDir: initialDirs.watchDir,
    lastSyncedAt: new Date().toISOString(),
  };

  const getPublicProjectInfo = () => ({
    mode: activeProject.mode,
    name: activeProject.name,
    rootDir: activeProject.mode === 'github' ? activeProject.repoUrl || activeProject.name : activeProject.rootDir,
    frontendDir: activeProject.frontendDir,
    backendDir: activeProject.backendDir,
    watchDir: activeProject.watchDir,
    repoUrl: activeProject.repoUrl,
    branch: activeProject.branch,
    fileCount: activeProject.fileCount,
    lastSyncedAt: activeProject.lastSyncedAt,
  });

  // Cache GraphFlow graph in memory + Real-Time Automatic Sync Watcher
  let cachedGraph: DependencyGraph | null = null;
  let cachedUnresolved: any[] = [];
  let latestGraphflowArchifyHtml: string | null = null;
  let latestBlastRadiusArchifyHtml: string | null = null;
  const mcpAnalysisCache = new Map<string, any>();

  interface SyncEvent {
    id: string;
    timestamp: string;
    source: 'local-file-watch' | 'github-webhook' | 'manual-rescan';
    summary: string;
    details: string;
  }
  const syncEvents: SyncEvent[] = [
    {
      id: `sync_init_${Date.now()}`,
      timestamp: new Date().toISOString(),
      source: 'local-file-watch',
      summary: `Initial scan completed for ${activeProject.name}`,
      details: `Watching ${activeProject.watchDir || activeProject.rootDir} for code changes.`,
    },
  ];

  function recordSyncEvent(source: SyncEvent['source'], summary: string, details: string) {
    syncEvents.unshift({
      id: `sync_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      source,
      summary,
      details,
    });
    if (syncEvents.length > 25) syncEvents.pop();
  }

  function invalidateGraphCaches() {
    cachedGraph = null;
    latestGraphflowArchifyHtml = null;
    latestBlastRadiusArchifyHtml = null;
    mcpAnalysisCache.clear();
  }

  function getOrBuildGraph(forceRescan = false): { graph: DependencyGraph; unresolved: any[] } {
    if (cachedGraph && !forceRescan) return { graph: cachedGraph, unresolved: cachedUnresolved };

    const feScanner = new FrontendScanner();
    const beScanner = new BackendScanner();
    const matcher = new RouteMatcher();
    const builder = new GraphBuilder();

    const feResult = fs.existsSync(activeProject.frontendDir)
      ? feScanner.scanDirectory(activeProject.frontendDir)
      : { components: [], apiClientMappings: [], nodes: [] };
    const beResult = fs.existsSync(activeProject.backendDir)
      ? beScanner.scanDirectory(activeProject.backendDir)
      : { routes: [], services: [], dbAccessPoints: [], nodes: [] };
    const matchResult = matcher.match(feResult.components.flatMap((c) => c.callSites), beResult.routes);

    cachedGraph = builder.buildGraph(activeProject.rootDir, feResult, beResult, matchResult, []);
    cachedUnresolved = matchResult.unresolvedCallSites;
    return { graph: cachedGraph, unresolved: cachedUnresolved };
  }

  // Real local file system watcher for Automatic Synchronization
  let fileWatcher: fs.FSWatcher | null = null;
  let watchDebounce: NodeJS.Timeout | null = null;

  function setupFileWatcher(watchDir: string | null) {
    try {
      if (fileWatcher) {
        fileWatcher.close();
        fileWatcher = null;
      }
      if (watchDebounce) {
        clearTimeout(watchDebounce);
        watchDebounce = null;
      }
    } catch {
      // Ignore previous watcher close errors
    }

    if (!watchDir || !fs.existsSync(watchDir)) return;

    try {
      fileWatcher = fs.watch(watchDir, { recursive: true }, (eventType, filename) => {
        if (!filename) return;
        const normalized = filename.replace(/\\/g, '/');
        if (
          normalized.includes('node_modules/') ||
          normalized.includes('.git/') ||
          normalized.includes('dist/') ||
          normalized.startsWith('archify/')
        ) {
          return;
        }
        if (watchDebounce) clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => {
          invalidateGraphCaches();
          const { graph } = getOrBuildGraph(true);
          activeProject.lastSyncedAt = new Date().toISOString();
          recordSyncEvent(
            'local-file-watch',
            `Detected ${eventType} in ${filename}`,
            `Automatically re-scanned ${activeProject.name}: ${graph.nodes.length} nodes and ${graph.edges.length} edges synced.`,
          );
        }, 350);
      });
    } catch {
      // Fallback if recursive watch is unsupported on host
    }
  }

  setupFileWatcher(activeProject.watchDir);

  // Active Project Connection APIs (Live Local Folder or Live GitHub Repository)
  app.get('/api/project', (_req: Request, res: Response) => {
    res.json({ success: true, project: getPublicProjectInfo() });
  });

  app.post('/api/project/connect', async (req: Request, res: Response) => {
    try {
      const { mode, repoUrl, branch, token, localPath, frontendSubdir, backendSubdir } = req.body || {};

      if (mode === 'github') {
        if (!repoUrl || !String(repoUrl).trim()) {
          res.status(400).json({ success: false, error: 'Please provide a GitHub repository URL or owner/repo.' });
          return;
        }

        const fetched = await fetchAndCacheGithubRepo({
          repoUrl: String(repoUrl),
          branch: branch ? String(branch) : undefined,
          token: token ? String(token) : undefined,
        });

        const feDir =
          frontendSubdir && String(frontendSubdir).trim()
            ? path.resolve(fetched.cloneDir, String(frontendSubdir).trim())
            : fetched.frontendDir;
        const beDir =
          backendSubdir && String(backendSubdir).trim()
            ? path.resolve(fetched.cloneDir, String(backendSubdir).trim())
            : fetched.backendDir;

        const prevTemp = activeProject.tempCloneDir;
        activeProject = {
          mode: 'github',
          name: `${fetched.resolvedRepo}@${fetched.branch}`,
          rootDir: fetched.cloneDir,
          frontendDir: fs.existsSync(feDir) ? feDir : fetched.cloneDir,
          backendDir: fs.existsSync(beDir) ? beDir : fetched.cloneDir,
          watchDir: null,
          repoUrl: fetched.resolvedRepo,
          branch: fetched.branch,
          tempCloneDir: fetched.cloneDir,
          fileCount: fetched.fileCount,
          lastSyncedAt: new Date().toISOString(),
        };

        if (prevTemp && prevTemp !== fetched.cloneDir) {
          fs.rmSync(prevTemp, { recursive: true, force: true });
        }

        setupFileWatcher(null);
        invalidateGraphCaches();
        const { graph, unresolved } = getOrBuildGraph(true);

        recordSyncEvent(
          'manual-rescan',
          `Connected live GitHub repo: ${fetched.resolvedRepo} (${fetched.branch})`,
          `Scanned ${fetched.fileCount} code files -> ${graph.nodes.length} nodes and ${graph.edges.length} connections mapped.`,
        );

        res.json({
          success: true,
          project: getPublicProjectInfo(),
          graph,
          unresolved,
        });
        return;
      }

      // Local Project Folder Connection
      const requestedPath = String(localPath || '.').trim() || '.';
      const resolvedInput = path.isAbsolute(requestedPath)
        ? requestedPath
        : path.resolve(__dirname, requestedPath);
      const dirs = resolveProjectDirectories(resolvedInput);

      const feDir =
        frontendSubdir && String(frontendSubdir).trim()
          ? path.resolve(dirs.rootDir, String(frontendSubdir).trim())
          : dirs.frontendDir;
      const beDir =
        backendSubdir && String(backendSubdir).trim()
          ? path.resolve(dirs.rootDir, String(backendSubdir).trim())
          : dirs.backendDir;

      if (!fs.existsSync(feDir)) {
        res.status(400).json({ success: false, error: `Frontend folder does not exist: ${feDir}` });
        return;
      }
      if (!fs.existsSync(beDir)) {
        res.status(400).json({ success: false, error: `Backend folder does not exist: ${beDir}` });
        return;
      }

      const prevTemp = activeProject.tempCloneDir;
      const isDefaultSample = dirs.rootDir === path.resolve(__dirname, 'fixtures/standard');
      const displayName = isDefaultSample
        ? 'Sample Full-Stack App (fixtures/standard)'
        : requestedPath === '.'
        ? `Current Workspace (${path.basename(dirs.rootDir)})`
        : path.basename(dirs.rootDir) || dirs.rootDir;

      activeProject = {
        mode: 'local',
        name: displayName,
        rootDir: dirs.rootDir,
        frontendDir: feDir,
        backendDir: beDir,
        watchDir: dirs.watchDir,
        lastSyncedAt: new Date().toISOString(),
      };

      if (prevTemp) {
        fs.rmSync(prevTemp, { recursive: true, force: true });
      }

      setupFileWatcher(activeProject.watchDir);
      invalidateGraphCaches();
      const { graph, unresolved } = getOrBuildGraph(true);

      recordSyncEvent(
        'local-file-watch',
        `Connected live local project: ${displayName}`,
        `Watching ${dirs.rootDir} -> ${graph.nodes.length} nodes and ${graph.edges.length} connections mapped.`,
      );

      res.json({
        success: true,
        project: getPublicProjectInfo(),
        graph,
        unresolved,
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err.message || 'Failed to connect live project.' });
    }
  });

  // GraphFlow APIs
  app.get('/api/scan', (req: Request, res: Response) => {
    try {
      const force = req.query.force === '1';
      const { graph, unresolved } = getOrBuildGraph(force);
      res.json({ success: true, project: getPublicProjectInfo(), graph, unresolved });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 1. Local vs GitHub Diff API
  app.post('/api/diff/compare', async (req: Request, res: Response) => {
    try {
      const { graph } = getOrBuildGraph();
      const { repoUrl, branch, token, presetComparison } = req.body || {};
      const effectiveRepoUrl = repoUrl || (activeProject.mode === 'github' ? activeProject.repoUrl : undefined);
      const effectiveBranch = branch || (activeProject.mode === 'github' ? activeProject.branch : undefined);
      const diff = await compareLocalVsGithub(graph, {
        repoUrl: effectiveRepoUrl,
        branch: effectiveBranch,
        token,
        presetComparison,
        activeFrontendDir: activeProject.frontendDir,
        activeBackendDir: activeProject.backendDir,
      });
      res.json({ success: true, diff });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  // 2. API Contract Drift Detection API
  app.get('/api/contracts/drift', (req: Request, res: Response) => {
    try {
      const mode = req.query.mode === 'drift-example' ? 'drift-example' : 'local';
      const report = detectApiContractDrift(mode, {
        frontendDir: activeProject.frontendDir,
        backendDir: activeProject.backendDir,
        projectName: activeProject.name,
      });
      res.json({ success: true, report });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 3. Unresolved Dependencies Dynamic Pattern Tester
  app.post('/api/unresolved/inspect-snippet', (req: Request, res: Response) => {
    try {
      const { codeSnippet, fileName } = req.body || {};
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-unres-'));
      try {
        const safeName = (fileName || 'CustomComponent.tsx').replace(/[^a-zA-Z0-9_.-]/g, '');
        const finalName = safeName.endsWith('.tsx') ? safeName : `${safeName}.tsx`;
        fs.writeFileSync(path.join(tmpDir, finalName), String(codeSnippet || ''), 'utf-8');
        const feScanner = new FrontendScanner();
        const beScanner = new BackendScanner();
        const matcher = new RouteMatcher();
        const feRes = feScanner.scanDirectory(tmpDir);
        const beRes = fs.existsSync(activeProject.backendDir)
          ? beScanner.scanDirectory(activeProject.backendDir)
          : { routes: [], services: [], dbAccessPoints: [], nodes: [] };
        const matchRes = matcher.match(feRes.components.flatMap((c) => c.callSites), beRes.routes);
        res.json({
          success: true,
          matchedCount: matchRes.matchedEdges.length,
          unresolved: matchRes.unresolvedCallSites,
          matched: matchRes.matchedEdges,
        });
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 4. Automatic Synchronization & GitHub Webhook APIs
  app.get('/api/sync/status', (_req: Request, res: Response) => {
    const { graph } = getOrBuildGraph();
    res.json({
      success: true,
      projectMode: activeProject.mode,
      projectName: activeProject.name,
      watching: Boolean(fileWatcher),
      watchedDirectory:
        activeProject.mode === 'github'
          ? `${activeProject.repoUrl || activeProject.name} (${activeProject.branch || 'main'})`
          : activeProject.rootDir,
      lastScannedAt: graph.timestamp,
      nodeCount: graph.nodes.length,
      edgeCount: graph.edges.length,
      events: syncEvents,
    });
  });

  app.post('/api/sync/rescan', async (_req: Request, res: Response) => {
    try {
      if (activeProject.mode === 'github' && activeProject.repoUrl) {
        const fetched = await fetchAndCacheGithubRepo({
          repoUrl: activeProject.repoUrl,
          branch: activeProject.branch,
        });
        const prevTemp = activeProject.tempCloneDir;
        activeProject.rootDir = fetched.cloneDir;
        activeProject.frontendDir = fetched.frontendDir;
        activeProject.backendDir = fetched.backendDir;
        activeProject.tempCloneDir = fetched.cloneDir;
        activeProject.fileCount = fetched.fileCount;
        activeProject.lastSyncedAt = new Date().toISOString();
        if (prevTemp && prevTemp !== fetched.cloneDir) {
          fs.rmSync(prevTemp, { recursive: true, force: true });
        }
      }

      invalidateGraphCaches();
      const { graph, unresolved } = getOrBuildGraph(true);
      recordSyncEvent(
        'manual-rescan',
        `Manual rescan completed for ${activeProject.name}`,
        `Synced ${graph.nodes.length} nodes and ${graph.edges.length} edges cleanly.`,
      );
      res.json({ success: true, project: getPublicProjectInfo(), graph, unresolved, events: syncEvents });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/webhooks/github', async (req: Request, res: Response) => {
    try {
      const payload = req.body || {};
      const repoName = payload.repository?.full_name || activeProject.repoUrl || activeProject.name;
      const branch = (payload.ref || `refs/heads/${activeProject.branch || 'main'}`).replace('refs/heads/', '');
      const commitMsg = payload.head_commit?.message || 'Push update received via webhook';
      const changedFiles = (payload.commits || []).flatMap((c: any) => [
        ...(c.added || []),
        ...(c.modified || []),
        ...(c.removed || []),
      ]);

      // If connected live to this GitHub repo, pull latest code cleanly
      if (activeProject.mode === 'github' && activeProject.repoUrl) {
        try {
          const fetched = await fetchAndCacheGithubRepo({
            repoUrl: activeProject.repoUrl,
            branch: branch || activeProject.branch,
          });
          const prevTemp = activeProject.tempCloneDir;
          activeProject.rootDir = fetched.cloneDir;
          activeProject.frontendDir = fetched.frontendDir;
          activeProject.backendDir = fetched.backendDir;
          activeProject.tempCloneDir = fetched.cloneDir;
          activeProject.fileCount = fetched.fileCount;
          activeProject.lastSyncedAt = new Date().toISOString();
          if (prevTemp && prevTemp !== fetched.cloneDir) {
            fs.rmSync(prevTemp, { recursive: true, force: true });
          }
        } catch {
          // Keep current cached clone if offline/rate-limited
        }
      }

      invalidateGraphCaches();
      const { graph, unresolved } = getOrBuildGraph(true);

      recordSyncEvent(
        'github-webhook',
        `GitHub webhook push on ${repoName} (${branch})`,
        `${commitMsg}${changedFiles.length ? ` — Changed: ${changedFiles.join(', ')}` : ''} — Rebuilt graph (${graph.nodes.length} nodes).`,
      );

      res.json({
        success: true,
        message: `Webhook processed for ${repoName}@${branch}`,
        project: getPublicProjectInfo(),
        graph,
        unresolved,
        events: syncEvents,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 5. Mermaid Diagram Export API
  app.get('/api/export/mermaid', (_req: Request, res: Response) => {
    try {
      const { graph } = getOrBuildGraph();
      const mermaid = generateMermaidDiagram(graph);
      res.json({ success: true, mermaid });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 6. Universal MCP Configs + Live Streamable HTTP MCP Endpoint (for ALL AI Agents)
  app.get('/api/mcp/configs', (req: Request, res: Response) => {
    try {
      const hostHeader = req.get('host') || `127.0.0.1:${PORT}`;
      const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
      const presets = buildAgentConfigPresets({
        binPath: path.resolve(__dirname, 'packages/archify-mcp/bin/archify-mcp.mjs'),
        targetRoot: activeProject.rootDir,
        graphflowUrl: `http://127.0.0.1:${PORT}`,
        httpMcpUrl: `${proto}://${hostHeader}/mcp`,
      });
      res.json({
        success: true,
        mcpHttpEndpoint: `${proto}://${hostHeader}/mcp`,
        binPath: path.resolve(__dirname, 'packages/archify-mcp/bin/archify-mcp.mjs'),
        projectRoot: activeProject.rootDir,
        presets,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.all('/mcp', async (req: Request, res: Response) => {
    try {
      const allowedRoots = Array.from(new Set([process.cwd(), activeProject.rootDir]));
      const { server } = createArchifyMcpServer({
        allowedRoots,
        graphflowUrl: `http://127.0.0.1:${PORT}`,
        analysisCache: mcpAnalysisCache,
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
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: err?.message || 'MCP request failed' },
          id: null,
        });
      }
    }
  });

  app.post('/api/simulate', (req: Request, res: Response) => {
    try {
      const { graph } = getOrBuildGraph();
      const { targetNodeId, action, field, newField, latencyMs, name } = req.body;
      const simulator = new WhatIfSimulator();
      const result = simulator.runSimulation(graph, {
        id: `sim_${Date.now()}`,
        name: name || `Simulation on ${targetNodeId}`,
        targetNodeId,
        action,
        field,
        newField,
        latencyMs: latencyMs ? Number(latencyMs) : undefined,
      });
      res.json({ success: true, result });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/compare', (req: Request, res: Response) => {
    try {
      const { graph } = getOrBuildGraph();
      const { scenarioA, scenarioB } = req.body;
      const simulator = new WhatIfSimulator();
      const resA = simulator.runSimulation(graph, scenarioA);
      const resB = simulator.runSimulation(graph, scenarioB);
      const comparison = simulator.compareScenarios(resA, resB);
      res.json({ success: true, comparison });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/pr-comment', (req: Request, res: Response) => {
    try {
      const { graph } = getOrBuildGraph();
      const { scenario, confidenceThreshold } = req.body;
      const simulator = new WhatIfSimulator();
      const simResult = simulator.runSimulation(graph, scenario);
      const comment = PrCommentFormatter.formatPrComment(simResult, {
        confidenceThreshold: confidenceThreshold || 'medium',
        reportArtifactUrl: 'https://github.com/org/repo/actions/runs/12345',
      });
      res.json({ success: true, comment, simResult });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/export-html', (req: Request, res: Response) => {
    try {
      const { graph } = getOrBuildGraph();
      const { scenario } = req.body;
      const simulator = new WhatIfSimulator();
      const simResult = simulator.runSimulation(graph, scenario);
      const html = HtmlReporter.generateHtmlReport(graph, simResult);
      res.setHeader('Content-Type', 'text/html');
      res.send(html);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Archify Example Catalog & Dynamic Renderer APIs
  app.get('/api/archify/examples', (_req: Request, res: Response) => {
    res.json({ success: true, examples: ARCHIFY_EXAMPLES });
  });

  app.get('/api/archify/render/:type/:file', async (req: Request, res: Response) => {
    try {
      const type = String(req.params.type || '');
      const file = String(req.params.file || '');
      const entry = ARCHIFY_EXAMPLES.find((e) => e.type === type && e.file === file);
      if (!entry) {
        res.status(404).json({ success: false, error: 'Unknown Archify example' });
        return;
      }
      const inputPath = path.join(ARCHIFY_DIR, 'examples', entry.file);
      const outputPath = path.join(archifyCacheDir, `${entry.type}-${entry.file}.html`);
      if (!fs.existsSync(outputPath)) {
        await renderArchifyDiagram(entry.type, inputPath, outputPath);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(fs.readFileSync(outputPath, 'utf8'));
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Shared resilient Archify renderer with progressive focus fallback for dense live codebases
  async function renderGraphflowArchifyWithFallback(
    prefix: string,
    simulation: SimulationResult | null,
    highlightBlast: boolean,
  ) {
    const { graph } = getOrBuildGraph();
    const attempts: Array<{ maxNodes: number; maxEdgesPerSource: number }> = [
      { maxNodes: 24, maxEdgesPerSource: 12 },
      { maxNodes: 16, maxEdgesPerSource: 6 },
      { maxNodes: 10, maxEdgesPerSource: 4 },
    ];

    let lastError: any = null;
    for (const opts of attempts) {
      const ir = graphflowToArchifyIr(graph, simulation, opts);
      const stamp = `${Date.now()}-${opts.maxNodes}`;
      const irFile = path.join(archifyCacheDir, `${prefix}-${stamp}.json`);
      const outFile = path.join(archifyCacheDir, `${prefix}-${stamp}.html`);
      fs.writeFileSync(irFile, JSON.stringify(ir, null, 2));
      try {
        await renderArchifyDiagram('architecture', irFile, outFile);
        const rawHtml = fs.readFileSync(outFile, 'utf8');
        const html = highlightBlast && simulation ? injectBlastRadiusHighlightCss(rawHtml) : rawHtml;
        return { html, ir };
      } catch (err: any) {
        lastError = err;
      } finally {
        fs.rmSync(irFile, { force: true });
        fs.rmSync(outFile, { force: true });
      }
    }
    throw lastError || new Error('Failed to render Archify diagram');
  }

  // GraphFlow -> Archify Architecture Diagram Bridge (Architecture & Code Analysis Tab ONLY)
  async function buildGraphflowArchifyHtml(simulation: SimulationResult | null) {
    const res = await renderGraphflowArchifyWithFallback('graphflow-arch', simulation, false);
    latestGraphflowArchifyHtml = res.html;
    return res;
  }

  function injectBlastRadiusHighlightCss(html: string): string {
    const highlightCss = `
<style id="blast-radius-highlight-style">
  /* Undo default removed strikethrough & fade so target/broken nodes shine boldly */
  [data-change="removed"] { opacity: 1 !important; }
  [data-change="removed"] > text { text-decoration: none !important; }
  [data-change="modified"] { opacity: 1 !important; }

  /* Highlight TARGET NODE in bright glowing Crimson */
  [data-node-tag="TARGET NODE"] {
    opacity: 1 !important;
    filter: drop-shadow(0 0 10px rgba(220, 38, 38, 0.55));
  }
  [data-node-tag="TARGET NODE"] > rect:not(.c-mask),
  [data-node-tag="TARGET NODE"] > a > rect:not(.c-mask) {
    fill: #fee2e2 !important;
    stroke: #dc2626 !important;
    stroke-width: 3px !important;
  }
  [data-node-tag="TARGET NODE"] > text[data-node-label] {
    fill: #7f1d1d !important;
    font-weight: 800 !important;
  }
  [data-node-tag="TARGET NODE"] > text[data-detail="fine"] {
    fill: #dc2626 !important;
    font-weight: 800 !important;
  }

  /* Highlight WILL BREAK nodes in Red */
  [data-node-tag="WILL BREAK"] {
    opacity: 1 !important;
    filter: drop-shadow(0 0 7px rgba(239, 68, 68, 0.42));
  }
  [data-node-tag="WILL BREAK"] > rect:not(.c-mask),
  [data-node-tag="WILL BREAK"] > a > rect:not(.c-mask) {
    fill: #fef2f2 !important;
    stroke: #ef4444 !important;
    stroke-width: 2.5px !important;
  }
  [data-node-tag="WILL BREAK"] > text[data-node-label] {
    fill: #991b1b !important;
    font-weight: 700 !important;
  }
  [data-node-tag="WILL BREAK"] > text[data-detail="fine"] {
    fill: #dc2626 !important;
    font-weight: 700 !important;
  }

  /* Highlight SAFE FALLBACK & CHECK NEEDED nodes in vivid Amber */
  [data-node-tag="SAFE FALLBACK"],
  [data-node-tag="CHECK NEEDED"] {
    opacity: 1 !important;
    filter: drop-shadow(0 0 7px rgba(245, 158, 11, 0.38));
  }
  [data-node-tag="SAFE FALLBACK"] > rect:not(.c-mask),
  [data-node-tag="CHECK NEEDED"] > rect:not(.c-mask),
  [data-node-tag="SAFE FALLBACK"] > a > rect:not(.c-mask),
  [data-node-tag="CHECK NEEDED"] > a > rect:not(.c-mask) {
    fill: #fef3c7 !important;
    stroke: #d97706 !important;
    stroke-width: 2.5px !important;
  }
  [data-node-tag="SAFE FALLBACK"] > text[data-node-label],
  [data-node-tag="CHECK NEEDED"] > text[data-node-label] {
    fill: #78350f !important;
    font-weight: 700 !important;
  }
  [data-node-tag="SAFE FALLBACK"] > text[data-detail="fine"],
  [data-node-tag="CHECK NEEDED"] > text[data-detail="fine"] {
    fill: #b45309 !important;
    font-weight: 700 !important;
  }

  /* Highlight impacted connection lines clearly */
  [data-change="removed"][data-edge-from] > path {
    stroke: #dc2626 !important;
    stroke-width: 2.8px !important;
    stroke-dasharray: none !important;
    opacity: 1 !important;
  }
  [data-change="modified"][data-edge-from] > path {
    stroke: #d97706 !important;
    stroke-width: 2.6px !important;
    stroke-dasharray: none !important;
    opacity: 1 !important;
  }
  [data-change="removed"][data-edge-from] text,
  [data-change="modified"][data-edge-from] text {
    font-weight: 700 !important;
    opacity: 1 !important;
  }

  /* Dim unaffected nodes cleanly so impacted path stands out */
  [data-change-context="subdued"] {
    opacity: 0.32 !important;
  }
  [data-change-context="neighbour"] {
    opacity: 0.55 !important;
  }
</style>`;
    return html.replace('</head>', `${highlightCss}\n</head>`);
  }

  // Independent Blast Radius Archify Diagram Renderer (NEVER overwrites Architecture & Code Analysis)
  async function buildBlastRadiusArchifyHtml(simulation: SimulationResult | null) {
    const res = await renderGraphflowArchifyWithFallback('blast-radius', simulation, true);
    latestBlastRadiusArchifyHtml = res.html;
    return res;
  }

  app.post('/api/archify/from-graphflow', async (req: Request, res: Response) => {
    try {
      const { scenario } = req.body || {};
      const { graph } = getOrBuildGraph();
      let simResult: SimulationResult | null = null;
      if (scenario && scenario.targetNodeId) {
        const simulator = new WhatIfSimulator();
        simResult = simulator.runSimulation(graph, scenario);
      }
      const { ir } = await buildGraphflowArchifyHtml(simResult);
      res.json({
        success: true,
        url: `/api/archify/graphflow-live?t=${Date.now()}`,
        ir,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/archify/graphflow-live', async (_req: Request, res: Response) => {
    try {
      if (!latestGraphflowArchifyHtml) {
        await buildGraphflowArchifyHtml(null);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(latestGraphflowArchifyHtml || '');
    } catch (err: any) {
      res.status(500).send(`Failed to render Archify diagram: ${err.message}`);
    }
  });

  app.post('/api/blast-radius/render', async (req: Request, res: Response) => {
    try {
      const { scenario } = req.body || {};
      const { graph } = getOrBuildGraph();
      let simResult: SimulationResult | null = null;
      if (scenario && scenario.targetNodeId) {
        const simulator = new WhatIfSimulator();
        simResult = simulator.runSimulation(graph, scenario);
      }
      const { ir } = await buildBlastRadiusArchifyHtml(simResult);
      res.json({
        success: true,
        url: `/api/archify/blast-radius-live?t=${Date.now()}`,
        ir,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/archify/blast-radius-live', async (_req: Request, res: Response) => {
    try {
      if (!latestBlastRadiusArchifyHtml) {
        await buildBlastRadiusArchifyHtml(null);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(latestBlastRadiusArchifyHtml || '');
    } catch (err: any) {
      res.status(500).send(`Failed to render Blast Radius diagram: ${err.message}`);
    }
  });

  // Vite middleware for development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, HOST, () => {
    console.log(`Archify + GraphFlow server running on http://${HOST}:${PORT}`);
  });
  httpServer.requestTimeout = 300000;

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      if (fileWatcher) fileWatcher.close();
      if (watchDebounce) clearTimeout(watchDebounce);
    } catch {
      // Ignore watcher close errors
    }
    httpServer.close(() => {
      archifyView.server.close(() => {
        try {
          fs.rmSync(archifyTmpDir, { recursive: true, force: true });
          if (activeProject.tempCloneDir) {
            fs.rmSync(activeProject.tempCloneDir, { recursive: true, force: true });
          }
        } catch {
          // Ignore temp cleanup errors
        }
        process.exit(0);
      });
      archifyView.server.closeAllConnections?.();
    });
    httpServer.closeAllConnections?.();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer();
