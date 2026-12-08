import fs from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { StandaloneArchitectureAnalyzer } from './analyzer.js';
import { GraphFlowBridge } from './graphflowBridge.js';
import {
  analyzeDiffAndHighlightGraph,
  buildContractDriftBundle,
  buildGraphFlowBlastRadiusBundle,
  buildStandaloneBlastRadiusBundle,
} from './visualExplainer.js';
import {
  redactSensitiveText,
  resolveAllowedRoots,
  resolveProjectRoot,
  resolveSafeFileInsideRoot,
} from './security.js';
import { ProjectArchitectureAnalysis } from './types.js';

export interface ArchifyMcpServerOptions {
  allowedRoots: string[];
  graphflowUrl?: string;
  disableGraphflow?: boolean;
  analysisCache?: Map<string, ProjectArchitectureAnalysis>;
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export function createArchifyMcpServer(options: ArchifyMcpServerOptions) {
  const allowedRoots = resolveAllowedRoots(options.allowedRoots);
  const analyzer = new StandaloneArchitectureAnalyzer();
  const graphflowBridge = new GraphFlowBridge({
    graphflowUrl: options.graphflowUrl,
    disabled: options.disableGraphflow,
  });

  const analysisCache = options.analysisCache || new Map<string, ProjectArchitectureAnalysis>();

  async function getAnalysis(requestedRoot?: string, forceRescan = false): Promise<ProjectArchitectureAnalysis> {
    const resolvedRoot = resolveProjectRoot(requestedRoot, allowedRoots);
    if (!forceRescan && analysisCache.has(resolvedRoot)) {
      return analysisCache.get(resolvedRoot)!;
    }
    const graphflowData = await graphflowBridge.fetchGraphData(resolvedRoot);
    const analysis = analyzer.analyze(resolvedRoot, graphflowData);
    analysisCache.set(resolvedRoot, analysis);
    return analysis;
  }

  const server = new McpServer(
    {
      name: 'archify-architecture-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    },
  );

  // 1. analyze_project_architecture
  server.registerTool(
    'analyze_project_architecture',
    {
      title: 'Analyze Project Architecture',
      description:
        'Scans an allowed project directory using AST analysis (and reuses live GraphFlow graph data when available) to return architectural layers, modules, hotspots, findings, and entry points.',
      inputSchema: {
        projectRoot: z
          .string()
          .optional()
          .describe('Project directory inside configured allowed roots. Defaults to the primary configured root.'),
        forceRescan: z
          .boolean()
          .optional()
          .describe('Bypass cached analysis and re-scan the project files from disk.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ projectRoot, forceRescan }) => {
      try {
        const analysis = await getAnalysis(projectRoot, Boolean(forceRescan));
        const payload = {
          projectName: analysis.projectName,
          projectRoot: analysis.projectRoot,
          analyzedAt: analysis.analyzedAt,
          dataSource: analysis.source,
          stats: analysis.stats,
          hotspots: analysis.hotspots.map((m) => ({
            id: m.id,
            layer: m.layer,
            fileCount: m.fileCount,
            loc: m.loc,
            fanIn: m.fanIn,
            fanOut: m.fanOut,
            instability: m.instability,
            entryFiles: m.entryFiles,
          })),
          findings: analysis.findings.slice(0, 15),
          externalPackages: analysis.externalPackages.slice(0, 40),
          graphflowIntegration: {
            available: analysis.graphflow.available,
            matchesProject: analysis.graphflow.matchesProject,
            reason: analysis.graphflow.reason,
            nodeCount: analysis.graphflow.nodes.length,
            edgeCount: analysis.graphflow.edges.length,
            unresolvedCount: analysis.graphflow.unresolvedCallSites.length,
          },
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Failed to analyze project architecture.' }],
        };
      }
    },
  );

  // 2. list_modules_and_components
  server.registerTool(
    'list_modules_and_components',
    {
      title: 'List Modules and Components',
      description:
        'Lists discovered modules, source files, React components, API routes, backend services, or database access points with optional layer/type/search filters.',
      inputSchema: {
        projectRoot: z.string().optional().describe('Allowed project directory to inspect.'),
        kind: z
          .enum(['modules', 'files', 'components', 'routes', 'db-calls', 'graphflow-nodes'])
          .optional()
          .default('modules')
          .describe('What architectural elements to list.'),
        layer: z
          .enum(['frontend', 'api', 'service', 'database', 'shared', 'config', 'other'])
          .optional()
          .describe('Filter results to a specific architectural layer.'),
        search: z.string().optional().describe('Case-insensitive substring filter on name, id, or file path.'),
        limit: z.number().int().min(1).max(200).optional().default(50),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ projectRoot, kind = 'modules', layer, search, limit = 50 }) => {
      try {
        const analysis = await getAnalysis(projectRoot);
        const q = (search || '').trim().toLowerCase();

        let items: any[] = [];
        if (kind === 'modules') {
          items = analysis.modules
            .filter((m) => (!layer || m.layer === layer) && (!q || m.id.toLowerCase().includes(q)))
            .map((m) => ({
              id: m.id,
              layer: m.layer,
              fileCount: m.fileCount,
              loc: m.loc,
              fanIn: m.fanIn,
              fanOut: m.fanOut,
              instability: m.instability,
              entryFiles: m.entryFiles,
              exports: m.exportsSummary,
            }));
        } else if (kind === 'files') {
          items = analysis.files
            .filter((f) => (!layer || f.layer === layer) && (!q || f.relativePath.toLowerCase().includes(q)))
            .map((f) => ({
              file: f.relativePath,
              moduleId: f.moduleId,
              layer: f.layer,
              language: f.language,
              loc: f.loc,
              exports: f.exports,
              symbolCount: f.symbols.length,
            }));
        } else if (kind === 'components') {
          items = analysis.files
            .flatMap((f) =>
              f.symbols
                .filter((s) => s.kind === 'component')
                .map((s) => ({
                  name: s.name,
                  file: f.relativePath,
                  line: s.line,
                  endLine: s.endLine,
                  apiCalls: f.apiCalls.filter((c) => c.callerSymbol === s.name),
                })),
            )
            .filter((c) => !q || c.name.toLowerCase().includes(q) || c.file.toLowerCase().includes(q));
        } else if (kind === 'routes') {
          items = analysis.files
            .flatMap((f) =>
              f.routes.map((r) => ({
                method: r.method,
                path: r.path,
                file: f.relativePath,
                line: r.line,
                endLine: r.endLine,
              })),
            )
            .filter((r) => !q || r.path.toLowerCase().includes(q) || r.file.toLowerCase().includes(q));
        } else if (kind === 'db-calls') {
          items = analysis.files
            .flatMap((f) =>
              f.dbCalls.map((d) => ({
                expression: d.expression,
                target: d.target,
                operation: d.operation,
                file: f.relativePath,
                line: d.line,
              })),
            )
            .filter((d) => !q || d.expression.toLowerCase().includes(q) || d.file.toLowerCase().includes(q));
        } else if (kind === 'graphflow-nodes') {
          items = analysis.graphflow.nodes.filter(
            (n) => !q || n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q) || n.file.toLowerCase().includes(q),
          );
        }

        const sliced = items.slice(0, limit);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  kind,
                  totalMatched: items.length,
                  returned: sliced.length,
                  dataSource: analysis.source,
                  items: sliced,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Failed to list architectural elements.' }],
        };
      }
    },
  );

  // 3. get_dependency_graph
  server.registerTool(
    'get_dependency_graph',
    {
      title: 'Get Dependency Graph',
      description:
        'Returns the project dependency graph at module, file, or full-stack GraphFlow scope in structured JSON, Mermaid flowchart syntax, or Archify Architecture IR JSON.',
      inputSchema: {
        projectRoot: z.string().optional().describe('Allowed project directory.'),
        scope: z
          .enum(['modules', 'files', 'fullstack'])
          .optional()
          .default('modules')
          .describe('Granularity of the dependency graph. "fullstack" uses live GraphFlow nodes/edges when available.'),
        format: z
          .enum(['json', 'mermaid', 'archify-ir'])
          .optional()
          .default('mermaid')
          .describe('Output format for creating or inspecting diagrams.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ projectRoot, scope = 'modules', format = 'mermaid' }) => {
      try {
        const analysis = await getAnalysis(projectRoot);

        if (format === 'mermaid') {
          const effectiveScope =
            scope === 'fullstack' && !(analysis.graphflow.available && analysis.graphflow.matchesProject)
              ? 'modules'
              : scope;
          const mermaid = analyzer.generateMermaid(analysis, effectiveScope);
          const note =
            scope === 'fullstack' && effectiveScope !== 'fullstack'
              ? '// Note: Live GraphFlow not active for this root; showing standalone module architecture graph.\n'
              : '';
          return {
            content: [{ type: 'text', text: `${note}${mermaid}` }],
          };
        }

        if (format === 'archify-ir') {
          const ir = analyzer.generateArchifyIr(analysis);
          return {
            content: [{ type: 'text', text: JSON.stringify(ir, null, 2) }],
          };
        }

        // format === 'json'
        if (scope === 'fullstack' && analysis.graphflow.available && analysis.graphflow.matchesProject) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    scope: 'fullstack',
                    source: 'graphflow-live',
                    summary: analysis.graphflow.summary,
                    nodes: analysis.graphflow.nodes,
                    edges: analysis.graphflow.edges,
                    unresolvedCallSites: analysis.graphflow.unresolvedCallSites,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        if (scope === 'files') {
          const edges = analysis.files.flatMap((f) =>
            f.imports
              .filter((i) => i.resolvedFile)
              .map((i) => ({ from: f.relativePath, to: i.resolvedFile!, line: i.line, kind: i.kind })),
          );
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    scope: 'files',
                    source: 'standalone-ast',
                    nodeCount: analysis.files.length,
                    edgeCount: edges.length,
                    nodes: analysis.files.map((f) => ({
                      id: f.relativePath,
                      layer: f.layer,
                      moduleId: f.moduleId,
                      loc: f.loc,
                    })),
                    edges,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  scope: 'modules',
                  source: analysis.source,
                  nodes: analysis.modules,
                  edges: analysis.moduleEdges,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Failed to build dependency graph.' }],
        };
      }
    },
  );

  // 4. inspect_module_or_file
  server.registerTool(
    'inspect_module_or_file',
    {
      title: 'Inspect Module or File',
      description:
        'Deep-dives into a specific module ID or relative file path, showing its exports, symbols, incoming dependents, outgoing imports, API/DB signals, and GraphFlow links.',
      inputSchema: {
        target: z.string().min(1).describe('Module ID (e.g. "src/components") or file path (e.g. "server.ts").'),
        projectRoot: z.string().optional().describe('Allowed project directory.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ target, projectRoot }) => {
      try {
        const analysis = await getAnalysis(projectRoot);
        const query = target.trim().toLowerCase();

        const fileMatch =
          analysis.files.find((f) => f.relativePath.toLowerCase() === query) ||
          analysis.files.find((f) => f.relativePath.toLowerCase().endsWith(`/${query}`));

        if (fileMatch) {
          const incomingFiles = analysis.files
            .filter((f) => f.imports.some((i) => i.resolvedFile === fileMatch.relativePath))
            .map((f) => ({
              file: f.relativePath,
              lines: f.imports.filter((i) => i.resolvedFile === fileMatch.relativePath).map((i) => i.line),
            }));

          const graphflowMatches = analysis.graphflow.nodes.filter(
            (n) => n.file === fileMatch.relativePath || n.file.endsWith(`/${fileMatch.relativePath}`),
          );

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    kind: 'file',
                    file: fileMatch.relativePath,
                    moduleId: fileMatch.moduleId,
                    layer: fileMatch.layer,
                    language: fileMatch.language,
                    loc: fileMatch.loc,
                    exports: fileMatch.exports,
                    symbols: fileMatch.symbols,
                    outgoingInternalImports: fileMatch.imports.filter((i) => i.resolvedFile),
                    outgoingExternalPackages: fileMatch.externalDependencies,
                    incomingDependents: incomingFiles,
                    apiCalls: fileMatch.apiCalls,
                    routes: fileMatch.routes,
                    dbCalls: fileMatch.dbCalls,
                    graphflowNodes: graphflowMatches,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        const modMatch =
          analysis.modules.find((m) => m.id.toLowerCase() === query) ||
          analysis.modules.find((m) => m.id.toLowerCase().includes(query));

        if (!modMatch) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `No file or module matched "${target}". Call list_modules_and_components to browse valid IDs.`,
              },
            ],
          };
        }

        const incomingEdges = analysis.moduleEdges.filter((e) => e.to === modMatch.id);
        const outgoingEdges = analysis.moduleEdges.filter((e) => e.from === modMatch.id);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  kind: 'module',
                  module: modMatch,
                  incomingDependencies: incomingEdges,
                  outgoingDependencies: outgoingEdges,
                  filesDetails: analysis.files
                    .filter((f) => f.moduleId === modMatch.id)
                    .map((f) => ({
                      file: f.relativePath,
                      layer: f.layer,
                      loc: f.loc,
                      exports: f.exports,
                      symbolsCount: f.symbols.length,
                    })),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Inspection failed.' }],
        };
      }
    },
  );

  // 5. get_source_context
  server.registerTool(
    'get_source_context',
    {
      title: 'Get Bounded Source Context',
      description:
        'Reads a safe, bounded slice of source code (with line numbers) inside an allowed project root. Automatically blocks secret files and redacts tokens.',
      inputSchema: {
        filePath: z.string().min(1).describe('Relative file path inside the project root.'),
        projectRoot: z.string().optional().describe('Allowed project directory.'),
        symbolName: z.string().optional().describe('Optional symbol/function/component name to center the snippet around.'),
        startLine: z.number().int().min(1).optional().describe('1-based starting line number (default 1).'),
        endLine: z.number().int().min(1).optional().describe('1-based ending line number (max 150 lines per call).'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ filePath, projectRoot, symbolName, startLine, endLine }) => {
      try {
        const resolvedRoot = resolveProjectRoot(projectRoot, allowedRoots);
        const { realPath, relativePath } = resolveSafeFileInsideRoot(resolvedRoot, filePath);

        const rawContent = fs.readFileSync(realPath, 'utf8');
        const allLines = rawContent.split(/\r\n|\n|\r/);

        let from = startLine || 1;
        let to = endLine || Math.min(allLines.length, from + 80 - 1);

        if (symbolName) {
          const analysis = await getAnalysis(resolvedRoot);
          const analyzed = analysis.files.find((f) => f.relativePath === relativePath);
          const sym = analyzed?.symbols.find((s) => s.name.toLowerCase() === symbolName.trim().toLowerCase());
          if (sym) {
            from = Math.max(1, sym.line - 3);
            to = Math.min(allLines.length, Math.max(sym.endLine + 3, from + 40));
          }
        }

        from = Math.max(1, Math.min(from, allLines.length));
        to = Math.max(from, Math.min(to, Math.min(allLines.length, from + 150 - 1)));

        const numberedSlice = allLines
          .slice(from - 1, to)
          .map((lineText, idx) => `${String(from + idx).padStart(4, ' ')} | ${lineText}`)
          .join('\n');

        const safeSnippet = redactSensitiveText(numberedSlice);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  file: relativePath,
                  totalLines: allLines.length,
                  startLine: from,
                  endLine: to,
                  code: safeSnippet,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Could not read source context.' }],
        };
      }
    },
  );

  // 6. analyze_impact_blast_radius
  server.registerTool(
    'analyze_impact_blast_radius',
    {
      title: 'Analyze Impact / Blast Radius (with Highlighted Graph)',
      description:
        'Analyzes what parts of the application break or degrade when a module, file, component, API route, service, or database element is modified or deleted. Returns BOTH structured impact data AND a color-highlighted Mermaid graph + Archify IR + plain-English explanation.',
      inputSchema: {
        target: z
          .string()
          .min(1)
          .describe('Module ID, relative file path, component/route name, or GraphFlow node ID (e.g. "route:GET:/api/users/:id").'),
        action: z
          .enum(['remove_route', 'service_fail', 'db_fail', 'dependency_removed', 'latency_increase', 'field_rename'])
          .optional()
          .default('dependency_removed')
          .describe('Change scenario to simulate.'),
        projectRoot: z.string().optional().describe('Allowed project directory.'),
        format: z
          .enum(['bundle', 'markdown', 'json'])
          .optional()
          .default('bundle')
          .describe('"bundle" returns structured impact + highlighted Mermaid + Archify IR + plain-English explanation; "markdown" returns ready-to-render explanatory report.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ target, action = 'dependency_removed', projectRoot, format = 'bundle' }) => {
      try {
        const analysis = await getAnalysis(projectRoot);

        // Prefer live GraphFlow simulation if GraphFlow matches this project and target matches a GraphFlow node
        if (analysis.graphflow.available && analysis.graphflow.matchesProject) {
          const q = target.trim().toLowerCase();
          const gfNode =
            analysis.graphflow.nodes.find((n) => n.id.toLowerCase() === q) ||
            analysis.graphflow.nodes.find((n) => n.name.toLowerCase() === q) ||
            analysis.graphflow.nodes.find((n) => n.name.toLowerCase().includes(q) || n.file.toLowerCase().endsWith(`/${q}`) || n.file.toLowerCase() === q);

          if (gfNode) {
            const effectiveAction =
              action === 'dependency_removed'
                ? gfNode.type === 'route'
                  ? 'remove_route'
                  : gfNode.type === 'db-access-point'
                    ? 'db_fail'
                    : gfNode.type === 'service-function'
                      ? 'service_fail'
                      : 'dependency_removed'
                : action;

            const simResult = await graphflowBridge.runGraphFlowSimulation(gfNode.id, effectiveAction);
            if (simResult) {
              const impactedNodes = Object.values(simResult.nodes || {})
                .filter((r: any) => r.status !== 'Safe')
                .map((r: any) => ({
                  id: r.nodeId,
                  name: r.node?.name,
                  type: r.node?.type,
                  status: r.status,
                  reason: r.reason,
                  path: r.propagationPath,
                }));

              const visuals = buildGraphFlowBlastRadiusBundle(analysis, simResult, gfNode, effectiveAction);

              if (format === 'markdown') {
                return {
                  content: [{ type: 'text', text: visuals.explanationMarkdown }],
                };
              }

              return {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify(
                      {
                        source: 'graphflow-live-simulation',
                        targetNode: gfNode,
                        action: effectiveAction,
                        statusCounts: simResult.statusCounts,
                        affectedComponentCount: simResult.affectedComponentCount,
                        maxPropagationDepth: simResult.maxPropagationDepth,
                        impactedNodes,
                        mermaidHighlighted: visuals.mermaidHighlighted,
                        archifyIr: visuals.archifyIr,
                        explanationMarkdown: visuals.explanationMarkdown,
                      },
                      null,
                      2,
                    ),
                  },
                ],
              };
            }
          }
        }

        const standaloneImpact = analyzer.computeStandaloneBlastRadius(analysis, target);
        const visuals = buildStandaloneBlastRadiusBundle(analysis, standaloneImpact);

        if (format === 'markdown') {
          return {
            content: [{ type: 'text', text: visuals.explanationMarkdown }],
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  source: 'standalone-ast-blast-radius',
                  ...standaloneImpact,
                  mermaidHighlighted: visuals.mermaidHighlighted,
                  archifyIr: visuals.archifyIr,
                  explanationMarkdown: visuals.explanationMarkdown,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Blast radius analysis failed.' }],
        };
      }
    },
  );

  // 7. analyze_diff_and_highlight_graph
  server.registerTool(
    'analyze_diff_and_highlight_graph',
    {
      title: 'Analyze Diff & Highlight Changes on Graph',
      description:
        'Compares local code against Git (uncommitted changes or a base branch), explicit changed files, or a public GitHub repo (via GraphFlow), highlights Added/Deleted/Modified/Impacted nodes on a Mermaid graph and Archify IR, and produces a plain-English summary.',
      inputSchema: {
        projectRoot: z.string().optional().describe('Allowed project directory.'),
        baseRef: z.string().optional().describe('Optional Git branch/commit ref to diff against (e.g. "main" or "HEAD~1").'),
        changedTargets: z
          .array(z.string())
          .optional()
          .describe('Optional explicit list of modified/deleted file paths or modules to trace downstream impact for.'),
        repoUrl: z.string().optional().describe('Optional public GitHub repo ("owner/repo") when connected to live GraphFlow.'),
        branch: z.string().optional().describe('GitHub branch name (default "main").'),
        presetComparison: z.string().optional().describe('Optional GraphFlow test branch snapshot id.'),
        format: z
          .enum(['bundle', 'markdown'])
          .optional()
          .default('bundle')
          .describe('"bundle" returns structured diff + highlighted Mermaid + Archify IR; "markdown" returns explanatory Markdown with embedded graph.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ projectRoot, baseRef, changedTargets, repoUrl, branch, presetComparison, format = 'bundle' }) => {
      try {
        const analysis = await getAnalysis(projectRoot);
        let graphflowDiff: any = null;
        if (analysis.graphflow.available && analysis.graphflow.matchesProject && (repoUrl || presetComparison)) {
          graphflowDiff = await graphflowBridge.runGraphFlowDiff({ repoUrl, branch, presetComparison });
        }

        const diffBundle = analyzeDiffAndHighlightGraph(analysis, {
          baseRef,
          changedTargets,
          graphflowDiff,
        });

        if (format === 'markdown') {
          return {
            content: [{ type: 'text', text: diffBundle.explanationMarkdown }],
          };
        }

        return {
          content: [{ type: 'text', text: JSON.stringify(diffBundle, null, 2) }],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Diff analysis failed.' }],
        };
      }
    },
  );

  // 8. analyze_api_contracts_and_drift
  server.registerTool(
    'analyze_api_contracts_and_drift',
    {
      title: 'Analyze API Contract Drift & Unresolved Calls',
      description:
        'Checks frontend API calls against backend Express routes and response fields to catch missing routes, schema field drift, and dynamic/unresolved calls, returning a color-highlighted Mermaid graph and plain-English explanation.',
      inputSchema: {
        projectRoot: z.string().optional().describe('Allowed project directory.'),
        mode: z.enum(['local', 'drift-example']).optional().default('local'),
        format: z.enum(['bundle', 'markdown']).optional().default('bundle'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ projectRoot, mode = 'local', format = 'bundle' }) => {
      try {
        const analysis = await getAnalysis(projectRoot);
        let graphflowReport: any = null;
        if (analysis.graphflow.available && analysis.graphflow.matchesProject) {
          graphflowReport = await graphflowBridge.runGraphFlowContractDrift(mode);
        }

        const driftBundle = buildContractDriftBundle(analysis, graphflowReport);
        if (format === 'markdown') {
          return {
            content: [{ type: 'text', text: driftBundle.explanationMarkdown }],
          };
        }
        return {
          content: [{ type: 'text', text: JSON.stringify(driftBundle, null, 2) }],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'API contract drift analysis failed.' }],
        };
      }
    },
  );

  // 9. generate_explanatory_graph
  server.registerTool(
    'generate_explanatory_graph',
    {
      title: 'Generate Visual Explanatory Graph',
      description:
        'Generates a complete, user-friendly visual Mermaid diagram + Archify IR + plain-English explanation for system overview, what-if blast radius, git/GitHub diff, or API contract drift so the AI agent can explain changes visually to the user.',
      inputSchema: {
        focus: z
          .enum(['overview', 'blast-radius', 'diff', 'contracts'])
          .optional()
          .default('overview')
          .describe('Type of visual explanation to produce.'),
        target: z.string().optional().describe('Target node/file/module (required for focus="blast-radius").'),
        action: z
          .enum(['remove_route', 'service_fail', 'db_fail', 'dependency_removed', 'latency_increase', 'field_rename'])
          .optional()
          .default('dependency_removed'),
        baseRef: z.string().optional().describe('Optional Git ref for focus="diff".'),
        projectRoot: z.string().optional().describe('Allowed project directory.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ focus = 'overview', target, action = 'dependency_removed', baseRef, projectRoot }) => {
      try {
        const analysis = await getAnalysis(projectRoot);

        if (focus === 'blast-radius') {
          if (!target || !target.trim()) {
            throw new Error('Please provide a "target" (route, component, file, or module) when focus is "blast-radius".');
          }
          if (analysis.graphflow.available && analysis.graphflow.matchesProject) {
            const q = target.trim().toLowerCase();
            const gfNode =
              analysis.graphflow.nodes.find((n) => n.id.toLowerCase() === q) ||
              analysis.graphflow.nodes.find((n) => n.name.toLowerCase() === q) ||
              analysis.graphflow.nodes.find((n) => n.name.toLowerCase().includes(q));
            if (gfNode) {
              const simResult = await graphflowBridge.runGraphFlowSimulation(gfNode.id, action);
              if (simResult) {
                const visuals = buildGraphFlowBlastRadiusBundle(analysis, simResult, gfNode, action);
                return { content: [{ type: 'text', text: visuals.explanationMarkdown }] };
              }
            }
          }
          const standaloneImpact = analyzer.computeStandaloneBlastRadius(analysis, target);
          const visuals = buildStandaloneBlastRadiusBundle(analysis, standaloneImpact);
          return { content: [{ type: 'text', text: visuals.explanationMarkdown }] };
        }

        if (focus === 'diff') {
          const diffBundle = analyzeDiffAndHighlightGraph(analysis, { baseRef });
          return { content: [{ type: 'text', text: diffBundle.explanationMarkdown }] };
        }

        if (focus === 'contracts') {
          let graphflowReport: any = null;
          if (analysis.graphflow.available && analysis.graphflow.matchesProject) {
            graphflowReport = await graphflowBridge.runGraphFlowContractDrift('local');
          }
          const driftBundle = buildContractDriftBundle(analysis, graphflowReport);
          return { content: [{ type: 'text', text: driftBundle.explanationMarkdown }] };
        }

        const scope = analysis.graphflow.available && analysis.graphflow.matchesProject ? 'fullstack' : 'modules';
        const mermaid = analyzer.generateMermaid(analysis, scope);
        const markdown = [
          `## ${analysis.projectName} — Visual Architecture Explanation`,
          `- **Files Scanned:** ${analysis.stats.totalFiles} (${analysis.stats.totalLoc.toLocaleString()} LOC)`,
          `- **Modules:** ${analysis.stats.totalModules} across layers (${Object.entries(analysis.stats.layers).filter(([, c]) => c > 0).map(([l, c]) => `${l}: ${c}`).join(', ')})`,
          `- **Top Hotspots:** ${analysis.hotspots.slice(0, 4).map((h) => `${h.id} (fan-in ${h.fanIn})`).join(', ') || 'none'}`,
          '',
          '### Architecture Flow Diagram',
          '```mermaid',
          mermaid,
          '```',
        ].join('\n');

        return { content: [{ type: 'text', text: markdown }] };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Failed to generate visual explanation.' }],
        };
      }
    },
  );

  // 7. answer_architecture_question
  server.registerTool(
    'answer_architecture_question',
    {
      title: 'Answer Architecture Question',
      description:
        'Answers architectural questions about how the project works, request flows, hotspots, coupling, APIs, and database dependencies using grounded static analysis evidence.',
      inputSchema: {
        question: z.string().min(3).describe('Natural-language architecture question to investigate.'),
        projectRoot: z.string().optional().describe('Allowed project directory.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ question, projectRoot }) => {
      try {
        const analysis = await getAnalysis(projectRoot);
        const answer = analyzer.answerQuestion(analysis, question);
        return {
          content: [{ type: 'text', text: JSON.stringify(answer, null, 2) }],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Failed to answer architecture question.' }],
        };
      }
    },
  );

  // 8. generate_architecture_docs
  server.registerTool(
    'generate_architecture_docs',
    {
      title: 'Generate Architecture Documentation',
      description:
        'Generates comprehensive Markdown architecture documentation (system overview, layers table, Mermaid dependency diagram, module catalog, and structural findings) without modifying any files.',
      inputSchema: {
        projectRoot: z.string().optional().describe('Allowed project directory.'),
        includeMermaid: z.boolean().optional().default(true).describe('Include embedded Mermaid flowchart.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ projectRoot, includeMermaid = true }) => {
      try {
        const analysis = await getAnalysis(projectRoot);
        const markdown = analyzer.generateMarkdownDocs(analysis, includeMermaid);
        return {
          content: [{ type: 'text', text: markdown }],
        };
      } catch (err: any) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Failed to generate architecture documentation.' }],
        };
      }
    },
  );

  // Resources
  server.registerResource(
    'allowed-roots',
    'archify://allowed-roots',
    {
      title: 'Allowed Project Roots',
      description: 'Explicitly permitted directories that this read-only MCP server can analyze.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify({ allowedRoots }, null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    'architecture-summary',
    'archify://architecture/summary',
    {
      title: 'Primary Project Architecture Summary',
      description: 'Markdown architecture overview for the primary configured project root.',
      mimeType: 'text/markdown',
    },
    async (uri) => {
      const analysis = await getAnalysis(allowedRoots[0]);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: analyzer.generateMarkdownDocs(analysis, true),
          },
        ],
      };
    },
  );

  server.registerResource(
    'architecture-mermaid',
    'archify://architecture/mermaid',
    {
      title: 'Primary Project Mermaid Dependency Graph',
      description: 'Mermaid flowchart representing the module architecture of the primary configured project root.',
      mimeType: 'text/plain',
    },
    async (uri) => {
      const analysis = await getAnalysis(allowedRoots[0]);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/plain',
            text: analyzer.generateMermaid(analysis, 'modules'),
          },
        ],
      };
    },
  );

  // Prompts
  server.registerPrompt(
    'explore-architecture',
    {
      title: 'Explore Project Architecture',
      description: 'Guided multi-step prompt instructing an AI agent how to map and understand a project using archify-mcp.',
      argsSchema: {
        focusArea: z.string().optional().describe('Optional subsystem or feature to focus on (e.g. "payments", "auth").'),
      },
    },
    async ({ focusArea }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              'Explore this project architecture systematically using the Archify MCP tools:',
              '1. Call `analyze_project_architecture` first to get the high-level stats, hotspots, and whether live GraphFlow data is available.',
              '2. Call `get_dependency_graph` (with `format: "mermaid"` or `format: "archify-ir"`) to map out the module and full-stack relationships.',
              focusArea
                ? `3. Filter modules and components around "${focusArea}" with \`list_modules_and_components\` and inspect key files via \`inspect_module_or_file\`.`
                : '3. Inspect the top hotspot modules using `inspect_module_or_file` and check risky changes with `analyze_impact_blast_radius`.',
              '4. Retrieve targeted source lines with `get_source_context` before explaining the architecture.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'document-architecture',
    {
      title: 'Generate Architecture Documentation',
      description: 'Creates structured architecture documentation and diagrams for the configured project.',
    },
    async () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Use `analyze_project_architecture`, `get_dependency_graph` (mermaid + archify-ir), and `generate_architecture_docs` to produce clear developer architecture documentation.',
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'explain-change-impact',
    {
      title: 'Explain Change Impact & Highlight Graph',
      description: 'Guides the AI agent to simulate blast radius or diff changes and present a highlighted Mermaid graph + plain-English explanation to the user.',
      argsSchema: {
        target: z.string().optional().describe('Component, API route, service, database query, or file the user wants to modify.'),
      },
    },
    async ({ target }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              target
                ? `The user wants to know what happens if "${target}" is changed or removed.`
                : 'The user wants to understand what changes affect the codebase.',
              '1. Call `analyze_impact_blast_radius` (with `target` and `format: "bundle"`) or `analyze_diff_and_highlight_graph` if comparing git/branch changes.',
              '2. Always include the returned `mermaidHighlighted` diagram in a ```mermaid``` block so the user visually sees the highlighted Target Node, Breaking Nodes, Safe Fallbacks, and Impacted Edges.',
              '3. Explain in simple, plain English what will break, what has a safe try/catch fallback, and which files are unaffected.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  return { server, allowedRoots };
}
