import { DependencyGraph, GraphNode, SimulationResult } from '../../graph-builder/src/types';

function sanitizeId(raw: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  if (!cleaned) return 'node';
  return /^[a-z]/.test(cleaned) ? cleaned : `n-${cleaned}`;
}

function mapNodeType(type: GraphNode['type']): 'frontend' | 'cloud' | 'backend' | 'database' {
  switch (type) {
    case 'component':
      return 'frontend';
    case 'route':
      return 'cloud';
    case 'service-function':
      return 'backend';
    case 'db-access-point':
      return 'database';
  }
}

export function graphflowToArchifyIr(
  graph: DependencyGraph,
  simulation?: SimulationResult | null,
  options?: { maxNodes?: number; maxEdgesPerSource?: number },
) {
  const maxNodes = options?.maxNodes ?? 24;
  const maxEdgesPerSource = options?.maxEdgesPerSource ?? 14;
  const idMap = new Map<string, string>();
  const usedIds = new Set<string>();
  const components: Array<Record<string, any>> = [];
  const layerIds: Record<GraphNode['type'], string[]> = {
    component: [],
    route: [],
    'service-function': [],
    'db-access-point': [],
  };

  const degree = new Map<string, number>();
  for (const edge of graph.edges) {
    degree.set(edge.source, (degree.get(edge.source) || 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) || 0) + 1);
  }

  const targetId = simulation?.scenario?.targetNodeId;
  const connectedToImpacted = new Set<string>();
  if (simulation) {
    for (const edge of graph.edges) {
      const sStatus = simulation.nodes?.[edge.source]?.status;
      const tStatus = simulation.nodes?.[edge.target]?.status;
      if (
        edge.source === targetId ||
        edge.target === targetId ||
        (sStatus && sStatus !== 'Safe') ||
        (tStatus && tStatus !== 'Safe')
      ) {
        connectedToImpacted.add(edge.source);
        connectedToImpacted.add(edge.target);
      }
    }
  }

  const prioritizedNodes =
    graph.nodes.length <= maxNodes
      ? graph.nodes
      : [...graph.nodes]
          .sort((a, b) => {
            const score = (n: GraphNode) => {
              if (n.id === targetId) return 10000;
              const st = simulation?.nodes?.[n.id]?.status;
              if (st && st !== 'Safe') return 5000;
              if (connectedToImpacted.has(n.id)) return 2000;
              return degree.get(n.id) || 0;
            };
            return score(b) - score(a);
          })
          .slice(0, maxNodes);

  for (const node of prioritizedNodes) {
    let archId = sanitizeId(node.id);
    let suffix = 1;
    while (usedIds.has(archId)) {
      archId = `${sanitizeId(node.id)}-${suffix++}`;
    }
    usedIds.add(archId);
    idMap.set(node.id, archId);
    layerIds[node.type].push(archId);

    const simNode = simulation?.nodes?.[node.id];
    const status = simNode?.status;
    const isRootTarget = simulation?.scenario?.targetNodeId === node.id;
    const tag =
      isRootTarget
        ? 'TARGET NODE'
        : status === 'Failed'
        ? 'WILL BREAK'
        : status === 'Degraded'
        ? 'SAFE FALLBACK'
        : status === 'Affected'
        ? 'CHECK NEEDED'
        : node.httpMethod
          ? node.httpMethod
          : undefined;

    const sublabel =
      node.type === 'route'
        ? node.routePath || node.label
        : node.file
          ? `${node.file.split('/').pop()}:${node.line}`
          : node.type;

    const comp: Record<string, any> = {
      id: archId,
      type: mapNodeType(node.type),
      label: (node.name || node.label).slice(0, 48),
      sublabel: sublabel.slice(0, 48),
    };

    if (tag) comp.tag = tag;
    if (simulation) {
      if (isRootTarget || status === 'Failed') {
        comp.change = 'removed';
        comp.emphasis = true;
      } else if (status === 'Degraded' || status === 'Affected') {
        comp.change = 'modified';
        comp.emphasis = true;
      }
      if (status && status !== 'Safe' && simNode?.reason) {
        comp.explanation = simNode.reason.slice(0, 280);
      }
    }
    components.push(comp);
  }

  if (components.length === 0) {
    components.push({
      id: 'empty-project',
      type: 'cloud',
      label: 'No JS/TS Routes or Components Found',
      sublabel: 'Check project path or folder structure',
      tag: 'EMPTY',
    });
  }

  const boundaries: Array<Record<string, any>> = [];
  if (layerIds.component.length) {
    boundaries.push({
      kind: 'region',
      label: 'React Frontend',
      wraps: layerIds.component,
    });
  }
  const backendWraps = [...layerIds.route, ...layerIds['service-function']];
  if (backendWraps.length) {
    boundaries.push({
      kind: 'security-group',
      label: 'Express API & Services',
      wraps: backendWraps,
    });
  }
  if (layerIds['db-access-point'].length) {
    boundaries.push({
      kind: 'region',
      label: 'Database Layer',
      wraps: layerIds['db-access-point'],
    });
  }

  const seenEdgeIds = new Set<string>();
  const edgesPerSourceCount = new Map<string, number>();
  const connections: Array<Record<string, any>> = [];
  const sortedEdges = [...graph.edges].sort((a, b) => {
    const aImp =
      (simulation?.nodes?.[a.source]?.status && simulation.nodes[a.source].status !== 'Safe') ||
      (simulation?.nodes?.[a.target]?.status && simulation.nodes[a.target].status !== 'Safe')
        ? 1
        : 0;
    const bImp =
      (simulation?.nodes?.[b.source]?.status && simulation.nodes[b.source].status !== 'Safe') ||
      (simulation?.nodes?.[b.target]?.status && simulation.nodes[b.target].status !== 'Safe')
        ? 1
        : 0;
    return bImp - aImp;
  });

  for (const edge of sortedEdges) {
    const from = idMap.get(edge.source);
    const to = idMap.get(edge.target);
    if (!from || !to || from === to) continue;

    const sourceStatus = simulation?.nodes?.[edge.source]?.status;
    const targetStatus = simulation?.nodes?.[edge.target]?.status;
    const impacted =
      (sourceStatus && sourceStatus !== 'Safe') ||
      (targetStatus && targetStatus !== 'Safe');

    const srcCount = edgesPerSourceCount.get(from) || 0;
    if (!impacted && srcCount >= maxEdgesPerSource) continue;
    edgesPerSourceCount.set(from, srcCount + 1);

    let edgeId = sanitizeId(`${from}-to-${to}`);
    let idx = 1;
    while (seenEdgeIds.has(edgeId)) {
      edgeId = `${sanitizeId(`${from}-to-${to}`)}-${idx++}`;
    }
    seenEdgeIds.add(edgeId);

    const sourceFailed = sourceStatus === 'Failed' || simulation?.scenario?.targetNodeId === edge.source;
    const targetFailed = targetStatus === 'Failed' || simulation?.scenario?.targetNodeId === edge.target;

    const conn: Record<string, any> = {
      id: edgeId,
      from,
      to,
      label: edge.type,
    };
    if (impacted) {
      conn.variant = 'emphasis';
      conn.emphasis = true;
      conn.change = sourceFailed || targetFailed ? 'removed' : 'modified';
    } else if (edge.runtimeStatus === 'confirmed') {
      conn.variant = 'default';
    } else {
      conn.variant = 'dashed';
    }
    connections.push(conn);
  }

  const cards: Array<Record<string, any>> = [
    {
      dot: 'cyan',
      title: 'Full-Stack Map',
      items: [
        `${graph.summary.totalComponents} screens, ${graph.summary.totalRoutes} API routes`,
        `${graph.summary.totalServices} backend services, ${graph.summary.totalDbAccessPoints} database queries`,
        `${graph.summary.matchRatePercentage}% endpoints matched cleanly`,
      ],
    },
    {
      dot: simulation ? 'rose' : 'emerald',
      title: simulation ? 'Impact Summary' : 'System Status',
      items: simulation
        ? [
            `Target: ${simulation.scenario.targetNodeId.split(':').pop()}`,
            `${simulation.statusCounts.Failed} part(s) will break completely`,
            `${simulation.statusCounts.Degraded} part(s) protected by fallback error handling`,
          ]
        : [
            'All parts are connected and healthy',
            'Select any target node above to test impact',
          ],
    },
  ];

  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: simulation
        ? `GraphFlow Blast Radius — ${simulation.scenario.name}`
        : 'GraphFlow Full-Stack Architecture',
      output: 'graphflow-architecture.html',
      quality_profile: 'standard',
      feedback_links: false,
    },
    layout: { mode: 'auto' },
    components,
    boundaries,
    connections,
    cards,
  };
}
