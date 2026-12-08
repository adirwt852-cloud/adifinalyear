import fs from 'node:fs';
import path from 'node:path';
import * as parser from '@babel/parser';
import traversePkg from '@babel/traverse';
import {
  AnalyzedFile,
  ApiCallInfo,
  ArchitecturalFinding,
  ArchitectureLayer,
  DbCallInfo,
  FileImportRef,
  FileSymbol,
  GraphFlowIntegrationData,
  ModuleEdge,
  ModuleNode,
  ProjectArchitectureAnalysis,
  RouteDefinitionInfo,
  SupportedLanguage,
} from './types.js';
import {
  isIgnoredDirectoryName,
  isPathStrictlyInside,
  isSensitiveRelativePath,
  redactSensitiveText,
} from './security.js';

const traverse = (traversePkg as any).default || traversePkg;

const MAX_FILES_TO_SCAN = 1200;
const MAX_FILE_BYTES = 512 * 1024; // 512 KB per source file

const SOURCE_EXTENSIONS: Record<string, SupportedLanguage> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.java': 'java',
  '.rs': 'rust',
};

const JS_TS_RESOLVE_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cjs'];

export class StandaloneArchitectureAnalyzer {
  public analyze(
    projectRoot: string,
    graphflowData?: GraphFlowIntegrationData,
  ): ProjectArchitectureAnalysis {
    const realRoot = fs.realpathSync(projectRoot);
    const projectName = path.basename(realRoot);

    const { sourceFiles, packageDirs } = this.collectFiles(realRoot);
    const allRelativeSet = new Set(sourceFiles.map((f) => f.relativePath));

    const analyzedFiles: AnalyzedFile[] = sourceFiles.map((entry) =>
      this.analyzeSingleFile(realRoot, entry.realPath, entry.relativePath, entry.language, packageDirs, allRelativeSet),
    );

    // Group into Archify-inspired modules
    const { modules, moduleEdges } = this.buildModuleGraph(analyzedFiles);

    const hotspots = [...modules]
      .filter((m) => m.fanIn + m.fanOut > 0)
      .sort((a, b) => b.readingWeight - a.readingWeight || b.fanIn - a.fanIn || a.id.localeCompare(b.id))
      .slice(0, 8);

    const findings = this.detectFindings(analyzedFiles, modules, moduleEdges);

    const languages: Record<string, number> = {};
    const layers: Record<ArchitectureLayer, number> = {
      frontend: 0,
      api: 0,
      service: 0,
      database: 0,
      shared: 0,
      config: 0,
      docs: 0,
      other: 0,
    };
    const externalSet = new Set<string>();
    let totalLoc = 0;

    for (const f of analyzedFiles) {
      totalLoc += f.loc;
      languages[f.language] = (languages[f.language] || 0) + 1;
      layers[f.layer] = (layers[f.layer] || 0) + 1;
      for (const ext of f.externalDependencies) {
        externalSet.add(ext);
      }
    }

    const defaultGraphflow: GraphFlowIntegrationData = graphflowData || {
      available: false,
      url: null,
      matchesProject: false,
      summary: null,
      nodes: [],
      edges: [],
      unresolvedCallSites: [],
      reason: 'Standalone analysis mode.',
    };

    const usesGraphflow = defaultGraphflow.available && defaultGraphflow.matchesProject && defaultGraphflow.nodes.length > 0;

    return {
      projectRoot: realRoot,
      projectName,
      analyzedAt: new Date().toISOString(),
      source: usesGraphflow ? 'graphflow+standalone' : 'standalone-ast',
      stats: {
        totalFiles: analyzedFiles.length,
        totalLoc,
        totalModules: modules.length,
        totalModuleEdges: moduleEdges.length,
        languages,
        layers,
        externalPackagesCount: externalSet.size,
        findingsCount: findings.length,
      },
      files: analyzedFiles,
      modules,
      moduleEdges,
      hotspots,
      findings,
      externalPackages: [...externalSet].sort(),
      graphflow: defaultGraphflow,
    };
  }

  private collectFiles(realRoot: string): {
    sourceFiles: Array<{ realPath: string; relativePath: string; language: SupportedLanguage }>;
    packageDirs: Set<string>;
  } {
    const sourceFiles: Array<{ realPath: string; relativePath: string; language: SupportedLanguage }> = [];
    const packageDirs = new Set<string>();

    const walk = (dir: string) => {
      if (sourceFiles.length >= MAX_FILES_TO_SCAN) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }

      entries.sort((a, b) => a.name.localeCompare(b.name));

      for (const entry of entries) {
        if (sourceFiles.length >= MAX_FILES_TO_SCAN) break;
        const full = path.join(dir, entry.name);

        if (entry.isSymbolicLink()) {
          try {
            const real = fs.realpathSync(full);
            if (!isPathStrictlyInside(real, realRoot)) continue;
          } catch {
            continue;
          }
        }

        const rel = path.relative(realRoot, full).replace(/\\/g, '/');
        if (isSensitiveRelativePath(rel)) continue;

        if (entry.isDirectory()) {
          if (isIgnoredDirectoryName(entry.name)) continue;
          walk(full);
          continue;
        }

        if (!entry.isFile()) continue;

        if (['package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'pom.xml'].includes(entry.name)) {
          const pkgDir = path.dirname(rel);
          if (pkgDir && pkgDir !== '.') {
            packageDirs.add(pkgDir);
          }
        }

        const ext = path.extname(entry.name).toLowerCase();
        const lang = SOURCE_EXTENSIONS[ext];
        if (!lang) continue;
        if (entry.name.endsWith('.d.ts')) continue;

        try {
          const stat = fs.statSync(full);
          if (stat.size > MAX_FILE_BYTES) continue;
        } catch {
          continue;
        }

        sourceFiles.push({ realPath: full, relativePath: rel, language: lang });
      }
    };

    walk(realRoot);
    return { sourceFiles, packageDirs };
  }

  private inferModuleId(relPath: string, packageDirs: Set<string>): { id: string; pathPrefix: string } {
    const dir = path.dirname(relPath).replace(/\\/g, '/');
    if (dir === '.' || dir === '') {
      return { id: relPath, pathPrefix: '' };
    }

    // Check deepest matching package boundary first
    let bestPkg = '';
    for (const pkgDir of packageDirs) {
      if ((dir === pkgDir || dir.startsWith(`${pkgDir}/`)) && pkgDir.length > bestPkg.length) {
        bestPkg = pkgDir;
      }
    }

    const parts = dir.split('/').filter(Boolean);
    if (bestPkg) {
      const rest = dir.slice(bestPkg.length).replace(/^\/+/, '').split('/').filter(Boolean);
      const chosen = rest.length >= 2 && rest[0] === 'src'
        ? `${bestPkg}/${rest[0]}/${rest[1]}`
        : rest.length >= 1 && rest[0] !== 'src'
          ? `${bestPkg}/${rest[0]}`
          : bestPkg;
      return { id: chosen, pathPrefix: chosen };
    }

    if (parts[0] === 'src' || parts[0] === 'packages' || parts[0] === 'apps' || parts[0] === 'fixtures') {
      const depth = Math.min(parts.length, 3);
      const id = parts.slice(0, depth).join('/');
      return { id, pathPrefix: id };
    }

    const id = parts.slice(0, Math.min(parts.length, 2)).join('/');
    return { id, pathPrefix: id };
  }

  private inferLayer(relPath: string, symbols: FileSymbol[], apiCalls: ApiCallInfo[], routes: RouteDefinitionInfo[], dbCalls: DbCallInfo[]): ArchitectureLayer {
    const lower = relPath.toLowerCase();
    if (routes.length > 0 || /(^|\/)(routes?|controllers?|endpoints?|api)\//.test(lower) || /routes?\.[tj]sx?$/.test(lower)) {
      return 'api';
    }
    if (dbCalls.length > 0 || /(^|\/)(db|database|models?|repositories?|prisma|drizzle|schema)\b/.test(lower)) {
      return 'database';
    }
    if (/(^|\/)(services?|usecases?|domain|workers?|engine|simulator|analyzer)\b/.test(lower) || /service\.[tj]s$/i.test(lower)) {
      return 'service';
    }
    if (
      relPath.endsWith('.tsx') ||
      relPath.endsWith('.jsx') ||
      apiCalls.length > 0 ||
      symbols.some((s) => s.kind === 'component') ||
      /(^|\/)(components?|pages?|views?|ui|frontend|client|hooks?)\b/.test(lower)
    ) {
      return 'frontend';
    }
    if (/(config|vite\.config|tsconfig|eslint|tailwind)/.test(lower)) {
      return 'config';
    }
    if (/(shared|common|utils?|lib|types?|helpers?|core)\b/.test(lower)) {
      return 'shared';
    }
    return 'other';
  }

  private analyzeSingleFile(
    realRoot: string,
    realPath: string,
    relPath: string,
    language: SupportedLanguage,
    packageDirs: Set<string>,
    allRelativeSet: Set<string>,
  ): AnalyzedFile {
    let rawCode = '';
    try {
      rawCode = fs.readFileSync(realPath, 'utf8');
    } catch (err: any) {
      return {
        relativePath: relPath,
        language,
        layer: 'other',
        moduleId: this.inferModuleId(relPath, packageDirs).id,
        loc: 0,
        exports: [],
        symbols: [],
        imports: [],
        externalDependencies: [],
        apiCalls: [],
        routes: [],
        dbCalls: [],
        parseErrors: [err.message || 'Unreadable file'],
      };
    }

    const loc = rawCode.split(/\r\n|\n|\r/).length;
    const moduleId = this.inferModuleId(relPath, packageDirs).id;

    if (language === 'typescript' || language === 'javascript') {
      return this.analyzeJsTsFile(realRoot, relPath, rawCode, loc, language, moduleId, allRelativeSet);
    }

    return this.analyzeGenericLanguageFile(relPath, rawCode, loc, language, moduleId, allRelativeSet);
  }

  private resolveRelativeImport(fromRelPath: string, specifier: string, allRelativeSet: Set<string>): string | null {
    if (!specifier.startsWith('.')) return null;
    const baseDir = path.dirname(fromRelPath);
    const joined = path.posix.normalize(path.posix.join(baseDir === '.' ? '' : baseDir.replace(/\\/g, '/'), specifier));

    if (allRelativeSet.has(joined)) return joined;

    // Handle TypeScript ESM `.js` import pointing to `.ts` / `.tsx`
    if (joined.endsWith('.js') || joined.endsWith('.jsx') || joined.endsWith('.mjs')) {
      const stem = joined.replace(/\.(jsx?|mjs)$/, '');
      for (const ext of JS_TS_RESOLVE_EXTS) {
        if (allRelativeSet.has(`${stem}${ext}`)) return `${stem}${ext}`;
      }
    }

    for (const ext of JS_TS_RESOLVE_EXTS) {
      if (allRelativeSet.has(`${joined}${ext}`)) return `${joined}${ext}`;
    }

    for (const ext of JS_TS_RESOLVE_EXTS) {
      if (allRelativeSet.has(`${joined}/index${ext}`)) return `${joined}/index${ext}`;
    }

    return null;
  }

  private extractPackageName(specifier: string): string {
    if (specifier.startsWith('node:')) return specifier;
    if (specifier.startsWith('@')) {
      const parts = specifier.split('/');
      return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
    }
    return specifier.split('/')[0] || specifier;
  }

  private analyzeJsTsFile(
    _realRoot: string,
    relPath: string,
    code: string,
    loc: number,
    language: SupportedLanguage,
    moduleId: string,
    allRelativeSet: Set<string>,
  ): AnalyzedFile {
    const exportsSet = new Set<string>();
    const symbols: FileSymbol[] = [];
    const imports: FileImportRef[] = [];
    const externalDeps = new Set<string>();
    const apiCalls: ApiCallInfo[] = [];
    const routes: RouteDefinitionInfo[] = [];
    const dbCalls: DbCallInfo[] = [];
    const parseErrors: string[] = [];

    let ast: any;
    try {
      ast = parser.parse(code, {
        sourceType: 'unambiguous',
        plugins: [
          'typescript',
          'jsx',
          'decorators-legacy',
        ],
        errorRecovery: true,
      });
    } catch (err: any) {
      parseErrors.push(err.message || 'Babel parse failed');
      return {
        relativePath: relPath,
        language,
        layer: 'other',
        moduleId,
        loc,
        exports: [],
        symbols: [],
        imports: [],
        externalDependencies: [],
        apiCalls: [],
        routes: [],
        dbCalls: [],
        parseErrors,
      };
    }

    const pushImport = (specifier: string, kind: FileImportRef['kind'], line: number) => {
      if (specifier.startsWith('.')) {
        const resolved = this.resolveRelativeImport(relPath, specifier, allRelativeSet);
        imports.push({
          specifier,
          resolvedFile: resolved,
          externalPackage: null,
          kind,
          line,
        });
      } else {
        const pkg = this.extractPackageName(specifier);
        externalDeps.add(pkg);
        imports.push({
          specifier,
          resolvedFile: null,
          externalPackage: pkg,
          kind,
          line,
        });
      }
    };

    const self = this;

    traverse(ast, {
      ImportDeclaration(nodePath: any) {
        const spec = nodePath.node.source?.value;
        if (typeof spec === 'string') {
          const kind = nodePath.node.importKind === 'type' ? 'type-only' : 'static';
          pushImport(spec, kind, nodePath.node.loc?.start?.line || 1);
        }
      },
      ExportNamedDeclaration(nodePath: any) {
        const decl = nodePath.node.declaration;
        if (decl) {
          if (decl.id?.name) exportsSet.add(decl.id.name);
          if (Array.isArray(decl.declarations)) {
            for (const d of decl.declarations) {
              if (d.id?.name) exportsSet.add(d.id.name);
            }
          }
        }
        for (const spec of nodePath.node.specifiers || []) {
          const exportedName = spec.exported?.name || spec.exported?.value;
          if (exportedName) exportsSet.add(exportedName);
        }
        if (nodePath.node.source?.value) {
          pushImport(nodePath.node.source.value, 'static', nodePath.node.loc?.start?.line || 1);
        }
      },
      ExportDefaultDeclaration(nodePath: any) {
        const decl = nodePath.node.declaration;
        exportsSet.add(decl?.id?.name || 'default');
      },
      FunctionDeclaration(nodePath: any) {
        const name = nodePath.node.id?.name;
        if (!name) return;
        const startLine = nodePath.node.loc?.start?.line || 1;
        const endLine = nodePath.node.loc?.end?.line || startLine;
        const looksReact = /^[A-Z]/.test(name) && (relPath.endsWith('.tsx') || relPath.endsWith('.jsx') || self.subtreeHasJsx(nodePath));
        symbols.push({
          name,
          kind: looksReact ? 'component' : 'function',
          line: startLine,
          endLine,
          exported: nodePath.parent?.type === 'ExportNamedDeclaration' || nodePath.parent?.type === 'ExportDefaultDeclaration',
        });
      },
      ClassDeclaration(nodePath: any) {
        const name = nodePath.node.id?.name;
        if (!name) return;
        const startLine = nodePath.node.loc?.start?.line || 1;
        const endLine = nodePath.node.loc?.end?.line || startLine;
        symbols.push({
          name,
          kind: 'class',
          line: startLine,
          endLine,
          exported: nodePath.parent?.type === 'ExportNamedDeclaration' || nodePath.parent?.type === 'ExportDefaultDeclaration',
        });
      },
      VariableDeclarator(nodePath: any) {
        const name = nodePath.node.id?.name;
        const init = nodePath.node.init;
        if (!name || !init) return;
        if (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression') {
          const startLine = nodePath.node.loc?.start?.line || 1;
          const endLine = nodePath.node.loc?.end?.line || startLine;
          const looksReact = /^[A-Z]/.test(name) && (relPath.endsWith('.tsx') || relPath.endsWith('.jsx') || self.subtreeHasJsx(nodePath));
          const isExported =
            nodePath.parentPath?.parent?.type === 'ExportNamedDeclaration' ||
            nodePath.parentPath?.parent?.type === 'ExportDefaultDeclaration';
          symbols.push({
            name,
            kind: looksReact ? 'component' : 'function',
            line: startLine,
            endLine,
            exported: isExported,
          });
        }
      },
      TSInterfaceDeclaration(nodePath: any) {
        const name = nodePath.node.id?.name;
        if (!name) return;
        const startLine = nodePath.node.loc?.start?.line || 1;
        const endLine = nodePath.node.loc?.end?.line || startLine;
        symbols.push({
          name,
          kind: 'interface',
          line: startLine,
          endLine,
          exported: nodePath.parent?.type === 'ExportNamedDeclaration',
        });
      },
      CallExpression(nodePath: any) {
        const callee = nodePath.node.callee;
        const line = nodePath.node.loc?.start?.line || 1;
        const args = nodePath.node.arguments || [];

        // Dynamic import() or require()
        if (callee?.type === 'Import') {
          if (args[0]?.type === 'StringLiteral') {
            pushImport(args[0].value, 'dynamic', line);
          } else {
            imports.push({
              specifier: '[dynamic import expression]',
              resolvedFile: null,
              externalPackage: null,
              kind: 'dynamic',
              line,
            });
          }
          return;
        }
        if (callee?.type === 'Identifier' && callee.name === 'require' && args[0]?.type === 'StringLiteral') {
          pushImport(args[0].value, 'static', line);
          return;
        }

        // fetch(...) calls
        if (callee?.type === 'Identifier' && callee.name === 'fetch' && args.length > 0) {
          const targetArg = args[0];
          const url = targetArg?.type === 'StringLiteral'
            ? targetArg.value
            : targetArg?.type === 'TemplateLiteral'
              ? (targetArg.quasis || []).map((q: any) => q.value?.raw || '').join(':param')
              : '[dynamic url]';
          apiCalls.push({
            callerSymbol: self.enclosingSymbolName(nodePath) || path.basename(relPath),
            httpMethod: self.extractFetchMethod(args[1]),
            targetPattern: url,
            line,
            isDynamic: url === '[dynamic url]',
            destructuredFields: [],
          });
          return;
        }

        // Member expression checks: Express routes, axios calls, DB calls
        if (callee?.type === 'MemberExpression') {
          const memberPath = self.flattenMemberName(callee);
          const propName = callee.property?.name || '';
          const objName = callee.object?.name || '';

          // Express-style route: app.get('/path', ...), router.post('/path', ...)
          if (
            ['get', 'post', 'put', 'delete', 'patch'].includes(propName.toLowerCase()) &&
            ['app', 'router', 'server', 'api'].includes(objName.toLowerCase()) &&
            args[0]?.type === 'StringLiteral'
          ) {
            const endLine = nodePath.node.loc?.end?.line || line;
            routes.push({
              method: propName.toUpperCase(),
              path: args[0].value,
              line,
              endLine,
              servicesReferenced: [],
            });
            return;
          }

          // axios.get / axios.post
          if (objName.toLowerCase() === 'axios' && ['get', 'post', 'put', 'delete', 'patch'].includes(propName.toLowerCase()) && args.length > 0) {
            const url = args[0]?.type === 'StringLiteral' ? args[0].value : '[dynamic url]';
            apiCalls.push({
              callerSymbol: self.enclosingSymbolName(nodePath) || path.basename(relPath),
              httpMethod: propName.toUpperCase(),
              targetPattern: url,
              line,
              isDynamic: url === '[dynamic url]',
              destructuredFields: [],
            });
            return;
          }

          // DB query pattern: db.users.findOne, prisma.order.findMany, pool.query, etc.
          if (
            /\b(db|prisma|knex|mongoose|pool|sql|collection|repo|repository)\b/i.test(memberPath) &&
            /\.(find|findOne|findMany|findUnique|insert|insertOne|update|updateOne|delete|deleteOne|query|execute|select|create|save|remove)$/i.test(memberPath)
          ) {
            const parts = memberPath.split('.');
            dbCalls.push({
              expression: memberPath,
              target: parts.length >= 2 ? parts[parts.length - 2] : memberPath,
              operation: propName,
              line,
            });
          }
        }
      },
    });

    const layer = this.inferLayer(relPath, symbols, apiCalls, routes, dbCalls);

    return {
      relativePath: relPath,
      language,
      layer,
      moduleId,
      loc,
      exports: [...exportsSet].sort(),
      symbols,
      imports,
      externalDependencies: [...externalDeps].sort(),
      apiCalls,
      routes,
      dbCalls,
      parseErrors,
    };
  }

  private analyzeGenericLanguageFile(
    relPath: string,
    code: string,
    loc: number,
    language: SupportedLanguage,
    moduleId: string,
    allRelativeSet: Set<string>,
  ): AnalyzedFile {
    const symbols: FileSymbol[] = [];
    const imports: FileImportRef[] = [];
    const externalDeps = new Set<string>();
    const lines = code.split(/\r\n|\n|\r/);

    lines.forEach((lineText, idx) => {
      const lineNum = idx + 1;
      if (language === 'python') {
        const fnMatch = lineText.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
        if (fnMatch) symbols.push({ name: fnMatch[1], kind: 'function', line: lineNum, endLine: lineNum, exported: !fnMatch[1].startsWith('_') });
        const clsMatch = lineText.match(/^class\s+([A-Za-z_]\w*)/);
        if (clsMatch) symbols.push({ name: clsMatch[1], kind: 'class', line: lineNum, endLine: lineNum, exported: true });
        const impMatch = lineText.match(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/);
        if (impMatch) {
          const spec = impMatch[1] || impMatch[2];
          if (spec.startsWith('.')) {
            imports.push({ specifier: spec, resolvedFile: null, externalPackage: null, kind: 'static', line: lineNum });
          } else {
            const rootPkg = spec.split('.')[0];
            externalDeps.add(rootPkg);
            imports.push({ specifier: spec, resolvedFile: null, externalPackage: rootPkg, kind: 'static', line: lineNum });
          }
        }
      } else if (language === 'go') {
        const fnMatch = lineText.match(/^func\s+(?:\([^)]+\)\s*)?([A-Za-z_]\w*)\s*\(/);
        if (fnMatch) symbols.push({ name: fnMatch[1], kind: 'function', line: lineNum, endLine: lineNum, exported: /^[A-Z]/.test(fnMatch[1]) });
      } else if (language === 'rust') {
        const fnMatch = lineText.match(/^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/);
        if (fnMatch) symbols.push({ name: fnMatch[1], kind: 'function', line: lineNum, endLine: lineNum, exported: lineText.startsWith('pub ') });
      } else if (language === 'java') {
        const clsMatch = lineText.match(/\bclass\s+([A-Za-z_]\w*)/);
        if (clsMatch) symbols.push({ name: clsMatch[1], kind: 'class', line: lineNum, endLine: lineNum, exported: lineText.includes('public ') });
      }
    });

    // Check if any relative python/go import maps to an analyzed file
    void allRelativeSet;

    return {
      relativePath: relPath,
      language,
      layer: this.inferLayer(relPath, symbols, [], [], []),
      moduleId,
      loc,
      exports: symbols.filter((s) => s.exported).map((s) => s.name),
      symbols,
      imports,
      externalDependencies: [...externalDeps].sort(),
      apiCalls: [],
      routes: [],
      dbCalls: [],
      parseErrors: [],
    };
  }

  private subtreeHasJsx(nodePath: any): boolean {
    let found = false;
    nodePath.traverse({
      JSXElement(p: any) {
        found = true;
        p.stop();
      },
      JSXFragment(p: any) {
        found = true;
        p.stop();
      },
    });
    return found;
  }

  private enclosingSymbolName(nodePath: any): string | null {
    let cur = nodePath.parentPath;
    while (cur) {
      const n = cur.node;
      if (n.type === 'FunctionDeclaration' && n.id?.name) return n.id.name;
      if (n.type === 'VariableDeclarator' && n.id?.name) return n.id.name;
      if (n.type === 'ClassMethod' && n.key?.name) return n.key.name;
      cur = cur.parentPath;
    }
    return null;
  }

  private extractFetchMethod(optionsNode: any): string {
    if (!optionsNode || optionsNode.type !== 'ObjectExpression') return 'GET';
    for (const prop of optionsNode.properties || []) {
      if (prop.key?.name === 'method' && prop.value?.type === 'StringLiteral') {
        return prop.value.value.toUpperCase();
      }
    }
    return 'GET';
  }

  private flattenMemberName(node: any): string {
    if (!node) return '';
    if (node.type === 'Identifier') return node.name;
    if (node.type === 'ThisExpression') return 'this';
    if (node.type === 'MemberExpression') {
      const obj = this.flattenMemberName(node.object);
      const prop = node.property?.name || node.property?.value || '';
      return obj ? `${obj}.${prop}` : String(prop);
    }
    return '';
  }

  private buildModuleGraph(files: AnalyzedFile[]): { modules: ModuleNode[]; moduleEdges: ModuleEdge[] } {
    const fileMap = new Map<string, AnalyzedFile>(files.map((f) => [f.relativePath, f]));
    const modFilesMap = new Map<string, AnalyzedFile[]>();

    for (const f of files) {
      const list = modFilesMap.get(f.moduleId) || [];
      list.push(f);
      modFilesMap.set(f.moduleId, list);
    }

    const edgeMap = new Map<string, ModuleEdge>();
    const incomingFiles = new Map<string, number>();

    for (const f of files) {
      for (const imp of f.imports) {
        if (!imp.resolvedFile) continue;
        const target = fileMap.get(imp.resolvedFile);
        if (!target) continue;
        incomingFiles.set(target.relativePath, (incomingFiles.get(target.relativePath) || 0) + 1);
        if (target.moduleId === f.moduleId) continue;

        const key = `${f.moduleId}=>${target.moduleId}`;
        let edge = edgeMap.get(key);
        if (!edge) {
          edge = {
            from: f.moduleId,
            to: target.moduleId,
            weight: 0,
            evidence: [],
          };
          edgeMap.set(key, edge);
        }
        edge.weight += 1;
        if (edge.evidence.length < 5) {
          edge.evidence.push({
            fromFile: f.relativePath,
            toFile: target.relativePath,
            line: imp.line,
            kind: imp.kind,
          });
        }
      }
    }

    const moduleEdges = [...edgeMap.values()].sort((a, b) => b.weight - a.weight || a.from.localeCompare(b.from));
    const fanInCount = new Map<string, number>();
    const fanOutCount = new Map<string, number>();
    for (const e of moduleEdges) {
      fanOutCount.set(e.from, (fanOutCount.get(e.from) || 0) + 1);
      fanInCount.set(e.to, (fanInCount.get(e.to) || 0) + 1);
    }

    const modules: ModuleNode[] = [...modFilesMap.entries()]
      .map(([modId, modFiles]) => {
        const loc = modFiles.reduce((s, f) => s + f.loc, 0);
        const fanIn = fanInCount.get(modId) || 0;
        const fanOut = fanOutCount.get(modId) || 0;
        const instability = fanIn + fanOut === 0 ? null : Math.round((fanOut / (fanIn + fanOut)) * 100) / 100;
        const readingWeight = Math.round(loc * (1 + Math.log2(1 + fanIn)) * 10) / 10;

        // Layer majority vote
        const layerCounts = new Map<ArchitectureLayer, number>();
        for (const f of modFiles) {
          layerCounts.set(f.layer, (layerCounts.get(f.layer) || 0) + 1);
        }
        const dominantLayer = [...layerCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';

        const entryFiles = [...modFiles]
          .sort((a, b) => (incomingFiles.get(b.relativePath) || 0) - (incomingFiles.get(a.relativePath) || 0) || a.relativePath.localeCompare(b.relativePath))
          .slice(0, 3)
          .map((f) => f.relativePath);

        const exportsSummary = [...new Set(modFiles.flatMap((f) => f.exports))].slice(0, 12);

        return {
          id: modId,
          label: modId,
          path: modId,
          layer: dominantLayer,
          files: modFiles.map((f) => f.relativePath),
          fileCount: modFiles.length,
          loc,
          fanIn,
          fanOut,
          instability,
          readingWeight,
          entryFiles,
          exportsSummary,
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));

    return { modules, moduleEdges };
  }

  private detectFindings(
    files: AnalyzedFile[],
    modules: ModuleNode[],
    edges: ModuleEdge[],
  ): ArchitecturalFinding[] {
    const findings: ArchitecturalFinding[] = [];

    // 1. Cycle detection between modules
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      const list = adj.get(e.from) || [];
      list.push(e.to);
      adj.set(e.from, list);
    }

    const visited = new Set<string>();
    const stack = new Set<string>();
    const recordedCycles = new Set<string>();

    const dfs = (node: string, trail: string[]) => {
      visited.add(node);
      stack.add(node);
      for (const next of adj.get(node) || []) {
        if (!visited.has(next)) {
          dfs(next, [...trail, next]);
        } else if (stack.has(next)) {
          const idx = trail.indexOf(next);
          const cycle = trail.slice(idx);
          const sig = [...cycle].sort().join('->');
          if (!recordedCycles.has(sig) && cycle.length >= 2) {
            recordedCycles.add(sig);
            findings.push({
              id: `ARCH-CYCLE-${findings.length + 1}`,
              severity: 'warning',
              category: 'cycle',
              title: `Circular module dependency (${cycle.length} modules)`,
              description: `Modules form a dependency cycle: ${[...cycle, next].join(' -> ')}. Breaking cycles improves modularity and testability.`,
              affected: cycle,
            });
          }
        }
      }
      stack.delete(node);
    };

    for (const m of modules) {
      if (!visited.has(m.id)) dfs(m.id, [m.id]);
    }

    // 2. High Fan-In Hotspots
    for (const m of modules) {
      if (m.fanIn >= 3) {
        findings.push({
          id: `ARCH-HOTSPOT-${m.id}`,
          severity: 'info',
          category: 'hotspot',
          title: `Core dependency hotspot: ${m.id}`,
          description: `${m.fanIn} other modules depend on "${m.id}" (${m.loc} LOC). Changes here have a wide architectural blast radius.`,
          affected: [m.id],
        });
      }
    }

    // 3. Dynamic / Unresolved Dependencies
    for (const f of files) {
      const dynamicImports = f.imports.filter((i) => i.kind === 'dynamic' && !i.resolvedFile);
      const dynamicApiCalls = f.apiCalls.filter((c) => c.isDynamic);
      if (dynamicImports.length > 0 || dynamicApiCalls.length > 0) {
        findings.push({
          id: `ARCH-DYN-${f.relativePath}`,
          severity: 'info',
          category: 'dynamic-dependency',
          title: `Dynamic/runtime dependency in ${path.basename(f.relativePath)}`,
          description: `${f.relativePath} contains ${dynamicImports.length} dynamic import(s) and ${dynamicApiCalls.length} dynamic API call(s) that resolve at runtime.`,
          affected: [f.relativePath],
        });
      }
    }

    // 4. Layering Boundary Checks (frontend directly importing database/backend)
    const moduleLayerMap = new Map(modules.map((m) => [m.id, m.layer]));
    for (const e of edges) {
      const fromLayer = moduleLayerMap.get(e.from);
      const toLayer = moduleLayerMap.get(e.to);
      if (fromLayer === 'frontend' && (toLayer === 'database' || toLayer === 'api')) {
        findings.push({
          id: `ARCH-LAYER-${e.from}-${e.to}`,
          severity: 'risk',
          category: 'layering',
          title: `Direct frontend-to-${toLayer} import`,
          description: `Frontend module "${e.from}" directly imports "${e.to}" (${toLayer} layer) instead of communicating solely via API boundaries.`,
          affected: [e.from, e.to],
        });
      }
    }

    return findings;
  }

  public generateMermaid(analysis: ProjectArchitectureAnalysis, scope: 'modules' | 'fullstack' | 'files' = 'modules'): string {
    const safeId = (raw: string) => `n_${raw.replace(/[^A-Za-z0-9_]/g, '_')}`;

    if (scope === 'fullstack' && analysis.graphflow.available && analysis.graphflow.nodes.length > 0) {
      const lines = ['flowchart LR'];
      const byType = new Map<string, typeof analysis.graphflow.nodes>();
      for (const node of analysis.graphflow.nodes) {
        const list = byType.get(node.type) || [];
        list.push(node);
        byType.set(node.type, list);
      }
      for (const [type, list] of byType.entries()) {
        lines.push(`  subgraph ${safeId(type)} ["${type}"]`);
        for (const n of list) {
          lines.push(`    ${safeId(n.id)}["${n.name}"]`);
        }
        lines.push('  end');
      }
      for (const e of analysis.graphflow.edges) {
        lines.push(`  ${safeId(e.source)} -->|${e.type}| ${safeId(e.target)}`);
      }
      return lines.join('\n');
    }

    if (scope === 'files') {
      const lines = ['flowchart LR'];
      const topFiles = analysis.files.slice(0, 45);
      const topSet = new Set(topFiles.map((f) => f.relativePath));
      for (const f of topFiles) {
        lines.push(`  ${safeId(f.relativePath)}["${path.basename(f.relativePath)} (${f.layer})"]`);
      }
      for (const f of topFiles) {
        for (const imp of f.imports) {
          if (imp.resolvedFile && topSet.has(imp.resolvedFile)) {
            lines.push(`  ${safeId(f.relativePath)} --> ${safeId(imp.resolvedFile)}`);
          }
        }
      }
      return lines.join('\n');
    }

    // Default: module architecture grouped by layer
    const lines = ['flowchart LR'];
    const byLayer = new Map<ArchitectureLayer, ModuleNode[]>();
    for (const m of analysis.modules) {
      const list = byLayer.get(m.layer) || [];
      list.push(m);
      byLayer.set(m.layer, list);
    }
    for (const [layer, mods] of byLayer.entries()) {
      lines.push(`  subgraph layer_${layer} ["${layer.toUpperCase()} LAYER"]`);
      for (const m of mods) {
        lines.push(`    ${safeId(m.id)}["${m.label} (${m.fileCount} files, ${m.loc} LOC)"]`);
      }
      lines.push('  end');
    }
    for (const e of analysis.moduleEdges) {
      lines.push(`  ${safeId(e.from)} -->|${e.weight} imports| ${safeId(e.to)}`);
    }
    return lines.join('\n');
  }

  public generateArchifyIr(analysis: ProjectArchitectureAnalysis): Record<string, any> {
    const mapLayerToArchifyType = (layer: ArchitectureLayer): string => {
      switch (layer) {
        case 'frontend':
          return 'frontend';
        case 'api':
        case 'service':
          return 'backend';
        case 'database':
          return 'database';
        case 'config':
        case 'shared':
          return 'cloud';
        default:
          return 'backend';
      }
    };

    const safeArchId = (raw: string) =>
      raw
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'module';

    const usedIds = new Set<string>();
    const idMap = new Map<string, string>();
    for (const m of analysis.modules) {
      let candidate = safeArchId(m.id);
      let idx = 2;
      while (usedIds.has(candidate)) {
        candidate = `${safeArchId(m.id)}-${idx++}`;
      }
      usedIds.add(candidate);
      idMap.set(m.id, candidate);
    }

    const components = analysis.modules.slice(0, 30).map((m) => ({
      id: idMap.get(m.id)!,
      type: mapLayerToArchifyType(m.layer),
      label: m.label,
      sublabel: `${m.fileCount} files · ${m.loc} LOC`,
      tag: m.fanIn >= 3 ? 'HOTSPOT' : m.layer.toUpperCase(),
      explanation: `${m.label} sits in the ${m.layer} layer with ${m.fileCount} file(s), fan-in ${m.fanIn}, fan-out ${m.fanOut}.`,
      sources: m.entryFiles.slice(0, 3).map((file) => ({
        file,
      })),
    }));

    const componentIdSet = new Set(components.map((c) => c.id));
    const connections = analysis.moduleEdges
      .filter((e) => componentIdSet.has(idMap.get(e.from)!) && componentIdSet.has(idMap.get(e.to)!))
      .map((e) => ({
        from: idMap.get(e.from)!,
        to: idMap.get(e.to)!,
        label: `${e.weight} import${e.weight === 1 ? '' : 's'}`,
        variant: e.weight >= 3 ? 'emphasis' : 'default',
      }));

    return {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: {
        title: `${analysis.projectName} Architecture`,
        subtitle: `Generated by archify-mcp (${analysis.source})`,
        output: `${analysis.projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.architecture.html`,
      },
      layout: { mode: 'auto' },
      components,
      connections,
    };
  }

  public computeStandaloneBlastRadius(
    analysis: ProjectArchitectureAnalysis,
    targetQuery: string,
  ): {
    matchedTarget: { kind: 'module' | 'file'; id: string; label: string };
    directDependents: Array<{ id: string; via: string }>;
    transitiveDependents: Array<{ id: string; depth: number; path: string[] }>;
    outgoingDependencies: string[];
    summary: string;
  } {
    const q = targetQuery.trim().toLowerCase();

    // Try matching module first, then file
    const matchedMod =
      analysis.modules.find((m) => m.id.toLowerCase() === q) ||
      analysis.modules.find((m) => m.id.toLowerCase().includes(q));
    const matchedFile =
      analysis.files.find((f) => f.relativePath.toLowerCase() === q) ||
      analysis.files.find((f) => f.relativePath.toLowerCase().includes(q));

    if (!matchedMod && !matchedFile) {
      throw new Error(
        `No module or file matching "${targetQuery}" found. Run list_modules_and_components to see valid targets.`,
      );
    }

    if (matchedFile && (!matchedMod || q.includes('.'))) {
      // File-level reverse BFS
      const reverseAdj = new Map<string, string[]>();
      const forwardAdj = new Map<string, string[]>();
      for (const f of analysis.files) {
        for (const imp of f.imports) {
          if (!imp.resolvedFile) continue;
          const rev = reverseAdj.get(imp.resolvedFile) || [];
          rev.push(f.relativePath);
          reverseAdj.set(imp.resolvedFile, rev);

          const fwd = forwardAdj.get(f.relativePath) || [];
          fwd.push(imp.resolvedFile);
          forwardAdj.set(f.relativePath, fwd);
        }
      }

      const visited = new Set<string>([matchedFile.relativePath]);
      const queue: Array<{ id: string; depth: number; path: string[] }> = [
        { id: matchedFile.relativePath, depth: 0, path: [matchedFile.relativePath] },
      ];
      const transitiveDependents: Array<{ id: string; depth: number; path: string[] }> = [];

      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const caller of reverseAdj.get(cur.id) || []) {
          if (!visited.has(caller)) {
            visited.add(caller);
            const nextItem = { id: caller, depth: cur.depth + 1, path: [caller, ...cur.path] };
            transitiveDependents.push(nextItem);
            queue.push(nextItem);
          }
        }
      }

      const directDependents = (reverseAdj.get(matchedFile.relativePath) || []).map((id) => ({
        id,
        via: 'direct import',
      }));

      return {
        matchedTarget: { kind: 'file', id: matchedFile.relativePath, label: matchedFile.relativePath },
        directDependents,
        transitiveDependents,
        outgoingDependencies: forwardAdj.get(matchedFile.relativePath) || [],
        summary: `Changing or deleting file "${matchedFile.relativePath}" directly affects ${directDependents.length} file(s) and transitively affects ${transitiveDependents.length} file(s).`,
      };
    }

    // Module-level reverse BFS
    const targetMod = matchedMod!;
    const reverseAdj = new Map<string, string[]>();
    const forwardAdj = new Map<string, string[]>();
    for (const e of analysis.moduleEdges) {
      const rev = reverseAdj.get(e.to) || [];
      rev.push(e.from);
      reverseAdj.set(e.to, rev);

      const fwd = forwardAdj.get(e.from) || [];
      fwd.push(e.to);
      forwardAdj.set(e.from, fwd);
    }

    const visited = new Set<string>([targetMod.id]);
    const queue: Array<{ id: string; depth: number; path: string[] }> = [
      { id: targetMod.id, depth: 0, path: [targetMod.id] },
    ];
    const transitiveDependents: Array<{ id: string; depth: number; path: string[] }> = [];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const caller of reverseAdj.get(cur.id) || []) {
        if (!visited.has(caller)) {
          visited.add(caller);
          const nextItem = { id: caller, depth: cur.depth + 1, path: [caller, ...cur.path] };
          transitiveDependents.push(nextItem);
          queue.push(nextItem);
        }
      }
    }

    const directDependents = (reverseAdj.get(targetMod.id) || []).map((id) => ({
      id,
      via: 'module import',
    }));

    return {
      matchedTarget: { kind: 'module', id: targetMod.id, label: targetMod.label },
      directDependents,
      transitiveDependents,
      outgoingDependencies: forwardAdj.get(targetMod.id) || [],
      summary: `Changing module "${targetMod.id}" directly impacts ${directDependents.length} dependent module(s) and transitively impacts ${transitiveDependents.length} module(s).`,
    };
  }

  public answerQuestion(analysis: ProjectArchitectureAnalysis, question: string): Record<string, any> {
    const q = question.toLowerCase();
    const keywords = q
      .replace(/[^a-z0-9_/-]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !['the', 'and', 'how', 'does', 'what', 'where', 'which', 'are', 'with', 'this', 'project'].includes(w));

    const matchingModules = analysis.modules.filter((m) =>
      keywords.some((k) => m.id.toLowerCase().includes(k) || m.exportsSummary.some((e) => e.toLowerCase().includes(k))),
    );
    const matchingFiles = analysis.files.filter((f) =>
      keywords.some(
        (k) =>
          f.relativePath.toLowerCase().includes(k) ||
          f.symbols.some((s) => s.name.toLowerCase().includes(k)) ||
          f.routes.some((r) => r.path.toLowerCase().includes(k)),
      ),
    );

    const apiRoutes = analysis.files.flatMap((f) =>
      f.routes.map((r) => ({ file: f.relativePath, method: r.method, path: r.path, line: r.line })),
    );
    const apiCallers = analysis.files.flatMap((f) =>
      f.apiCalls.map((c) => ({ file: f.relativePath, caller: c.callerSymbol, method: c.httpMethod, target: c.targetPattern, line: c.line })),
    );
    const dbPoints = analysis.files.flatMap((f) =>
      f.dbCalls.map((d) => ({ file: f.relativePath, target: d.target, operation: d.operation, line: d.line })),
    );

    const isFlowQuestion = /\b(flow|request|end[- ]to[- ]end|connect|api|route|database|db|frontend|backend)\b/.test(q);
    const isRiskQuestion = /\b(risk|hotspot|cycle|coupling|break|blast|issue|warning|problem)\b/.test(q);

    return {
      question,
      project: analysis.projectName,
      dataSource: analysis.source,
      directSummary: this.buildQuestionSummary(analysis, {
        isFlowQuestion,
        isRiskQuestion,
        matchingModules,
        matchingFiles,
        apiRoutes,
        apiCallers,
        dbPoints,
      }),
      relevantModules: matchingModules.slice(0, 8).map((m) => ({
        id: m.id,
        layer: m.layer,
        files: m.files.slice(0, 8),
        fanIn: m.fanIn,
        fanOut: m.fanOut,
      })),
      relevantFiles: matchingFiles.slice(0, 10).map((f) => ({
        file: f.relativePath,
        layer: f.layer,
        symbols: f.symbols.slice(0, 8).map((s) => `${s.name} (${s.kind} L${s.line}-${s.endLine})`),
      })),
      ...(isFlowQuestion || apiRoutes.length > 0
        ? {
            fullStackConnections: {
              frontendApiCallers: apiCallers.slice(0, 15),
              backendRoutes: apiRoutes.slice(0, 15),
              databaseQueries: dbPoints.slice(0, 15),
              ...(analysis.graphflow.available && analysis.graphflow.matchesProject
                ? { graphflowEdgeCount: analysis.graphflow.edges.length, graphflowEdges: analysis.graphflow.edges.slice(0, 20) }
                : {}),
            },
          }
        : {}),
      ...(isRiskQuestion
        ? {
            hotspots: analysis.hotspots.slice(0, 5).map((h) => ({ id: h.id, fanIn: h.fanIn, fanOut: h.fanOut, loc: h.loc })),
            findings: analysis.findings.slice(0, 10),
          }
        : {}),
      nextSuggestedTools: [
        'inspect_module_or_file — inspect incoming/outgoing dependencies of any matched module or file',
        'get_source_context — read bounded source lines for a specific file or symbol',
        'get_dependency_graph — generate a Mermaid or Archify IR architecture graph',
      ],
    };
  }

  private buildQuestionSummary(
    analysis: ProjectArchitectureAnalysis,
    ctx: {
      isFlowQuestion: boolean;
      isRiskQuestion: boolean;
      matchingModules: ModuleNode[];
      matchingFiles: AnalyzedFile[];
      apiRoutes: Array<{ file: string; method: string; path: string; line: number }>;
      apiCallers: Array<{ file: string; caller: string; method: string; target: string; line: number }>;
      dbPoints: Array<{ file: string; target: string; operation: string; line: number }>;
    },
  ): string {
    const parts: string[] = [];
    parts.push(
      `Analyzed "${analysis.projectName}" (${analysis.stats.totalFiles} files, ${analysis.stats.totalModules} modules, ${analysis.stats.totalModuleEdges} inter-module links).`,
    );

    if (ctx.matchingModules.length > 0) {
      parts.push(`Matched modules: ${ctx.matchingModules.slice(0, 4).map((m) => `${m.id} [${m.layer}]`).join(', ')}.`);
    } else if (ctx.matchingFiles.length > 0) {
      parts.push(`Matched files: ${ctx.matchingFiles.slice(0, 4).map((f) => f.relativePath).join(', ')}.`);
    }

    if (ctx.isFlowQuestion) {
      parts.push(
        `Detected ${ctx.apiCallers.length} frontend API call site(s), ${ctx.apiRoutes.length} backend route handler(s), and ${ctx.dbPoints.length} database query call(s).`,
      );
    }

    if (ctx.isRiskQuestion) {
      parts.push(
        `Top hotspot: ${analysis.hotspots[0]?.id || 'none'}. Architectural findings detected: ${analysis.findings.length}.`,
      );
    }

    return parts.join(' ');
  }

  public generateMarkdownDocs(analysis: ProjectArchitectureAnalysis, includeMermaid = true): string {
    const lines: string[] = [];
    lines.push(`# ${analysis.projectName} — Architecture Documentation`);
    lines.push('');
    lines.push(`- **Analyzed Root**: \`${analysis.projectRoot}\``);
    lines.push(`- **Analysis Source**: \`${analysis.source}\``);
    lines.push(`- **Files / LOC**: ${analysis.stats.totalFiles} source files (${analysis.stats.totalLoc.toLocaleString()} lines)`);
    lines.push(`- **Modules / Dependencies**: ${analysis.stats.totalModules} modules, ${analysis.stats.totalModuleEdges} inter-module edges`);
    lines.push('');

    lines.push('## 1. Architectural Layers');
    lines.push('');
    lines.push('| Layer | File Count |');
    lines.push('| --- | ---: |');
    for (const [layer, count] of Object.entries(analysis.stats.layers)) {
      if (count > 0) lines.push(`| ${layer} | ${count} |`);
    }
    lines.push('');

    if (includeMermaid) {
      lines.push('## 2. Dependency Graph');
      lines.push('');
      lines.push('```mermaid');
      lines.push(this.generateMermaid(analysis, 'modules'));
      lines.push('```');
      lines.push('');
    }

    lines.push('## 3. Core Modules & Hotspots');
    lines.push('');
    lines.push('| Module | Layer | Files | LOC | Fan-In | Fan-Out | Instability |');
    lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: |');
    for (const m of analysis.modules) {
      lines.push(`| \`${m.id}\` | ${m.layer} | ${m.fileCount} | ${m.loc} | ${m.fanIn} | ${m.fanOut} | ${m.instability ?? 'n/a'} |`);
    }
    lines.push('');

    if (analysis.graphflow.available && analysis.graphflow.matchesProject) {
      lines.push('## 4. Full-Stack GraphFlow Connections');
      lines.push('');
      lines.push(
        `Reused live GraphFlow graph: **${analysis.graphflow.nodes.length} nodes** and **${analysis.graphflow.edges.length} edges** across UI components, API routes, backend services, and DB queries.`,
      );
      lines.push('');
    }

    lines.push('## 5. Architectural Findings & Signals');
    lines.push('');
    if (analysis.findings.length === 0) {
      lines.push('- No structural warnings or circular dependencies detected.');
    } else {
      for (const f of analysis.findings.slice(0, 15)) {
        lines.push(`- **[${f.severity.toUpperCase()}] ${f.title}**: ${f.description}`);
      }
    }
    lines.push('');

    return redactSensitiveText(lines.join('\n'));
  }
}
