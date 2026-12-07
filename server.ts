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
import { EvaluationHarness } from './packages/evaluation/src/evaluationHarness';
import { HtmlReporter } from './packages/reporter/src/htmlReporter';
import { PrCommentFormatter } from './packages/reporter/src/prCommentFormatter';
import { graphflowToArchifyIr } from './packages/reporter/src/archifyBridge';
import { RuntimeAgent } from './packages/runtime-agent/src/runtimeAgent';
import { DependencyGraph, RuntimeTraceEntry, SimulationResult } from './packages/graph-builder/src/types';
import { startAnalysisView } from './archify/modules/code-analysis/bin/serve.mjs';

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

  // Initialize GraphFlow runtime agent middleware
  RuntimeAgent.initialize({ outputPath: './dist/graphflow/runtime-trace.json' });
  app.use(RuntimeAgent.getMiddleware());

  app.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Cache initial GraphFlow graph in memory
  let cachedGraph: DependencyGraph | null = null;
  let cachedUnresolved: any[] = [];
  let latestGraphflowArchifyHtml: string | null = null;

  function getOrBuildGraph(): { graph: DependencyGraph; unresolved: any[] } {
    if (cachedGraph) return { graph: cachedGraph, unresolved: cachedUnresolved };

    const feScanner = new FrontendScanner();
    const beScanner = new BackendScanner();
    const matcher = new RouteMatcher();
    const builder = new GraphBuilder();

    const feResult = feScanner.scanDirectory(path.resolve('./fixtures/standard/frontend'));
    const beResult = beScanner.scanDirectory(path.resolve('./fixtures/standard/backend'));
    const matchResult = matcher.match(feResult.components.flatMap((c) => c.callSites), beResult.routes);

    const traces: RuntimeTraceEntry[] = [
      {
        traceId: 'trc_101',
        timestamp: new Date().toISOString(),
        method: 'GET',
        route: '/api/users/:id',
        path: '/api/users/usr_101',
        statusCode: 200,
        durationMs: 12,
        dbCalls: [{ callName: 'db.users.findOne', durationMs: 4 }],
      },
      {
        traceId: 'trc_102',
        timestamp: new Date().toISOString(),
        method: 'GET',
        route: '/api/users',
        path: '/api/users',
        statusCode: 200,
        durationMs: 18,
        dbCalls: [{ callName: 'db.users.find', durationMs: 6 }],
      },
      {
        traceId: 'trc_103',
        timestamp: new Date().toISOString(),
        method: 'POST',
        route: '/api/orders/checkout',
        path: '/api/orders/checkout',
        statusCode: 200,
        durationMs: 42,
        dbCalls: [
          { callName: 'db.users.findOne', durationMs: 5 },
          { callName: 'db.orders.insertOne', durationMs: 10 },
        ],
      },
    ];

    cachedGraph = builder.buildGraph(process.cwd(), feResult, beResult, matchResult, traces);
    cachedUnresolved = matchResult.unresolvedCallSites;
    return { graph: cachedGraph, unresolved: cachedUnresolved };
  }

  // GraphFlow APIs
  app.get('/api/scan', (_req: Request, res: Response) => {
    try {
      const { graph, unresolved } = getOrBuildGraph();
      res.json({ success: true, graph, unresolved });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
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

  app.get('/api/evaluate', (_req: Request, res: Response) => {
    try {
      const { graph } = getOrBuildGraph();
      const groundTruthPath = path.resolve('./fixtures/ground-truth.json');
      const summary = EvaluationHarness.runEvaluation(graph, groundTruthPath);
      const markdown = EvaluationHarness.generateResultsMarkdown(summary);
      res.json({ success: true, summary, markdown });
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

  // GraphFlow -> Archify Architecture Diagram Bridge
  async function buildGraphflowArchifyHtml(simulation: SimulationResult | null) {
    const { graph } = getOrBuildGraph();
    const ir = graphflowToArchifyIr(graph, simulation);
    const irFile = path.join(archifyCacheDir, `graphflow-${Date.now()}.json`);
    const outFile = path.join(archifyCacheDir, `graphflow-${Date.now()}.html`);
    fs.writeFileSync(irFile, JSON.stringify(ir, null, 2));
    try {
      await renderArchifyDiagram('architecture', irFile, outFile);
      const html = fs.readFileSync(outFile, 'utf8');
      latestGraphflowArchifyHtml = html;
      return { html, ir };
    } finally {
      fs.rmSync(irFile, { force: true });
      fs.rmSync(outFile, { force: true });
    }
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
    httpServer.close(() => {
      archifyView.server.close(() => {
        try {
          fs.rmSync(archifyTmpDir, { recursive: true, force: true });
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
