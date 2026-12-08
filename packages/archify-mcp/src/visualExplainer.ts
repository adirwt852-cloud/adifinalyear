import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  GraphFlowNodeSummary,
  ProjectArchitectureAnalysis,
} from './types.js';

function safeMermaidId(raw: string): string {
  return `n_${raw.replace(/[^A-Za-z0-9_]/g, '_')}`;
}

function escapeMermaidLabel(raw: string): string {
  return raw.replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim();
}

function safeArchId(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'node'
  );
}

function mapGraphFlowTypeToArchifyType(type: string): string {
  switch (type) {
    case 'component':
      return 'frontend';
    case 'route':
    case 'service-function':
      return 'backend';
    case 'db-access-point':
      return 'database';
    default:
      return 'backend';
  }
}

export function buildGraphFlowBlastRadiusBundle(
  analysis: ProjectArchitectureAnalysis,
  simResult: any,
  targetNode: GraphFlowNodeSummary,
  action: string,
) {
  const simNodes: Record<string, any> = simResult.nodes || {};
  const lines: string[] = ['flowchart LR'];

  const byType = new Map<string, GraphFlowNodeSummary[]>();
  for (const node of analysis.graphflow.nodes) {
    const list = byType.get(node.type) || [];
    list.push(node);
    byType.set(node.type, list);
  }

  const layerTitles: Record<string, string> = {
    component: 'React UI Components',
    route: 'API Routes',
    'service-function': 'Backend Services',
    'db-access-point': 'Database Queries',
  };

  const targetIds: string[] = [];
  const brokenIds: string[] = [];
  const fallbackIds: string[] = [];
  const safeIds: string[] = [];

  for (const [type, list] of byType.entries()) {
    lines.push(`  subgraph ${safeMermaidId(type)} ["${layerTitles[type] || type}"]`);
    for (const n of list) {
      const mId = safeMermaidId(n.id);
      const simEntry = simNodes[n.id];
      const status = simEntry?.status || 'Safe';

      let badge = '';
      if (n.id === targetNode.id) {
        badge = ' [TARGET]';
        targetIds.push(mId);
      } else if (status === 'Failed') {
        badge = ' [WILL BREAK]';
        brokenIds.push(mId);
      } else if (status === 'Degraded' || status === 'Unverified') {
        badge = ' [SAFE FALLBACK]';
        fallbackIds.push(mId);
      } else {
        safeIds.push(mId);
      }

      lines.push(`    ${mId}["${escapeMermaidLabel(n.name + badge)}"]`);
    }
    lines.push('  end');
  }

  const edgeStyles: string[] = [];
  analysis.graphflow.edges.forEach((e, idx) => {
    const srcStatus = simNodes[e.source]?.status || 'Safe';
    const tgtStatus = simNodes[e.target]?.status || 'Safe';
    const isBreakingEdge =
      (e.target === targetNode.id || tgtStatus === 'Failed' || srcStatus === 'Failed') &&
      (srcStatus !== 'Safe' || tgtStatus !== 'Safe');
    const isFallbackEdge =
      !isBreakingEdge &&
      (srcStatus === 'Degraded' || tgtStatus === 'Degraded' || e.target === targetNode.id);

    const arrow = isBreakingEdge ? '==>' : isFallbackEdge ? '-.->' : '-->';
    lines.push(`  ${safeMermaidId(e.source)} ${arrow}|${e.type}| ${safeMermaidId(e.target)}`);

    if (isBreakingEdge) {
      edgeStyles.push(`  linkStyle ${idx} stroke:#dc2626,stroke-width:3px,color:#991b1b`);
    } else if (isFallbackEdge) {
      edgeStyles.push(`  linkStyle ${idx} stroke:#d97706,stroke-width:2.5px,color:#92400e`);
    } else {
      edgeStyles.push(`  linkStyle ${idx} stroke:#cbd5e1,stroke-width:1px,color:#94a3b8`);
    }
  });

  lines.push('  classDef target fill:#fee2e2,stroke:#dc2626,stroke-width:3px,color:#7f1d1d,font-weight:bold');
  lines.push('  classDef broken fill:#fef2f2,stroke:#ef4444,stroke-width:2px,color:#991b1b,font-weight:bold');
  lines.push('  classDef fallback fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#78350f,font-weight:bold');
  lines.push('  classDef safe fill:#f8fafc,stroke:#cbd5e1,stroke-width:1px,color:#64748b');
  if (targetIds.length) lines.push(`  class ${targetIds.join(',')} target`);
  if (brokenIds.length) lines.push(`  class ${brokenIds.join(',')} broken`);
  if (fallbackIds.length) lines.push(`  class ${fallbackIds.join(',')} fallback`);
  if (safeIds.length) lines.push(`  class ${safeIds.join(',')} safe`);
  lines.push(...edgeStyles);

  const mermaidHighlighted = lines.join('\n');

  // Highlighted Archify IR JSON
  const idMap = new Map<string, string>();
  const used = new Set<string>();
  for (const n of analysis.graphflow.nodes) {
    let base = safeArchId(n.name);
    let idx = 2;
    while (used.has(base)) base = `${safeArchId(n.name)}-${idx++}`;
    used.add(base);
    idMap.set(n.id, base);
  }

  const archifyIr = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: `Blast Radius: ${targetNode.name} (${action})`,
      subtitle: 'Highlighted Target, Breaking Dependencies, and Safe Fallbacks',
    },
    layout: { mode: 'auto' },
    components: analysis.graphflow.nodes.map((n) => {
      const simEntry = simNodes[n.id];
      const status = simEntry?.status || 'Safe';
      const isTarget = n.id === targetNode.id;
      const change =
        isTarget || status === 'Failed'
          ? 'removed'
          : status === 'Degraded' || status === 'Unverified'
            ? 'modified'
            : undefined;
      const tag = isTarget
        ? 'TARGET NODE'
        : status === 'Failed'
          ? 'WILL BREAK'
          : status === 'Degraded'
            ? 'SAFE FALLBACK'
            : status === 'Unverified'
              ? 'CHECK NEEDED'
              : n.type.toUpperCase();
      return {
        id: idMap.get(n.id)!,
        type: mapGraphFlowTypeToArchifyType(n.type),
        label: n.name,
        sublabel: path.basename(n.file || ''),
        tag,
        ...(change ? { change } : {}),
        explanation: simEntry?.reason || `Part of ${n.type} layer (${n.file}).`,
        sources: n.file ? [{ file: n.file, line: n.line }] : [],
      };
    }),
    connections: analysis.graphflow.edges
      .filter((e) => idMap.has(e.source) && idMap.has(e.target))
      .map((e) => {
        const srcStatus = simNodes[e.source]?.status || 'Safe';
        const tgtStatus = simNodes[e.target]?.status || 'Safe';
        const breaking = srcStatus === 'Failed' || tgtStatus === 'Failed' || e.target === targetNode.id;
        const degraded = !breaking && (srcStatus === 'Degraded' || tgtStatus === 'Degraded');
        return {
          from: idMap.get(e.source)!,
          to: idMap.get(e.target)!,
          label: e.type,
          variant: breaking || degraded ? 'emphasis' : 'default',
          ...(breaking ? { change: 'removed', emphasis: true } : degraded ? { change: 'modified', emphasis: true } : {}),
        };
      }),
  };

  // Plain-English Explanatory Markdown
  const impacted = Object.values(simNodes).filter((r: any) => r.status !== 'Safe' && r.nodeId !== targetNode.id);
  const brokenList = impacted.filter((r: any) => r.status === 'Failed');
  const fallbackList = impacted.filter((r: any) => r.status === 'Degraded' || r.status === 'Unverified');

  const md: string[] = [
    `## Blast Radius Impact Analysis: \`${targetNode.name}\``,
    `**Scenario tested:** \`${action}\` on **${targetNode.name}** (\`${path.basename(targetNode.file)}\`)`,
    '',
    `### Plain-English Summary`,
    `- **Target Node:** ${targetNode.name}`,
    `- **Will Break Completely:** ${brokenList.length} part(s)`,
    `- **Protected by Try/Catch Fallback:** ${fallbackList.length} part(s)`,
    `- **Unaffected / Safe:** ${simResult.statusCounts?.Safe ?? 0} part(s)`,
    '',
  ];

  if (brokenList.length > 0) {
    md.push('### What Will Break');
    for (const item of brokenList) {
      const pathStr = Array.isArray(item.propagationPath) && item.propagationPath.length ? ` (Path: ${item.propagationPath.join(' -> ')})` : '';
      md.push(`- **${item.node?.name || item.nodeId}** (\`${item.node?.type || 'node'}\`): ${item.reason}${pathStr}`);
    }
    md.push('');
  }

  if (fallbackList.length > 0) {
    md.push('### Protected / Check Needed');
    for (const item of fallbackList) {
      md.push(`- **${item.node?.name || item.nodeId}** (\`${item.node?.type || 'node'}\`): ${item.reason}`);
    }
    md.push('');
  }

  if (brokenList.length === 0 && fallbackList.length === 0) {
    md.push('### Impact Details', '- No downstream components or routes break in this scenario.', '');
  }

  md.push('### Highlighted Impact Graph', '```mermaid', mermaidHighlighted, '```');

  return {
    mermaidHighlighted,
    archifyIr,
    explanationMarkdown: md.join('\n'),
  };
}

export function buildStandaloneBlastRadiusBundle(
  analysis: ProjectArchitectureAnalysis,
  impact: {
    matchedTarget: { kind: 'module' | 'file'; id: string; label: string };
    directDependents: Array<{ id: string; via: string }>;
    transitiveDependents: Array<{ id: string; depth: number; path: string[] }>;
    outgoingDependencies: string[];
    summary: string;
  },
) {
  const targetId = impact.matchedTarget.id;
  const directSet = new Set(impact.directDependents.map((d) => d.id));
  const transitiveSet = new Set(impact.transitiveDependents.map((t) => t.id).filter((id) => !directSet.has(id)));
  const outgoingSet = new Set(impact.outgoingDependencies);

  const lines: string[] = ['flowchart LR'];
  const targetIds: string[] = [];
  const directIds: string[] = [];
  const transitiveIds: string[] = [];
  const outgoingIds: string[] = [];
  const safeIds: string[] = [];
  const edgeStyles: string[] = [];

  if (impact.matchedTarget.kind === 'module') {
    for (const m of analysis.modules) {
      const mId = safeMermaidId(m.id);
      let badge = '';
      if (m.id === targetId) {
        badge = ' [TARGET]';
        targetIds.push(mId);
      } else if (directSet.has(m.id)) {
        badge = ' [DIRECT IMPACT]';
        directIds.push(mId);
      } else if (transitiveSet.has(m.id)) {
        badge = ' [INDIRECT IMPACT]';
        transitiveIds.push(mId);
      } else if (outgoingSet.has(m.id)) {
        badge = ' [DEPENDENCY]';
        outgoingIds.push(mId);
      } else {
        safeIds.push(mId);
      }
      lines.push(`  ${mId}["${escapeMermaidLabel(m.label + badge)}"]`);
    }

    analysis.moduleEdges.forEach((e, idx) => {
      const touchesImpact =
        (e.to === targetId || directSet.has(e.to) || transitiveSet.has(e.to)) &&
        (directSet.has(e.from) || transitiveSet.has(e.from));
      const arrow = touchesImpact ? '==>' : '-->';
      lines.push(`  ${safeMermaidId(e.from)} ${arrow}|${e.weight} imports| ${safeMermaidId(e.to)}`);
      if (touchesImpact) {
        edgeStyles.push(`  linkStyle ${idx} stroke:#dc2626,stroke-width:2.5px`);
      } else {
        edgeStyles.push(`  linkStyle ${idx} stroke:#cbd5e1,stroke-width:1px`);
      }
    });
  } else {
    const involvedFiles = new Set<string>([
      targetId,
      ...directSet,
      ...transitiveSet,
      ...outgoingSet,
    ]);
    const fileList = analysis.files.filter((f) => involvedFiles.has(f.relativePath));
    for (const f of fileList) {
      const mId = safeMermaidId(f.relativePath);
      let badge = '';
      if (f.relativePath === targetId) {
        badge = ' [TARGET]';
        targetIds.push(mId);
      } else if (directSet.has(f.relativePath)) {
        badge = ' [DIRECT IMPACT]';
        directIds.push(mId);
      } else if (transitiveSet.has(f.relativePath)) {
        badge = ' [INDIRECT IMPACT]';
        transitiveIds.push(mId);
      } else if (outgoingSet.has(f.relativePath)) {
        badge = ' [DEPENDENCY]';
        outgoingIds.push(mId);
      } else {
        safeIds.push(mId);
      }
      lines.push(`  ${mId}["${escapeMermaidLabel(path.basename(f.relativePath) + badge)}"]`);
    }

    let edgeIdx = 0;
    for (const f of fileList) {
      for (const imp of f.imports) {
        if (imp.resolvedFile && involvedFiles.has(imp.resolvedFile)) {
          const isImpact = directSet.has(f.relativePath) || transitiveSet.has(f.relativePath);
          lines.push(`  ${safeMermaidId(f.relativePath)} ${isImpact ? '==>' : '-->'} ${safeMermaidId(imp.resolvedFile)}`);
          edgeStyles.push(
            isImpact
              ? `  linkStyle ${edgeIdx} stroke:#dc2626,stroke-width:2.5px`
              : `  linkStyle ${edgeIdx} stroke:#94a3b8,stroke-width:1.5px`,
          );
          edgeIdx++;
        }
      }
    }
  }

  lines.push('  classDef target fill:#fee2e2,stroke:#dc2626,stroke-width:3px,color:#7f1d1d,font-weight:bold');
  lines.push('  classDef direct fill:#fef2f2,stroke:#ef4444,stroke-width:2px,color:#991b1b,font-weight:bold');
  lines.push('  classDef transitive fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#78350f,font-weight:bold');
  lines.push('  classDef dep fill:#eff6ff,stroke:#3b82f6,stroke-width:1.5px,color:#1e40af');
  lines.push('  classDef safe fill:#f8fafc,stroke:#cbd5e1,stroke-width:1px,color:#64748b');
  if (targetIds.length) lines.push(`  class ${targetIds.join(',')} target`);
  if (directIds.length) lines.push(`  class ${directIds.join(',')} direct`);
  if (transitiveIds.length) lines.push(`  class ${transitiveIds.join(',')} transitive`);
  if (outgoingIds.length) lines.push(`  class ${outgoingIds.join(',')} dep`);
  if (safeIds.length) lines.push(`  class ${safeIds.join(',')} safe`);
  lines.push(...edgeStyles);

  const mermaidHighlighted = lines.join('\n');

  const md = [
    `## Blast Radius Impact Analysis: \`${impact.matchedTarget.label}\``,
    '',
    `### Plain-English Summary`,
    impact.summary,
    '',
    `### Direct Dependents (${impact.directDependents.length})`,
    ...(impact.directDependents.length
      ? impact.directDependents.map((d) => `- **${d.id}** (${d.via})`)
      : ['- None']),
    '',
    `### Transitive Ripple Effects (${impact.transitiveDependents.length})`,
    ...(impact.transitiveDependents.length
      ? impact.transitiveDependents.slice(0, 20).map((t) => `- **${t.id}** (depth ${t.depth}: ${t.path.join(' -> ')})`)
      : ['- None']),
    '',
    '### Highlighted Impact Graph',
    '```mermaid',
    mermaidHighlighted,
    '```',
  ];

  return {
    mermaidHighlighted,
    archifyIr: {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: {
        title: `Blast Radius: ${impact.matchedTarget.label}`,
        subtitle: impact.summary,
      },
      layout: { mode: 'auto' },
      components: [
        {
          id: safeArchId(targetId),
          type: 'backend',
          label: impact.matchedTarget.label,
          tag: 'TARGET NODE',
          change: 'removed',
          explanation: impact.summary,
        },
        ...impact.directDependents.map((d) => ({
          id: safeArchId(d.id),
          type: 'frontend',
          label: d.id,
          tag: 'WILL BREAK',
          change: 'removed',
          explanation: `Directly depends on ${impact.matchedTarget.label} (${d.via}).`,
        })),
        ...impact.transitiveDependents
          .filter((t) => !directSet.has(t.id))
          .slice(0, 15)
          .map((t) => ({
            id: safeArchId(t.id),
            type: 'frontend',
            label: t.id,
            tag: 'INDIRECT IMPACT',
            change: 'modified',
            explanation: `Affected at depth ${t.depth} via ${t.path.join(' -> ')}.`,
          })),
      ],
      connections: impact.transitiveDependents.slice(0, 25).map((t) => ({
        from: safeArchId(t.path[0] || t.id),
        to: safeArchId(t.path[1] || targetId),
        label: `depth ${t.depth}`,
        variant: 'emphasis',
        change: directSet.has(t.id) ? 'removed' : 'modified',
        emphasis: true,
      })),
    },
    explanationMarkdown: md.join('\n'),
  };
}

export function analyzeDiffAndHighlightGraph(
  analysis: ProjectArchitectureAnalysis,
  options: {
    baseRef?: string;
    changedTargets?: string[];
    graphflowDiff?: any;
  } = {},
) {
  // 1. If GraphFlow returned a live Local vs GitHub diff, visualize & highlight it directly!
  if (options.graphflowDiff && Array.isArray(options.graphflowDiff.elements)) {
    const gfDiff = options.graphflowDiff;
    const statusByName = new Map<string, string>();
    for (const el of gfDiff.elements) {
      statusByName.set(el.id, el.status);
    }

    const lines: string[] = ['flowchart LR'];
    const addedIds: string[] = [];
    const deletedIds: string[] = [];
    const modifiedIds: string[] = [];
    const syncedIds: string[] = [];

    const allIds = new Set<string>(analysis.graphflow.nodes.map((n) => n.id));
    for (const el of gfDiff.elements) {
      const mId = safeMermaidId(el.id);
      let badge = '';
      if (el.status === 'added') {
        badge = ' [ADDED]';
        addedIds.push(mId);
      } else if (el.status === 'deleted') {
        badge = ' [DELETED]';
        deletedIds.push(mId);
      } else if (el.status === 'modified') {
        badge = ' [MODIFIED]';
        modifiedIds.push(mId);
      } else {
        syncedIds.push(mId);
      }
      if (!allIds.has(el.id) || el.status !== 'synced' || analysis.graphflow.nodes.length <= 40) {
        lines.push(`  ${mId}["${escapeMermaidLabel(el.name + badge)}"]`);
      }
    }

    const edgeStyles: string[] = [];
    analysis.graphflow.edges.forEach((e, idx) => {
      lines.push(`  ${safeMermaidId(e.source)} -->|${e.type}| ${safeMermaidId(e.target)}`);
      const sStatus = statusByName.get(e.source);
      const tStatus = statusByName.get(e.target);
      if (sStatus === 'deleted' || tStatus === 'deleted') {
        edgeStyles.push(`  linkStyle ${idx} stroke:#dc2626,stroke-width:2.5px`);
      } else if (sStatus === 'modified' || tStatus === 'modified') {
        edgeStyles.push(`  linkStyle ${idx} stroke:#d97706,stroke-width:2.5px`);
      } else if (sStatus === 'added' || tStatus === 'added') {
        edgeStyles.push(`  linkStyle ${idx} stroke:#16a34a,stroke-width:2.5px`);
      } else {
        edgeStyles.push(`  linkStyle ${idx} stroke:#cbd5e1,stroke-width:1px`);
      }
    });

    lines.push('  classDef added fill:#dcfce7,stroke:#16a34a,stroke-width:2.5px,color:#14532d,font-weight:bold');
    lines.push('  classDef deleted fill:#fee2e2,stroke:#dc2626,stroke-width:2.5px,color:#7f1d1d,font-weight:bold');
    lines.push('  classDef modified fill:#fef3c7,stroke:#d97706,stroke-width:2.5px,color:#78350f,font-weight:bold');
    lines.push('  classDef synced fill:#f8fafc,stroke:#cbd5e1,stroke-width:1px,color:#64748b');
    if (addedIds.length) lines.push(`  class ${addedIds.join(',')} added`);
    if (deletedIds.length) lines.push(`  class ${deletedIds.join(',')} deleted`);
    if (modifiedIds.length) lines.push(`  class ${modifiedIds.join(',')} modified`);
    if (syncedIds.length) lines.push(`  class ${syncedIds.join(',')} synced`);
    lines.push(...edgeStyles);

    const mermaidHighlighted = lines.join('\n');
    const changedItems = gfDiff.elements.filter((el: any) => el.status !== 'synced');

    const md = [
      `## Local vs GitHub Diff & Highlighted Graph`,
      `**Compared against:** ${gfDiff.sourceLabel}`,
      '',
      `### Plain-English Summary`,
      gfDiff.summaryText,
      '',
      `### Changes Detected (${changedItems.length})`,
      ...(changedItems.length
        ? changedItems.map((c: any) => `- **[${c.status.toUpperCase()}] ${c.name}** (\`${c.file}\`): ${c.explanation}`)
        : ['- No differences — local code and GitHub match cleanly.']),
      '',
      '### Diff Highlighted Graph',
      '```mermaid',
      mermaidHighlighted,
      '```',
    ];

    return {
      source: 'graphflow-diff',
      sourceLabel: gfDiff.sourceLabel,
      counts: gfDiff.counts,
      changes: changedItems,
      mermaidHighlighted,
      archifyIr: {
        schema_version: 1,
        diagram_type: 'architecture',
        meta: {
          title: `Diff: ${gfDiff.sourceLabel}`,
          subtitle: gfDiff.summaryText,
        },
        layout: { mode: 'auto' },
        components: gfDiff.elements.slice(0, 35).map((el: any) => ({
          id: safeArchId(el.id),
          type: el.type === 'component' ? 'frontend' : el.type === 'db-access-point' ? 'database' : 'backend',
          label: el.name,
          sublabel: el.file,
          tag: el.status.toUpperCase(),
          ...(el.status !== 'synced' ? { change: el.status === 'deleted' ? 'removed' : el.status } : {}),
          explanation: el.explanation,
        })),
        connections: [],
      },
      explanationMarkdown: md.join('\n'),
    };
  }

  // 2. Standalone Local Git Diff / Explicit Changed Targets
  const fileStatusMap = new Map<string, 'added' | 'deleted' | 'modified'>();
  let sourceLabel = 'Explicit Changed Targets';

  if (options.changedTargets && options.changedTargets.length > 0) {
    for (const t of options.changedTargets) {
      const normalized = t.trim().replace(/\\/g, '/').replace(/^\/+/, '');
      fileStatusMap.set(normalized, 'modified');
    }
  } else {
    // Run safe read-only git status + optional git diff against baseRef
    try {
      const baseRef = (options.baseRef || '').trim();
      sourceLabel = baseRef ? `Git diff vs ${baseRef}` : 'Local Git Working Tree (uncommitted changes)';

      if (baseRef) {
        const diffOut = execFileSync('git', ['diff', '--name-status', baseRef], {
          cwd: analysis.projectRoot,
          encoding: 'utf8',
          timeout: 4000,
        });
        for (const line of diffOut.split(/\r?\n/)) {
          if (!line.trim()) continue;
          const [code, ...rest] = line.trim().split(/\s+/);
          const filePath = rest[rest.length - 1]?.replace(/\\/g, '/');
          if (!filePath) continue;
          if (code.startsWith('A')) fileStatusMap.set(filePath, 'added');
          else if (code.startsWith('D')) fileStatusMap.set(filePath, 'deleted');
          else fileStatusMap.set(filePath, 'modified');
        }
      }

      const statusOut = execFileSync('git', ['status', '--porcelain'], {
        cwd: analysis.projectRoot,
        encoding: 'utf8',
        timeout: 4000,
      });
      for (const line of statusOut.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const code = line.slice(0, 2);
        const filePath = line.slice(3).trim().replace(/\\/g, '/').split(' -> ').pop() || '';
        if (!filePath) continue;
        if (code.includes('?') || code.includes('A')) fileStatusMap.set(filePath, 'added');
        else if (code.includes('D')) fileStatusMap.set(filePath, 'deleted');
        else fileStatusMap.set(filePath, 'modified');
      }
    } catch {
      sourceLabel = 'Standalone Snapshot (no active git diff found)';
    }
  }

  // Map changed files to modules & find downstream impacted modules
  const moduleStatus = new Map<string, 'added' | 'deleted' | 'modified' | 'impacted' | 'synced'>();
  const changedModules = new Set<string>();
  const changeList: Array<{ name: string; kind: 'file' | 'module'; status: string; explanation: string }> = [];

  for (const [filePath, status] of fileStatusMap.entries()) {
    const matchedFile = analysis.files.find(
      (f) => f.relativePath === filePath || f.relativePath.endsWith(`/${filePath}`) || filePath.endsWith(f.relativePath),
    );
    changeList.push({
      name: filePath,
      kind: 'file',
      status,
      explanation:
        status === 'added'
          ? `New file "${filePath}" was added locally.`
          : status === 'deleted'
            ? `File "${filePath}" was deleted.`
            : `File "${filePath}" has local edits.`,
    });
    if (matchedFile) {
      changedModules.add(matchedFile.moduleId);
      const prev = moduleStatus.get(matchedFile.moduleId);
      if (prev !== 'deleted') moduleStatus.set(matchedFile.moduleId, status);
    } else {
      const matchedMod = analysis.modules.find((m) => m.id === filePath || filePath.startsWith(`${m.id}/`));
      if (matchedMod) {
        changedModules.add(matchedMod.id);
        moduleStatus.set(matchedMod.id, status);
      }
    }
  }

  // Trace downstream impacted modules via reverse edges
  const reverseAdj = new Map<string, string[]>();
  for (const e of analysis.moduleEdges) {
    const rev = reverseAdj.get(e.to) || [];
    rev.push(e.from);
    reverseAdj.set(e.to, rev);
  }
  const queue = [...changedModules];
  const visited = new Set<string>(changedModules);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const caller of reverseAdj.get(cur) || []) {
      if (!visited.has(caller)) {
        visited.add(caller);
        if (!moduleStatus.has(caller)) {
          moduleStatus.set(caller, 'impacted');
          changeList.push({
            name: caller,
            kind: 'module',
            status: 'impacted',
            explanation: `Module "${caller}" depends on a changed module (${cur}) and may be affected.`,
          });
        }
        queue.push(caller);
      }
    }
  }

  const lines: string[] = ['flowchart LR'];
  const addedIds: string[] = [];
  const deletedIds: string[] = [];
  const modifiedIds: string[] = [];
  const impactedIds: string[] = [];
  const syncedIds: string[] = [];

  for (const m of analysis.modules) {
    const st = moduleStatus.get(m.id) || 'synced';
    const mId = safeMermaidId(m.id);
    let badge = '';
    if (st === 'added') {
      badge = ' [ADDED]';
      addedIds.push(mId);
    } else if (st === 'deleted') {
      badge = ' [DELETED]';
      deletedIds.push(mId);
    } else if (st === 'modified') {
      badge = ' [MODIFIED]';
      modifiedIds.push(mId);
    } else if (st === 'impacted') {
      badge = ' [IMPACTED]';
      impactedIds.push(mId);
    } else {
      syncedIds.push(mId);
    }
    lines.push(`  ${mId}["${escapeMermaidLabel(m.label + badge)}"]`);
  }

  const edgeStyles: string[] = [];
  analysis.moduleEdges.forEach((e, idx) => {
    const toChanged = changedModules.has(e.to);
    lines.push(`  ${safeMermaidId(e.from)} ${toChanged ? '==>' : '-->'}|${e.weight} imports| ${safeMermaidId(e.to)}`);
    if (toChanged) {
      edgeStyles.push(`  linkStyle ${idx} stroke:#d97706,stroke-width:2.5px`);
    } else {
      edgeStyles.push(`  linkStyle ${idx} stroke:#cbd5e1,stroke-width:1px`);
    }
  });

  lines.push('  classDef added fill:#dcfce7,stroke:#16a34a,stroke-width:2.5px,color:#14532d,font-weight:bold');
  lines.push('  classDef deleted fill:#fee2e2,stroke:#dc2626,stroke-width:2.5px,color:#7f1d1d,font-weight:bold');
  lines.push('  classDef modified fill:#fef3c7,stroke:#d97706,stroke-width:2.5px,color:#78350f,font-weight:bold');
  lines.push('  classDef impacted fill:#ffedd5,stroke:#ea580c,stroke-width:2px,color:#7c2d12,font-weight:bold');
  lines.push('  classDef synced fill:#f8fafc,stroke:#cbd5e1,stroke-width:1px,color:#64748b');
  if (addedIds.length) lines.push(`  class ${addedIds.join(',')} added`);
  if (deletedIds.length) lines.push(`  class ${deletedIds.join(',')} deleted`);
  if (modifiedIds.length) lines.push(`  class ${modifiedIds.join(',')} modified`);
  if (impactedIds.length) lines.push(`  class ${impactedIds.join(',')} impacted`);
  if (syncedIds.length) lines.push(`  class ${syncedIds.join(',')} synced`);
  lines.push(...edgeStyles);

  const mermaidHighlighted = lines.join('\n');
  const counts = {
    added: [...fileStatusMap.values()].filter((s) => s === 'added').length,
    deleted: [...fileStatusMap.values()].filter((s) => s === 'deleted').length,
    modified: [...fileStatusMap.values()].filter((s) => s === 'modified').length,
    impactedModules: impactedIds.length,
    syncedModules: syncedIds.length,
  };

  const summaryText =
    fileStatusMap.size === 0
      ? `No local git or target changes detected (${sourceLabel}). All ${analysis.modules.length} modules are synced.`
      : `Detected ${counts.added} added, ${counts.deleted} deleted, and ${counts.modified} modified file(s), impacting ${counts.impactedModules} downstream module(s).`;

  const md = [
    `## Code Diff & Downstream Impact Graph`,
    `**Source:** ${sourceLabel}`,
    '',
    `### Plain-English Summary`,
    summaryText,
    '',
    `### Highlighted Changes & Affected Modules`,
    ...(changeList.length
      ? changeList.map((c) => `- **[${c.status.toUpperCase()}] \`${c.name}\`**: ${c.explanation}`)
      : ['- Working tree is clean with zero pending changes.']),
    '',
    '### Diff Highlighted Graph',
    '```mermaid',
    mermaidHighlighted,
    '```',
  ];

  return {
    source: 'git-and-ast-diff',
    sourceLabel,
    counts,
    changes: changeList,
    mermaidHighlighted,
    archifyIr: {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: {
        title: `${analysis.projectName} Diff Impact`,
        subtitle: summaryText,
      },
      layout: { mode: 'auto' },
      components: analysis.modules.slice(0, 30).map((m) => {
        const st = moduleStatus.get(m.id) || 'synced';
        const change =
          st === 'added'
            ? 'added'
            : st === 'deleted'
              ? 'removed'
              : st === 'modified' || st === 'impacted'
                ? 'modified'
                : undefined;
        return {
          id: safeArchId(m.id),
          type: m.layer === 'frontend' ? 'frontend' : m.layer === 'database' ? 'database' : 'backend',
          label: m.label,
          sublabel: `${m.fileCount} files`,
          tag: st.toUpperCase(),
          ...(change ? { change } : {}),
          explanation: `Module status: ${st.toUpperCase()}.`,
        };
      }),
      connections: analysis.moduleEdges
        .filter((e) => analysis.modules.slice(0, 30).some((m) => m.id === e.from) && analysis.modules.slice(0, 30).some((m) => m.id === e.to))
        .map((e) => ({
          from: safeArchId(e.from),
          to: safeArchId(e.to),
          label: `${e.weight} imports`,
          variant: changedModules.has(e.to) ? 'emphasis' : 'default',
          ...(changedModules.has(e.to) ? { change: 'modified', emphasis: true } : {}),
        })),
    },
    explanationMarkdown: md.join('\n'),
  };
}

export function buildContractDriftBundle(
  analysis: ProjectArchitectureAnalysis,
  graphflowReport?: any,
) {
  if (graphflowReport && Array.isArray(graphflowReport.items)) {
    const lines: string[] = ['flowchart LR'];
    const okIds: string[] = [];
    const driftIds: string[] = [];
    const missingIds: string[] = [];
    const edgeStyles: string[] = [];

    graphflowReport.items.forEach((item: any, idx: number) => {
      const compId = safeMermaidId(`comp_${item.componentName}`);
      const epId = safeMermaidId(`ep_${item.httpMethod}_${item.endpoint}`);
      lines.push(`  ${compId}["${escapeMermaidLabel(item.componentName)}"]`);
      lines.push(`  ${epId}("${escapeMermaidLabel(`${item.httpMethod} ${item.endpoint}`)}")`);
      if (item.status === 'drift') {
        driftIds.push(epId);
        lines.push(`  ${compId} ==>|"DRIFT: missing ${escapeMermaidLabel((item.missingFields || []).join(', '))}"| ${epId}`);
        edgeStyles.push(`  linkStyle ${idx} stroke:#dc2626,stroke-width:2.5px`);
      } else if (item.status === 'missing-route') {
        missingIds.push(epId);
        lines.push(`  ${compId} -.->|"MISSING ROUTE / DYNAMIC"| ${epId}`);
        edgeStyles.push(`  linkStyle ${idx} stroke:#d97706,stroke-width:2.5px`);
      } else {
        okIds.push(epId);
        lines.push(`  ${compId} -->|synced| ${epId}`);
        edgeStyles.push(`  linkStyle ${idx} stroke:#16a34a,stroke-width:1.5px`);
      }
    });

    lines.push('  classDef ok fill:#dcfce7,stroke:#16a34a,color:#14532d');
    lines.push('  classDef drift fill:#fee2e2,stroke:#dc2626,stroke-width:2.5px,color:#7f1d1d,font-weight:bold');
    lines.push('  classDef missing fill:#fef3c7,stroke:#d97706,stroke-width:2.5px,color:#78350f,font-weight:bold');
    if (okIds.length) lines.push(`  class ${okIds.join(',')} ok`);
    if (driftIds.length) lines.push(`  class ${driftIds.join(',')} drift`);
    if (missingIds.length) lines.push(`  class ${missingIds.join(',')} missing`);
    lines.push(...edgeStyles);

    const mermaidHighlighted = lines.join('\n');
    const md = [
      `## API Contract Drift Report`,
      `**Mode:** ${graphflowReport.modeLabel}`,
      '',
      `### Plain-English Summary`,
      graphflowReport.summaryText,
      '',
      '### Contract Checks',
      ...graphflowReport.items.map(
        (item: any) => `- **[${item.status.toUpperCase()}] ${item.componentName} -> ${item.httpMethod} ${item.endpoint}**: ${item.explanation}`,
      ),
      '',
      '### Highlighted Contract Graph',
      '```mermaid',
      mermaidHighlighted,
      '```',
    ];

    return {
      source: 'graphflow-contract-drift',
      report: graphflowReport,
      mermaidHighlighted,
      explanationMarkdown: md.join('\n'),
    };
  }

  // Standalone AST contract & unresolved check across any project
  const allRoutes = analysis.files.flatMap((f) =>
    f.routes.map((r) => ({ ...r, file: f.relativePath })),
  );
  const allCalls = analysis.files.flatMap((f) =>
    f.apiCalls.map((c) => ({ ...c, file: f.relativePath })),
  );

  const normalizeEndpoint = (p: string) => p.replace(/\/:[A-Za-z0-9_]+/g, '/:param').replace(/\$\{[^}]+\}/g, ':param');
  const routeSet = new Map(allRoutes.map((r) => [`${r.method.toUpperCase()}:${normalizeEndpoint(r.path)}`, r]));

  const items = allCalls.map((c) => {
    if (c.isDynamic) {
      return {
        caller: c.callerSymbol,
        file: c.file,
        line: c.line,
        method: c.httpMethod,
        endpoint: c.targetPattern,
        status: 'unresolved-dynamic' as const,
        explanation: `"${c.callerSymbol}" makes a dynamic API call (${c.targetPattern}) that resolves at runtime.`,
      };
    }
    const matched = routeSet.get(`${c.httpMethod.toUpperCase()}:${normalizeEndpoint(c.targetPattern)}`);
    if (!matched) {
      return {
        caller: c.callerSymbol,
        file: c.file,
        line: c.line,
        method: c.httpMethod,
        endpoint: c.targetPattern,
        status: 'missing-route' as const,
        explanation: `"${c.callerSymbol}" calls ${c.httpMethod} ${c.targetPattern}, but no matching backend route handler was found.`,
      };
    }
    return {
      caller: c.callerSymbol,
      file: c.file,
      line: c.line,
      method: c.httpMethod,
      endpoint: c.targetPattern,
      status: 'synced' as const,
      explanation: `"${c.callerSymbol}" matches backend route ${matched.method} ${matched.path} cleanly.`,
    };
  });

  const lines: string[] = ['flowchart LR'];
  const edgeStyles: string[] = [];
  const okIds: string[] = [];
  const missingIds: string[] = [];
  const dynIds: string[] = [];

  items.forEach((item, idx) => {
    const cId = safeMermaidId(`call_${item.caller}_${idx}`);
    const eId = safeMermaidId(`route_${item.method}_${item.endpoint}`);
    lines.push(`  ${cId}["${escapeMermaidLabel(item.caller)}"]`);
    lines.push(`  ${eId}("${escapeMermaidLabel(`${item.method} ${item.endpoint}`)}")`);
    if (item.status === 'synced') {
      okIds.push(eId);
      lines.push(`  ${cId} -->|matched| ${eId}`);
      edgeStyles.push(`  linkStyle ${idx} stroke:#16a34a,stroke-width:1.5px`);
    } else if (item.status === 'unresolved-dynamic') {
      dynIds.push(eId);
      lines.push(`  ${cId} -.->|dynamic/unresolved| ${eId}`);
      edgeStyles.push(`  linkStyle ${idx} stroke:#d97706,stroke-width:2px`);
    } else {
      missingIds.push(eId);
      lines.push(`  ${cId} ==>|missing backend route| ${eId}`);
      edgeStyles.push(`  linkStyle ${idx} stroke:#dc2626,stroke-width:2.5px`);
    }
  });

  lines.push('  classDef ok fill:#dcfce7,stroke:#16a34a,color:#14532d');
  lines.push('  classDef missing fill:#fee2e2,stroke:#dc2626,stroke-width:2.5px,color:#7f1d1d,font-weight:bold');
  lines.push('  classDef dyn fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#78350f');
  if (okIds.length) lines.push(`  class ${okIds.join(',')} ok`);
  if (missingIds.length) lines.push(`  class ${missingIds.join(',')} missing`);
  if (dynIds.length) lines.push(`  class ${dynIds.join(',')} dyn`);
  lines.push(...edgeStyles);

  const mermaidHighlighted = lines.join('\n');
  const syncedCount = items.filter((i) => i.status === 'synced').length;
  const missingCount = items.filter((i) => i.status === 'missing-route').length;
  const unresolvedCount = items.filter((i) => i.status === 'unresolved-dynamic').length;

  const summaryText = `Checked ${items.length} frontend API call(s) against ${allRoutes.length} backend route(s): ${syncedCount} matched, ${missingCount} missing route(s), ${unresolvedCount} dynamic/unresolved call(s).`;

  return {
    source: 'standalone-ast-contracts',
    report: {
      totalContracts: items.length,
      syncedCount,
      missingRouteCount: missingCount,
      unresolvedCount,
      summaryText,
      items,
    },
    mermaidHighlighted,
    explanationMarkdown: [
      '## API Contract & Unresolved Dependency Check',
      '',
      '### Plain-English Summary',
      summaryText,
      '',
      '### Findings',
      ...(items.length ? items.map((i) => `- **[${i.status.toUpperCase()}]**: ${i.explanation}`) : ['- No frontend API calls detected in scanned files.']),
      '',
      '### Highlighted Contract Graph',
      '```mermaid',
      mermaidHighlighted,
      '```',
    ].join('\n'),
  };
}
