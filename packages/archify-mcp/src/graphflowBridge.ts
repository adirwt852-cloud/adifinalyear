import fs from 'node:fs';
import path from 'node:path';
import { GraphFlowIntegrationData } from './types.js';
import { isPathStrictlyInside, validateLocalGraphflowUrl } from './security.js';

export class GraphFlowBridge {
  private readonly baseUrl: string | null;
  private readonly disabled: boolean;

  constructor(options: { graphflowUrl?: string; disabled?: boolean } = {}) {
    this.disabled = Boolean(options.disabled);
    this.baseUrl = this.disabled
      ? null
      : validateLocalGraphflowUrl(options.graphflowUrl || 'http://127.0.0.1:3000');
  }

  public async fetchGraphData(projectRoot: string): Promise<GraphFlowIntegrationData> {
    if (this.disabled || !this.baseUrl) {
      return {
        available: false,
        url: null,
        matchesProject: false,
        summary: null,
        nodes: [],
        edges: [],
        unresolvedCallSites: [],
        reason: 'GraphFlow integration disabled; running pure standalone analysis.',
      };
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const scanRes = await fetch(`${this.baseUrl}/api/scan`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);

      if (!scanRes.ok) {
        return {
          available: false,
          url: this.baseUrl,
          matchesProject: false,
          summary: null,
          nodes: [],
          edges: [],
          unresolvedCallSites: [],
          reason: `GraphFlow responded with HTTP ${scanRes.status}; falling back to standalone mode.`,
        };
      }

      const data: any = await scanRes.json();
      if (!data?.success || !data?.graph) {
        return {
          available: false,
          url: this.baseUrl,
          matchesProject: false,
          summary: null,
          nodes: [],
          edges: [],
          unresolvedCallSites: [],
          reason: 'GraphFlow returned an invalid scan payload; falling back to standalone mode.',
        };
      }

      const graph = data.graph;
      const realProject = fs.realpathSync(projectRoot);
      let matchesProject = false;

      if (typeof graph.rootPath === 'string' && fs.existsSync(graph.rootPath)) {
        const realGfRoot = fs.realpathSync(graph.rootPath);
        matchesProject =
          isPathStrictlyInside(realGfRoot, realProject) || isPathStrictlyInside(realProject, realGfRoot);
      }

      if (!matchesProject && Array.isArray(graph.nodes)) {
        matchesProject = graph.nodes.some((n: any) => {
          if (typeof n?.file !== 'string' || !fs.existsSync(n.file)) return false;
          try {
            const realNodeFile = fs.realpathSync(n.file);
            return isPathStrictlyInside(realNodeFile, realProject);
          } catch {
            return false;
          }
        });
      }

      const normalizeFile = (f: string) => {
        try {
          const rel = path.relative(realProject, fs.realpathSync(f)).replace(/\\/g, '/');
          return rel.startsWith('..') ? path.basename(f) : rel;
        } catch {
          return f;
        }
      };

      const nodes = (graph.nodes || []).map((n: any) => ({
        id: n.id,
        name: n.name,
        label: n.label,
        type: n.type,
        file: normalizeFile(n.file || ''),
        line: n.line,
        httpMethod: n.httpMethod,
        routePath: n.routePath,
        responseShape: n.responseShape,
        hasTryCatch: n.hasTryCatch,
      }));

      const edges = (graph.edges || []).map((e: any) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        type: e.type,
        file: normalizeFile(e.file || ''),
        line: e.line,
        confidence: e.confidence,
        isTryCatchGuarded: e.isTryCatchGuarded,
        destructuredFields: e.destructuredFields,
      }));

      const unresolvedCallSites = (data.unresolved || []).map((u: any) => ({
        file: normalizeFile(u.file || ''),
        line: u.line,
        callerComponent: u.callerComponent,
        expression: u.expression,
        reason: u.reason,
      }));

      return {
        available: true,
        url: this.baseUrl,
        matchesProject,
        summary: graph.summary || null,
        nodes: matchesProject ? nodes : [],
        edges: matchesProject ? edges : [],
        unresolvedCallSites: matchesProject ? unresolvedCallSites : [],
        reason: matchesProject
          ? `Connected to live GraphFlow (${this.baseUrl}) and reused ${nodes.length} nodes / ${edges.length} edges.`
          : `GraphFlow is running at ${this.baseUrl} for a different directory; using standalone AST analysis for ${projectRoot}.`,
      };
    } catch {
      return {
        available: false,
        url: this.baseUrl,
        matchesProject: false,
        summary: null,
        nodes: [],
        edges: [],
        unresolvedCallSites: [],
        reason: `GraphFlow not detected at ${this.baseUrl}; running standalone AST analysis independently.`,
      };
    }
  }

  public async runGraphFlowSimulation(
    targetNodeId: string,
    action: 'remove_route' | 'service_fail' | 'db_fail' | 'dependency_removed' | 'latency_increase' | 'field_rename',
  ): Promise<any | null> {
    if (this.disabled || !this.baseUrl) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${this.baseUrl}/api/simulate`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetNodeId,
          action,
          name: `MCP Blast Radius Check: ${action} on ${targetNodeId}`,
        }),
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data: any = await res.json();
      return data?.success ? data.result : null;
    } catch {
      return null;
    }
  }

  public async runGraphFlowDiff(options: {
    repoUrl?: string;
    branch?: string;
    presetComparison?: string;
  }): Promise<any | null> {
    if (this.disabled || !this.baseUrl) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`${this.baseUrl}/api/diff/compare`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data: any = await res.json();
      return data?.success ? data.diff : null;
    } catch {
      return null;
    }
  }

  public async runGraphFlowContractDrift(mode: 'local' | 'drift-example' = 'local'): Promise<any | null> {
    if (this.disabled || !this.baseUrl) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${this.baseUrl}/api/contracts/drift?mode=${encodeURIComponent(mode)}`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data: any = await res.json();
      return data?.success ? data.report : null;
    } catch {
      return null;
    }
  }
}
