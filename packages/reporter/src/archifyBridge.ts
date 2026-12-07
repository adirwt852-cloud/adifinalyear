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
) {
  const idMap = new Map<string, string>();
  const usedIds = new Set<string>();
  const components: Array<Record<string, any>> = [];
  const layerIds: Record<GraphNode['type'], string[]> = {
    component: [],
    route: [],
    'service-function': [],
    'db-access-point': [],
  };

  for (const node of graph.nodes) {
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
    const tag =
      status && status !== 'Safe'
        ? status.toUpperCase()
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
      label: node.name || node.label,
      sublabel: sublabel.slice(0, 48),
    };

    if (tag) comp.tag = tag;
    if (status && status !== 'Safe') {
      comp.emphasis = true;
      if (simNode.reason) {
        comp.explanation = simNode.reason.slice(0, 280);
      }
    }
    components.push(comp);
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
  const connections: Array<Record<string, any>> = [];
  for (const edge of graph.edges) {
    const from = idMap.get(edge.source);
    const to = idMap.get(edge.target);
    if (!from || !to || from === to) continue;

    let edgeId = sanitizeId(`${from}-to-${to}`);
    let idx = 1;
    while (seenEdgeIds.has(edgeId)) {
      edgeId = `${sanitizeId(`${from}-to-${to}`)}-${idx++}`;
    }
    seenEdgeIds.add(edgeId);

    const sourceStatus = simulation?.nodes?.[edge.source]?.status;
    const targetStatus = simulation?.nodes?.[edge.target]?.status;
    const impacted =
      (sourceStatus && sourceStatus !== 'Safe') ||
      (targetStatus && targetStatus !== 'Safe');

    const conn: Record<string, any> = {
      id: edgeId,
      from,
      to,
      label: edge.type,
    };
    if (impacted) {
      conn.variant = 'emphasis';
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
      title: 'Full-Stack Topology',
      items: [
        `${graph.summary.totalComponents} React components, ${graph.summary.totalRoutes} API routes`,
        `${graph.summary.totalServices} services, ${graph.summary.totalDbAccessPoints} DB access points`,
        `${graph.summary.matchRatePercentage}% route match rate`,
      ],
    },
    {
      dot: simulation ? 'rose' : 'emerald',
      title: simulation ? `Simulation: ${simulation.scenario.name}` : 'Baseline Health',
      items: simulation
        ? [
            `${simulation.statusCounts.Failed} Failed, ${simulation.statusCounts.Degraded} Degraded`,
            `${simulation.affectedComponentCount} UI components affected`,
            `Max propagation depth: ${simulation.maxPropagationDepth}`,
          ]
        : [
            `${graph.summary.confirmedEdges} runtime-confirmed edges`,
            `${graph.summary.unconfirmedEdges} unconfirmed static edges`,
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
