export type ArchitectureLayer =
  | 'frontend'
  | 'api'
  | 'service'
  | 'database'
  | 'shared'
  | 'config'
  | 'docs'
  | 'other';

export type SupportedLanguage = 'typescript' | 'javascript' | 'python' | 'go' | 'java' | 'rust' | 'unknown';

export interface FileSymbol {
  name: string;
  kind: 'component' | 'function' | 'class' | 'route' | 'interface' | 'variable';
  line: number;
  endLine: number;
  exported: boolean;
}

export interface FileImportRef {
  specifier: string;
  resolvedFile: string | null;
  externalPackage: string | null;
  kind: 'static' | 'dynamic' | 'type-only';
  line: number;
}

export interface ApiCallInfo {
  callerSymbol: string;
  httpMethod: string;
  targetPattern: string;
  line: number;
  isDynamic: boolean;
  destructuredFields: string[];
}

export interface RouteDefinitionInfo {
  method: string;
  path: string;
  line: number;
  endLine: number;
  servicesReferenced: string[];
}

export interface DbCallInfo {
  expression: string;
  target: string;
  operation: string;
  line: number;
}

export interface AnalyzedFile {
  relativePath: string;
  language: SupportedLanguage;
  layer: ArchitectureLayer;
  moduleId: string;
  loc: number;
  exports: string[];
  symbols: FileSymbol[];
  imports: FileImportRef[];
  externalDependencies: string[];
  apiCalls: ApiCallInfo[];
  routes: RouteDefinitionInfo[];
  dbCalls: DbCallInfo[];
  parseErrors: string[];
}

export interface ModuleNode {
  id: string;
  label: string;
  path: string;
  layer: ArchitectureLayer;
  files: string[];
  fileCount: number;
  loc: number;
  fanIn: number;
  fanOut: number;
  instability: number | null;
  readingWeight: number;
  entryFiles: string[];
  exportsSummary: string[];
}

export interface ModuleEdge {
  from: string;
  to: string;
  weight: number;
  evidence: Array<{
    fromFile: string;
    toFile: string;
    line: number;
    kind: string;
  }>;
}

export interface ArchitecturalFinding {
  id: string;
  severity: 'info' | 'warning' | 'risk';
  category: 'cycle' | 'hotspot' | 'coupling' | 'dynamic-dependency' | 'layering' | 'orphan';
  title: string;
  description: string;
  affected: string[];
}

export interface GraphFlowNodeSummary {
  id: string;
  name: string;
  label: string;
  type: string;
  file: string;
  line: number;
  httpMethod?: string;
  routePath?: string;
  responseShape?: Record<string, string>;
  hasTryCatch?: boolean;
}

export interface GraphFlowEdgeSummary {
  id: string;
  source: string;
  target: string;
  type: string;
  file: string;
  line: number;
  confidence: string;
  isTryCatchGuarded?: boolean;
  destructuredFields?: string[];
}

export interface GraphFlowIntegrationData {
  available: boolean;
  url: string | null;
  matchesProject: boolean;
  summary: Record<string, any> | null;
  nodes: GraphFlowNodeSummary[];
  edges: GraphFlowEdgeSummary[];
  unresolvedCallSites: Array<{
    file: string;
    line: number;
    callerComponent: string;
    expression: string;
    reason: string;
  }>;
  reason: string;
}

export interface ProjectArchitectureAnalysis {
  projectRoot: string;
  projectName: string;
  analyzedAt: string;
  source: 'graphflow+standalone' | 'standalone-ast';
  stats: {
    totalFiles: number;
    totalLoc: number;
    totalModules: number;
    totalModuleEdges: number;
    languages: Record<string, number>;
    layers: Record<ArchitectureLayer, number>;
    externalPackagesCount: number;
    findingsCount: number;
  };
  files: AnalyzedFile[];
  modules: ModuleNode[];
  moduleEdges: ModuleEdge[];
  hotspots: ModuleNode[];
  findings: ArchitecturalFinding[];
  externalPackages: string[];
  graphflow: GraphFlowIntegrationData;
}
