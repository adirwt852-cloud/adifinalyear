import {
  DependencyGraph,
  GraphEdge,
  GraphNode,
  NodeStatus,
  SimulationNodeResult,
  SimulationResult,
  SimulationScenario
} from '../../graph-builder/src/types';

function fileBasename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export class WhatIfSimulator {
  public runSimulation(graph: DependencyGraph, scenario: SimulationScenario): SimulationResult {
    const nodeMap = new Map<string, GraphNode>();
    for (const n of graph.nodes) {
      nodeMap.set(n.id, n);
    }

    // Build reverse adjacency list (Callee -> Callers) to propagate upstream to affected consumers
    const incomingEdges = new Map<string, GraphEdge[]>();
    for (const edge of graph.edges) {
      if (!incomingEdges.has(edge.target)) {
        incomingEdges.set(edge.target, []);
      }
      incomingEdges.get(edge.target)!.push(edge);
    }

    const nodeResults: Record<string, SimulationNodeResult> = {};

    // Initialize all nodes as Safe
    for (const node of graph.nodes) {
      nodeResults[node.id] = {
        nodeId: node.id,
        node,
        status: 'Safe',
        reason: 'This part works normally and is not affected by the change.',
        propagationPath: [],
        edgePath: []
      };
    }

    // Identify Root Cause Node
    const rootNode = nodeMap.get(scenario.targetNodeId);
    if (!rootNode) {
      return {
        scenario,
        timestamp: new Date().toISOString(),
        totalNodes: graph.nodes.length,
        statusCounts: { Safe: graph.nodes.length, Degraded: 0, Affected: 0, Failed: 0 },
        affectedComponentCount: 0,
        maxPropagationDepth: 0,
        nodes: nodeResults
      };
    }

    // Set Root Node Status based on action
    let rootStatus: NodeStatus = 'Failed';
    let rootReason = '';

    switch (scenario.action) {
      case 'remove_route':
        rootStatus = 'Failed';
        rootReason = `You chose to remove the "${rootNode.name}" API. Anything calling this API will no longer get a response.`;
        break;
      case 'service_fail':
        rootStatus = 'Failed';
        rootReason = `"${rootNode.name}" stopped working because of an error. Features that depend on it will fail unless protected.`;
        break;
      case 'db_fail':
        rootStatus = 'Failed';
        rootReason = `The database query "${rootNode.name}" cannot connect. Features that load or save this data will stop working.`;
        break;
      case 'dependency_removed':
        rootStatus = 'Failed';
        rootReason = `"${rootNode.name}" was deleted. Any screen or service that depends on it will break.`;
        break;
      case 'latency_increase':
        rootStatus = 'Degraded';
        rootReason = `"${rootNode.name}" became very slow (+${scenario.latencyMs || 2000}ms delay). Users waiting on it will see slow loading.`;
        break;
      case 'field_rename':
        rootStatus = 'Affected';
        rootReason = `The data field "${scenario.field}" was renamed to "${scenario.newField || 'newName'}" in "${rootNode.name}". Components using the old name may break.`;
        break;
    }

    nodeResults[rootNode.id] = {
      nodeId: rootNode.id,
      node: rootNode,
      status: rootStatus,
      reason: rootReason,
      propagationPath: [rootNode.id],
      edgePath: []
    };

    // Propagate upstream using BFS
    interface QueueItem {
      nodeId: string;
      currentStatus: NodeStatus;
      chain: string[];
      edgeChain: GraphEdge[];
      depth: number;
    }

    const queue: QueueItem[] = [
      {
        nodeId: rootNode.id,
        currentStatus: rootStatus,
        chain: [rootNode.id],
        edgeChain: [],
        depth: 0
      }
    ];

    const visited = new Set<string>();
    visited.add(rootNode.id);
    let maxPropagationDepth = 0;

    while (queue.length > 0) {
      const { nodeId, currentStatus, chain, edgeChain, depth } = queue.shift()!;
      maxPropagationDepth = Math.max(maxPropagationDepth, depth);

      const callers = incomingEdges.get(nodeId) || [];

      for (const edge of callers) {
        const callerNode = nodeMap.get(edge.source);
        if (!callerNode) continue;

        const directDepName = nodeMap.get(chain[chain.length - 1])?.name || chain[chain.length - 1];

        // Determine caller's downstream status
        let callerStatus: NodeStatus = 'Failed';
        let explanation = '';

        if (scenario.action === 'latency_increase') {
          callerStatus = 'Degraded';
          explanation = `"${callerNode.name}" waits for "${directDepName}", so it will load slowly (+${scenario.latencyMs || 2000}ms delay) for users.`;
        } else if (scenario.action === 'field_rename') {
          const field = scenario.field || '';
          const hasFieldBlame = edge.destructuredFields && edge.destructuredFields.includes(field);
          const compMeta = callerNode.metadata?.destructuredFields as string[] | undefined;
          const compHasField = compMeta && compMeta.includes(field);

          if (hasFieldBlame || compHasField) {
            callerStatus = 'Failed';
            explanation = `"${callerNode.name}" will break because it directly reads the "${field}" field (line ${edge.line}), which no longer exists after renaming.`;
            nodeResults[callerNode.id].fieldBlame = {
              field,
              line: edge.line,
              confidence: 'high',
              explanation
            };
          } else if (edge.type === 'calls' && callerNode.type === 'component') {
            callerStatus = 'Affected';
            explanation = `"${callerNode.name}" receives data from "${rootNode.name}". Please check it to make sure it does not use the old field name.`;
            nodeResults[callerNode.id].fieldBlame = {
              field,
              line: edge.line,
              confidence: 'medium',
              explanation
            };
          } else {
            callerStatus = 'Safe';
          }
        } else {
          // Failure scenario (route, service, or DB outage)
          if (edge.isTryCatchGuarded || callerNode.hasTryCatch) {
            callerStatus = 'Degraded';
            explanation = `"${callerNode.name}" uses "${directDepName}", which stopped working. Good news: it has error protection (try/catch), so it won't crash and will show a fallback message instead.`;
          } else {
            callerStatus = 'Failed';
            explanation = `"${callerNode.name}" depends on "${directDepName}", which stopped working. Because it has no error protection, "${callerNode.name}" will crash or break completely.`;
          }
        }

        // Priority logic for existing status: Failed > Affected > Degraded > Safe
        const existingStatus = nodeResults[callerNode.id]?.status || 'Safe';
        const priorityOrder: Record<NodeStatus, number> = { Failed: 4, Affected: 3, Degraded: 2, Safe: 1 };

        if (priorityOrder[callerStatus] >= priorityOrder[existingStatus]) {
          const newChain = [...chain, callerNode.id];
          const newEdgeChain = [...edgeChain, edge];

          nodeResults[callerNode.id] = {
            ...nodeResults[callerNode.id],
            nodeId: callerNode.id,
            node: callerNode,
            status: callerStatus,
            reason: explanation,
            propagationPath: newChain,
            edgePath: newEdgeChain
          };

          queue.push({
            nodeId: callerNode.id,
            currentStatus: callerStatus,
            chain: newChain,
            edgeChain: newEdgeChain,
            depth: depth + 1
          });
        }
      }
    }

    // Count summary metrics
    let safeCount = 0;
    let degradedCount = 0;
    let affectedCount = 0;
    let failedCount = 0;
    let affectedComponents = 0;

    for (const res of Object.values(nodeResults)) {
      if (res.status === 'Safe') safeCount++;
      else if (res.status === 'Degraded') degradedCount++;
      else if (res.status === 'Affected') affectedCount++;
      else if (res.status === 'Failed') failedCount++;

      if (res.node.type === 'component' && res.status !== 'Safe') {
        affectedComponents++;
      }
    }

    return {
      scenario,
      timestamp: new Date().toISOString(),
      totalNodes: graph.nodes.length,
      statusCounts: {
        Safe: safeCount,
        Degraded: degradedCount,
        Affected: affectedCount,
        Failed: failedCount
      },
      affectedComponentCount: affectedComponents,
      maxPropagationDepth,
      nodes: nodeResults
    };
  }

  public compareScenarios(simA: SimulationResult, simB: SimulationResult): {
    scenarioA: SimulationResult;
    scenarioB: SimulationResult;
    diffSummary: {
      affectedComponentsDiff: number; // A - B
      failedNodesDiff: number;
      degradedNodesDiff: number;
      propagationDepthDiff: number;
    };
    nodeDiffTable: Array<{
      nodeId: string;
      name: string;
      type: string;
      statusA: NodeStatus;
      statusB: NodeStatus;
      reasonA: string;
      reasonB: string;
    }>;
  } {
    const allNodeIds = new Set([...Object.keys(simA.nodes), ...Object.keys(simB.nodes)]);
    const nodeDiffTable: any[] = [];

    for (const id of allNodeIds) {
      const resA = simA.nodes[id];
      const resB = simB.nodes[id];
      const node = resA?.node || resB?.node;
      if (resA?.status !== 'Safe' || resB?.status !== 'Safe') {
        nodeDiffTable.push({
          nodeId: id,
          name: node?.name || id,
          type: node?.type || 'unknown',
          statusA: resA?.status || 'Safe',
          statusB: resB?.status || 'Safe',
          reasonA: resA?.reason || 'Unaffected',
          reasonB: resB?.reason || 'Unaffected'
        });
      }
    }

    return {
      scenarioA: simA,
      scenarioB: simB,
      diffSummary: {
        affectedComponentsDiff: simA.affectedComponentCount - simB.affectedComponentCount,
        failedNodesDiff: simA.statusCounts.Failed - simB.statusCounts.Failed,
        degradedNodesDiff: simA.statusCounts.Degraded - simB.statusCounts.Degraded,
        propagationDepthDiff: simA.maxPropagationDepth - simB.maxPropagationDepth
      },
      nodeDiffTable
    };
  }
}
