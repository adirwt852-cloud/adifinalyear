import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { FrontendScanner } from './frontendScanner';
import { BackendScanner } from './backendScanner';
import { RouteMatcher } from './routeMatcher';
import { GraphBuilder } from '../../graph-builder/src/graphBuilder';
import { DependencyGraph, GraphNode } from '../../graph-builder/src/types';

const execFileAsync = promisify(execFile);

export interface DiffElementItem {
  id: string;
  name: string;
  type: GraphNode['type'];
  status: 'added' | 'deleted' | 'modified' | 'synced';
  file: string;
  explanation: string;
  localSnippet?: string;
  remoteSnippet?: string;
}

export interface LocalVsGithubDiffResult {
  sourceLabel: string;
  timestamp: string;
  counts: {
    added: number;
    deleted: number;
    modified: number;
    synced: number;
  };
  elements: DiffElementItem[];
  summaryText: string;
}

export interface ContractDriftItem {
  id: string;
  componentName: string;
  componentFile: string;
  componentLine: number;
  endpoint: string;
  httpMethod: string;
  status: 'synced' | 'drift' | 'missing-route';
  expectedFields: string[];
  backendFields: string[];
  missingFields: string[];
  explanation: string;
}

export interface ContractDriftReport {
  timestamp: string;
  modeLabel: string;
  totalContracts: number;
  syncedCount: number;
  driftCount: number;
  missingRouteCount: number;
  items: ContractDriftItem[];
  summaryText: string;
}

function copyDirSync(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function normalizeCode(snippet?: string): string {
  return (snippet || '').replace(/\s+/g, ' ').trim();
}

export function resolveProjectDirectories(rootDir: string): {
  rootDir: string;
  frontendDir: string;
  backendDir: string;
  watchDir: string;
} {
  const absRoot = path.resolve(rootDir);
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
    throw new Error(`Project directory does not exist: ${rootDir}`);
  }

  const pickExisting = (candidates: string[]) =>
    candidates.map((c) => path.join(absRoot, c)).find((p) => fs.existsSync(p) && fs.statSync(p).isDirectory());

  const frontendDir =
    pickExisting(['frontend', 'client', 'web', 'apps/web', 'apps/frontend', 'packages/frontend']) || absRoot;
  const backendDir =
    pickExisting(['backend', 'server', 'api', 'apps/api', 'apps/backend', 'packages/backend']) || absRoot;

  return {
    rootDir: absRoot,
    frontendDir,
    backendDir,
    watchDir: absRoot,
  };
}

export function scanDirToGraph(frontendDir: string, backendDir: string, rootLabel: string): DependencyGraph {
  const feScanner = new FrontendScanner();
  const beScanner = new BackendScanner();
  const matcher = new RouteMatcher();
  const builder = new GraphBuilder();

  const feResult = fs.existsSync(frontendDir) ? feScanner.scanDirectory(frontendDir) : { components: [], apiClientMappings: [], nodes: [] };
  const beResult = fs.existsSync(backendDir) ? beScanner.scanDirectory(backendDir) : { routes: [], services: [], dbAccessPoints: [], nodes: [] };
  const matchResult = matcher.match(feResult.components.flatMap((c) => c.callSites), beResult.routes);

  return builder.buildGraph(rootLabel, feResult, beResult, matchResult, []);
}

export function parseGithubRepoInput(repoInput: string): { owner: string; repo: string; resolvedRepo: string } {
  const cleaned = repoInput
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/');
  if (parts.length < 2 || !parts[0] || !parts[1]) {
    throw new Error('Please enter a valid GitHub repo like "owner/repo" or "https://github.com/owner/repo".');
  }
  return { owner: parts[0], repo: parts[1], resolvedRepo: `${parts[0]}/${parts[1]}` };
}

export async function fetchAndCacheGithubRepo(options: {
  repoUrl: string;
  branch?: string;
  token?: string;
}): Promise<{
  cloneDir: string;
  frontendDir: string;
  backendDir: string;
  resolvedRepo: string;
  branch: string;
  fileCount: number;
}> {
  const { owner, repo, resolvedRepo } = parseGithubRepoInput(options.repoUrl);
  let branch = (options.branch || '').trim();
  const token = (options.token || '').trim();

  const headers: Record<string, string> = {
    'User-Agent': 'GraphFlow-Analyzer',
    Accept: 'application/vnd.github+json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  // Auto-detect default branch if not provided
  if (!branch) {
    try {
      const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers });
      if (repoRes.ok) {
        const meta: any = await repoRes.json();
        branch = meta.default_branch || 'main';
      } else {
        branch = 'main';
      }
    } catch {
      branch = 'main';
    }
  }

  const cloneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-live-gh-'));

  // Method 1: Fast shallow git clone (handles large/any branch reliably)
  try {
    const cloneUrl = token
      ? `https://x-access-token:${encodeURIComponent(token)}@github.com/${owner}/${repo}.git`
      : `https://github.com/${owner}/${repo}.git`;

    await execFileAsync(
      'git',
      ['clone', '--depth', '1', '--branch', branch, cloneUrl, cloneDir],
      {
        timeout: 25000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
    );

    const dirs = resolveProjectDirectories(cloneDir);
    const countCodeFiles = (dir: string): number => {
      let c = 0;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['node_modules', '.git', 'dist', 'build'].includes(entry.name)) continue;
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) c += countCodeFiles(p);
        else if (/\.(tsx?|jsx?|mjs|cjs)$/i.test(entry.name)) c++;
      }
      return c;
    };

    return {
      cloneDir,
      frontendDir: dirs.frontendDir,
      backendDir: dirs.backendDir,
      resolvedRepo,
      branch,
      fileCount: countCodeFiles(cloneDir),
    };
  } catch {
    // Clean partial clone before REST API fallback
    fs.rmSync(cloneDir, { recursive: true, force: true });
    fs.mkdirSync(cloneDir, { recursive: true });
  }

  // Method 2: GitHub REST Tree API fallback
  const treeUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  const treeRes = await fetch(treeUrl, { headers });

  if (!treeRes.ok) {
    fs.rmSync(cloneDir, { recursive: true, force: true });
    throw new Error(
      `Could not access GitHub repo "${resolvedRepo}" (branch "${branch}"). Check repo name, branch, or add a GitHub Token if private.`,
    );
  }

  const treeData: any = await treeRes.json();
  const codeFiles = (treeData.tree || [])
    .filter(
      (item: any) =>
        item.type === 'blob' &&
        /\.(tsx?|jsx?|mjs|cjs)$/i.test(item.path) &&
        !item.path.includes('node_modules/') &&
        !item.path.includes('dist/'),
    )
    .slice(0, 120);

  let downloaded = 0;
  await Promise.all(
    codeFiles.map(async (f: any) => {
      const url = token
        ? `https://api.github.com/repos/${owner}/${repo}/contents/${f.path}?ref=${encodeURIComponent(branch)}`
        : `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${f.path}`;

      const res = await fetch(url, {
        headers: token ? { ...headers, Accept: 'application/vnd.github.raw+json' } : headers,
      });
      if (res.ok) {
        const content = await res.text();
        const dest = path.join(cloneDir, f.path);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, content, 'utf-8');
        downloaded++;
      }
    }),
  );

  const dirs = resolveProjectDirectories(cloneDir);
  return {
    cloneDir,
    frontendDir: dirs.frontendDir,
    backendDir: dirs.backendDir,
    resolvedRepo,
    branch,
    fileCount: downloaded,
  };
}

export async function compareLocalVsGithub(
  localGraph: DependencyGraph,
  options: {
    repoUrl?: string;
    branch?: string;
    token?: string;
    presetComparison?: string;
    activeFrontendDir?: string;
    activeBackendDir?: string;
  },
): Promise<LocalVsGithubDiffResult> {
  let remoteGraph: DependencyGraph;
  let sourceLabel = 'GitHub Main Branch (Synced Baseline)';
  let tmpToClean: string | null = null;

  try {
    if (options.repoUrl && options.repoUrl.trim().length > 0) {
      const fetched = await fetchAndCacheGithubRepo({
        repoUrl: options.repoUrl,
        branch: options.branch,
        token: options.token,
      });
      tmpToClean = fetched.cloneDir;
      sourceLabel = `GitHub: ${fetched.resolvedRepo} (${fetched.branch}) — ${fetched.fileCount} files scanned`;
      remoteGraph = scanDirToGraph(fetched.frontendDir, fetched.backendDir, fetched.resolvedRepo);
    } else {
      const preset = options.presetComparison || 'variant-1-removed-route';
      if (preset === 'synced-baseline') {
        remoteGraph = localGraph;
        sourceLabel = 'GitHub Repository (Synced Baseline Copy)';
      } else {
        tmpToClean = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-preset-diff-'));
        const feDest = path.join(tmpToClean, 'frontend');
        const beDest = path.join(tmpToClean, 'backend');
        const activeFe = options.activeFrontendDir || path.resolve('./fixtures/standard/frontend');
        const activeBe = options.activeBackendDir || path.resolve('./fixtures/standard/backend');
        if (fs.existsSync(activeFe)) copyDirSync(activeFe, feDest);
        if (fs.existsSync(activeBe)) copyDirSync(activeBe, beDest);

        const variantDir = path.resolve('./fixtures/injected-breaking', preset);
        if (fs.existsSync(variantDir)) {
          copyDirSync(variantDir, path.join(beDest, 'src'));
          sourceLabel = `GitHub Branch (${preset})`;
        } else {
          sourceLabel = 'GitHub Repository (Baseline)';
        }
        remoteGraph = scanDirToGraph(feDest, beDest, sourceLabel);
      }
    }
  } finally {
    if (tmpToClean) {
      fs.rmSync(tmpToClean, { recursive: true, force: true });
    }
  }

  const localMap = new Map<string, GraphNode>(localGraph.nodes.map((n) => [n.id, n]));
  const remoteMap = new Map<string, GraphNode>(remoteGraph.nodes.map((n) => [n.id, n]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);

  const elements: DiffElementItem[] = [];
  let added = 0;
  let deleted = 0;
  let modified = 0;
  let synced = 0;

  for (const id of allIds) {
    const localNode = localMap.get(id);
    const remoteNode = remoteMap.get(id);

    if (localNode && !remoteNode) {
      added++;
      elements.push({
        id,
        name: localNode.name,
        type: localNode.type,
        status: 'added',
        file: path.basename(localNode.file),
        explanation: `"${localNode.name}" was added in your local code and is not on GitHub yet.`,
        localSnippet: localNode.codeSnippet,
      });
    } else if (!localNode && remoteNode) {
      deleted++;
      elements.push({
        id,
        name: remoteNode.name,
        type: remoteNode.type,
        status: 'deleted',
        file: path.basename(remoteNode.file),
        explanation: `"${remoteNode.name}" exists on GitHub, but has been removed in your local files.`,
        remoteSnippet: remoteNode.codeSnippet,
      });
    } else if (localNode && remoteNode) {
      const localNorm = normalizeCode(localNode.codeSnippet);
      const remoteNorm = normalizeCode(remoteNode.codeSnippet);
      const sameShape = JSON.stringify(localNode.responseShape || {}) === JSON.stringify(remoteNode.responseShape || {});

      if (localNorm !== remoteNorm || !sameShape) {
        modified++;
        elements.push({
          id,
          name: localNode.name,
          type: localNode.type,
          status: 'modified',
          file: path.basename(localNode.file),
          explanation: !sameShape
            ? `"${localNode.name}" changed its return data fields between your local code and GitHub.`
            : `"${localNode.name}" has code edits compared to GitHub.`,
          localSnippet: localNode.codeSnippet,
          remoteSnippet: remoteNode.codeSnippet,
        });
      } else {
        synced++;
        elements.push({
          id,
          name: localNode.name,
          type: localNode.type,
          status: 'synced',
          file: path.basename(localNode.file),
          explanation: `"${localNode.name}" matches GitHub with no differences.`,
        });
      }
    }
  }

  // Sort: deleted/added/modified first, then synced
  const order = { deleted: 0, added: 1, modified: 2, synced: 3 };
  elements.sort((a, b) => order[a.status] - order[b.status]);

  const summaryText =
    added + deleted + modified === 0
      ? 'Your local codebase and GitHub are 100% synced with no differences.'
      : `Found ${added} added, ${deleted} deleted, and ${modified} modified element(s) compared to ${sourceLabel}. ${synced} element(s) are synced.`;

  return {
    sourceLabel,
    timestamp: new Date().toISOString(),
    counts: { added, deleted, modified, synced },
    elements,
    summaryText,
  };
}

export function detectApiContractDrift(
  mode: 'local' | 'drift-example' = 'local',
  activePaths?: { frontendDir?: string; backendDir?: string; projectName?: string },
): ContractDriftReport {
  const feScanner = new FrontendScanner();
  const beScanner = new BackendScanner();
  const matcher = new RouteMatcher();

  const frontendDir = activePaths?.frontendDir || path.resolve('./fixtures/standard/frontend');
  const backendDir = activePaths?.backendDir || path.resolve('./fixtures/standard/backend');

  const feResult = feScanner.scanDirectory(frontendDir);
  let beResult;
  let modeLabel = activePaths?.projectName ? `Live Project: ${activePaths.projectName}` : 'Current Local Codebase';

  if (mode === 'drift-example') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-drift-'));
    try {
      if (fs.existsSync(backendDir)) copyDirSync(backendDir, tmpDir);
      const variantDir = path.resolve('./fixtures/injected-breaking/variant-4-field-rename');
      if (fs.existsSync(variantDir)) copyDirSync(variantDir, path.join(tmpDir, 'src'));
      beResult = beScanner.scanDirectory(tmpDir);
      modeLabel = 'Schema Drift Check (Backend field rename simulation)';
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } else {
    beResult = beScanner.scanDirectory(backendDir);
  }

  const allCalls = feResult.components.flatMap((c) => c.callSites);
  const matchResult = matcher.match(allCalls, beResult.routes);

  const items: ContractDriftItem[] = [];
  let syncedCount = 0;
  let driftCount = 0;
  let missingRouteCount = 0;

  // Build map from service name+method to its response fields
  const serviceFieldsMap = new Map<string, string[]>();
  for (const svc of beResult.services) {
    const fields = Object.keys(svc.responseShape || {});
    serviceFieldsMap.set(`${svc.name}.${svc.methodName}`, fields);
  }

  // Matched call sites -> check expected fields vs backend response fields
  for (const edge of matchResult.matchedEdges) {
    const compName = edge.source.replace(/^component:/, '');
    const routeKey = edge.target.replace(/^route:/, '');
    const [httpMethod, routePath] = routeKey.split(/:(.+)/);

    const route = beResult.routes.find(
      (r) => r.method.toUpperCase() === httpMethod && r.fullPath === routePath,
    );

    const comp = feResult.components.find((c) => c.name === compName);
    const expectedSet = new Set<string>(edge.destructuredFields || []);
    // Also include destructured fields if single route match for component
    if (expectedSet.size === 0 && comp?.destructuredFieldsAcrossComponent?.length) {
      for (const f of comp.destructuredFieldsAcrossComponent) expectedSet.add(f);
    }
    const expectedFields = Array.from(expectedSet);

    const backendFieldSet = new Set<string>(Object.keys(route?.responseShape || {}));
    if (route) {
      for (const svcCall of route.servicesCalled) {
        const svcFields = serviceFieldsMap.get(`${svcCall.serviceName}.${svcCall.methodName}`) || [];
        for (const f of svcFields) backendFieldSet.add(f);
      }
    }
    const backendFields = Array.from(backendFieldSet);

    const missingFields =
      backendFields.length > 0
        ? expectedFields.filter((f) => !backendFieldSet.has(f))
        : [];

    if (missingFields.length > 0) {
      driftCount++;
      items.push({
        id: edge.id,
        componentName: compName,
        componentFile: path.basename(edge.file),
        componentLine: edge.line,
        endpoint: routePath,
        httpMethod,
        status: 'drift',
        expectedFields,
        backendFields,
        missingFields,
        explanation: `"${compName}" expects field(s) [${missingFields.join(', ')}] from ${httpMethod} ${routePath}, but the backend does not return them anymore.`,
      });
    } else {
      syncedCount++;
      items.push({
        id: edge.id,
        componentName: compName,
        componentFile: path.basename(edge.file),
        componentLine: edge.line,
        endpoint: routePath,
        httpMethod,
        status: 'synced',
        expectedFields,
        backendFields,
        missingFields: [],
        explanation:
          expectedFields.length > 0
            ? `"${compName}" expects [${expectedFields.join(', ')}] and the backend returns all of them cleanly.`
            : `"${compName}" connects to ${httpMethod} ${routePath} with matching method and route.`,
      });
    }
  }

  // Unmatched call sites -> missing backend route
  for (const unres of matchResult.unresolvedCallSites) {
    missingRouteCount++;
    items.push({
      id: `missing:${unres.callerComponent}:${unres.line}`,
      componentName: unres.callerComponent,
      componentFile: path.basename(unres.file),
      componentLine: unres.line,
      endpoint: unres.suggestedPattern || unres.expression,
      httpMethod: 'UNKNOWN',
      status: 'missing-route',
      expectedFields: [],
      backendFields: [],
      missingFields: [],
      explanation: `"${unres.callerComponent}" calls "${unres.expression}", but no matching backend route was found.`,
    });
  }

  const summaryText =
    driftCount === 0 && missingRouteCount === 0
      ? `All ${syncedCount} frontend-to-backend API contracts match with zero drift detected.`
      : `Detected ${driftCount} data field mismatch(es) and ${missingRouteCount} missing route(s) across ${items.length} API calls.`;

  return {
    timestamp: new Date().toISOString(),
    modeLabel,
    totalContracts: items.length,
    syncedCount,
    driftCount,
    missingRouteCount,
    items,
    summaryText,
  };
}

export function generateMermaidDiagram(graph: DependencyGraph): string {
  const safeId = (raw: string) => raw.replace(/[^A-Za-z0-9_]/g, '_');

  const components = graph.nodes.filter((n) => n.type === 'component');
  const routes = graph.nodes.filter((n) => n.type === 'route');
  const services = graph.nodes.filter((n) => n.type === 'service-function');
  const dbs = graph.nodes.filter((n) => n.type === 'db-access-point');

  const lines: string[] = ['flowchart LR'];

  if (components.length) {
    lines.push('  subgraph Frontend ["React UI Components"]');
    for (const c of components) {
      lines.push(`    ${safeId(c.id)}["${c.name}"]`);
    }
    lines.push('  end');
  }

  if (routes.length) {
    lines.push('  subgraph API ["Express API Routes"]');
    for (const r of routes) {
      lines.push(`    ${safeId(r.id)}("${r.name}")`);
    }
    lines.push('  end');
  }

  if (services.length) {
    lines.push('  subgraph Services ["Backend Services"]');
    for (const s of services) {
      lines.push(`    ${safeId(s.id)}["${s.name}"]`);
    }
    lines.push('  end');
  }

  if (dbs.length) {
    lines.push('  subgraph Database ["Database Queries"]');
    for (const d of dbs) {
      lines.push(`    ${safeId(d.id)}[("${d.name}")]`);
    }
    lines.push('  end');
  }

  for (const edge of graph.edges) {
    const from = safeId(edge.source);
    const to = safeId(edge.target);
    const arrow = edge.runtimeStatus === 'confirmed' ? '-->' : '-.->';
    lines.push(`  ${from} ${arrow}|${edge.type}| ${to}`);
  }

  return lines.join('\n');
}
