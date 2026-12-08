import React, { useState, useRef, useEffect } from 'react';
import { DependencyGraph, SimulationResult, SimulationScenario } from '../../packages/graph-builder/src/types';
import { NodeInspectorModal } from './NodeInspectorModal';
import {
  Sliders,
  Play,
  RotateCcw,
  AlertTriangle,
  Globe,
  Layers,
  Cpu,
  Database,
  RefreshCw,
  CheckCircle2
} from 'lucide-react';

interface Props {
  graph: DependencyGraph;
  simulation: SimulationResult | null;
  onRunSimulation: (scenario: SimulationScenario) => void;
  onResetSimulation: () => void;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  bridgeUrl: string | null;
  syncingArchify: boolean;
  onRefreshArchify: () => Promise<void>;
  theme?: 'light' | 'dark';
}

export const BlastRadiusView: React.FC<Props> = ({
  graph,
  simulation,
  onRunSimulation,
  onResetSimulation,
  selectedNodeId,
  onSelectNode,
  bridgeUrl,
  syncingArchify,
  theme = 'light',
}) => {
  const [selectedTarget, setSelectedTarget] = useState<string>(
    graph.nodes.find((n) => n.type === 'route')?.id || graph.nodes[0]?.id || ''
  );
  const [selectedAction, setSelectedAction] = useState<any>('remove_route');
  const [customField, setCustomField] = useState('userId');
  const [customNewField, setCustomNewField] = useState('accountIdentifier');
  const [customLatency, setCustomLatency] = useState(2500);

  useEffect(() => {
    if (!graph.nodes.some((n) => n.id === selectedTarget)) {
      setSelectedTarget(graph.nodes.find((n) => n.type === 'route')?.id || graph.nodes[0]?.id || '');
    }
  }, [graph, selectedTarget]);

  const reportTableRef = useRef<HTMLDivElement | null>(null);

  const selectedNode = selectedNodeId ? graph.nodes.find((n) => n.id === selectedNodeId) : null;
  const selectedNodeSimResult = selectedNodeId && simulation ? simulation.nodes[selectedNodeId] : undefined;

  const impactedNodeList = simulation
    ? Object.values(simulation.nodes)
        .filter((n) => n.status !== 'Safe')
        .sort((a, b) => {
          const isATarget = a.nodeId === simulation.scenario.targetNodeId ? -1 : 0;
          const isBTarget = b.nodeId === simulation.scenario.targetNodeId ? -1 : 0;
          if (isATarget !== isBTarget) return isATarget - isBTarget;
          const order: Record<string, number> = { Failed: 0, Affected: 1, Degraded: 2, Safe: 3 };
          return (order[a.status] ?? 4) - (order[b.status] ?? 4);
        })
    : [];

  const targetNodeObj = simulation ? graph.nodes.find((n) => n.id === simulation.scenario.targetNodeId) : null;
  const affectedCallers = simulation
    ? impactedNodeList.filter((n) => n.nodeId !== simulation.scenario.targetNodeId)
    : [];

  const handleCustomRun = () => {
    const targetNode = graph.nodes.find((n) => n.id === selectedTarget);
    onRunSimulation({
      id: `custom_${Date.now()}`,
      name: `Test: ${selectedAction} on ${targetNode?.name || selectedTarget}`,
      targetNodeId: selectedTarget,
      action: selectedAction,
      field: customField,
      newField: customNewField,
      latencyMs: customLatency,
    });
  };

  const handleScrollToReport = () => {
    reportTableRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const getNodeIcon = (type: string) => {
    switch (type) {
      case 'component':
        return <Layers className="w-4 h-4 text-indigo-500 shrink-0" />;
      case 'route':
        return <Globe className="w-4 h-4 text-cyan-600 shrink-0" />;
      case 'service-function':
        return <Cpu className="w-4 h-4 text-emerald-600 shrink-0" />;
      case 'db-access-point':
        return <Database className="w-4 h-4 text-amber-600 shrink-0" />;
      default:
        return null;
    }
  };

  const getPlainStatusLabel = (nodeId: string, status: string) => {
    if (simulation && nodeId === simulation.scenario.targetNodeId) {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white shadow-2xs shrink-0">
          Target Changed
        </span>
      );
    }
    if (status === 'Failed') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
          Will Break
        </span>
      );
    }
    if (status === 'Degraded') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
          Safe Fallback (Try/Catch)
        </span>
      );
    }
    if (status === 'Affected') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-orange-50 text-orange-700 border border-orange-200 shrink-0">
          Needs Check
        </span>
      );
    }
    return null;
  };

  const rawSrc = bridgeUrl || '/api/archify/blast-radius-live';
  const sep = rawSrc.includes('?') ? '&' : '?';
  const iframeSrc = `${rawSrc}${sep}theme=${theme}`;

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full pb-10">
      {/* 1. CUSTOM OUTAGE / CHANGE BUILDER */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center space-x-2 text-indigo-600 font-bold text-xs uppercase tracking-wider">
              <Sliders className="w-4 h-4 text-indigo-600" />
              <span>Test Any Component, API, or Database Change</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Pick a target element below and choose what happens to it. The graph will highlight it in red and show every part of your app that gets affected.
            </p>
          </div>

          {simulation && (
            <button
              onClick={onResetSimulation}
              disabled={syncingArchify}
              className="text-xs text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg border border-slate-200 font-medium flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${syncingArchify ? 'animate-spin' : ''}`} />
              <span>Reset Graph</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1.5">
              1. Pick Target Node (What is changing or removed?):
            </label>
            <select
              value={selectedTarget}
              onChange={(e) => setSelectedTarget(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition shadow-2xs cursor-pointer"
            >
              <optgroup label="API Routes">
                {graph.nodes
                  .filter((n) => n.type === 'route')
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      [API Route] {n.name}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="React UI Screens / Components">
                {graph.nodes
                  .filter((n) => n.type === 'component')
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      [UI Component] {n.name}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Backend Services">
                {graph.nodes
                  .filter((n) => n.type === 'service-function')
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      [Service] {n.name}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Database Queries">
                {graph.nodes
                  .filter((n) => n.type === 'db-access-point')
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      [Database] {n.name}
                    </option>
                  ))}
              </optgroup>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1.5">
              2. Pick What Happens:
            </label>
            <select
              value={selectedAction}
              onChange={(e) => setSelectedAction(e.target.value as any)}
              className="w-full bg-white border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition shadow-2xs cursor-pointer"
            >
              <option value="remove_route">Remove / Delete API Route (Stops Responding)</option>
              <option value="service_fail">Backend Service Crashes / Throws Error</option>
              <option value="db_fail">Database Stops Working / Connection Lost</option>
              <option value="field_rename">Rename Data Field (e.g. userId → accountId)</option>
              <option value="latency_increase">Becomes Very Slow (+ms Delay)</option>
            </select>
          </div>
        </div>

        {selectedAction === 'field_rename' && (
          <div className="grid grid-cols-2 gap-3 text-xs p-3 rounded-lg border border-slate-200 bg-slate-50">
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">Old Field Name:</label>
              <input
                type="text"
                value={customField}
                onChange={(e) => setCustomField(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded p-1.5 text-xs text-slate-800 outline-none focus:border-indigo-500"
                placeholder="e.g. userId"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">New Field Name:</label>
              <input
                type="text"
                value={customNewField}
                onChange={(e) => setCustomNewField(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded p-1.5 text-xs text-slate-800 outline-none focus:border-indigo-500"
                placeholder="e.g. accountIdentifier"
              />
            </div>
          </div>
        )}

        {selectedAction === 'latency_increase' && (
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
              <span>Slowdown Delay:</span>
              <span className="font-mono text-indigo-600 font-bold">+{customLatency}ms</span>
            </div>
            <input
              type="range"
              min="500"
              max="10000"
              step="500"
              value={customLatency}
              onChange={(e) => setCustomLatency(Number(e.target.value))}
              className="w-full accent-indigo-600 cursor-pointer"
            />
          </div>
        )}

        <button
          onClick={handleCustomRun}
          disabled={syncingArchify}
          className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-75"
        >
          {syncingArchify ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Checking Impact &amp; Highlighting Graph...</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-white" />
              <span>Check Impact &amp; Highlight Affected Parts</span>
            </>
          )}
        </button>
      </div>

      {/* PLAIN ENGLISH RESULT EXPLANATION BANNER */}
      {simulation && targetNodeObj && (
        <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 space-y-2 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse"></span>
              <h3 className="text-sm font-bold text-slate-900">
                Simple Result: What happens if you change &ldquo;{targetNodeObj.name}&rdquo;?
              </h3>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-semibold">
              <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200">
                Red [−] = Target / Will Break
              </span>
              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                Amber [~] = Safe Fallback / Slow
              </span>
            </div>
          </div>
          <p className="text-xs text-slate-700 leading-relaxed">
            {affectedCallers.length === 0 ? (
              <>
                Nothing else in your app depends on <strong>{targetNodeObj.name}</strong>. Changing or removing it will not affect any other screens or services.
              </>
            ) : (
              <>
                If <strong>{targetNodeObj.name}</strong> changes or stops working,{' '}
                <strong>{affectedCallers.length}</strong> other part(s) of your app will be affected:{' '}
                <span className="font-semibold text-slate-900">
                  {affectedCallers.map((c) => c.node.name).join(', ')}
                </span>
                . Look at the highlighted red and amber boxes in the graph below to see the exact path!
              </>
            )}
          </p>
        </div>
      )}

      {/* 2. ARCHIFY ARCHITECTURE LIVE SIMULATION GRAPH */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-xs relative">
        {syncingArchify && (
          <div className="absolute inset-0 bg-white/75 backdrop-blur-2xs z-30 flex items-center justify-center space-x-2">
            <RefreshCw className="w-5 h-5 text-indigo-600 animate-spin" />
            <span className="text-xs font-semibold text-slate-800">
              Highlighting Target &amp; Affected Nodes on Graph...
            </span>
          </div>
        )}
        <iframe
          key={iframeSrc}
          src={iframeSrc}
          title="GraphFlow Archify Blast Radius"
          className="w-full h-[640px] border-0 bg-white"
        />
      </div>

      {/* 3. CASCADING IMPACT SUMMARY */}
      {impactedNodeList.length > 0 && (
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-rose-500" />
              <h3 className="font-bold text-slate-900 uppercase tracking-wider text-xs">
                Affected Parts Summary ({impactedNodeList.length} Items)
              </h3>
            </div>
            <button
              onClick={handleScrollToReport}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition flex items-center gap-1 cursor-pointer"
            >
              <span>View Full Table</span>
              <span>&rarr;</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {impactedNodeList.map((res) => (
              <div
                key={res.nodeId}
                onClick={() => onSelectNode(res.nodeId)}
                className={`p-3.5 rounded-xl border transition cursor-pointer ${
                  simulation && res.nodeId === simulation.scenario.targetNodeId
                    ? 'border-rose-400 bg-rose-50/40 shadow-xs'
                    : selectedNodeId === res.nodeId
                    ? 'border-indigo-400 bg-indigo-50/40 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-slate-300 shadow-2xs'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs text-slate-900 truncate">
                    {res.node.name}
                  </span>
                  {getPlainStatusLabel(res.nodeId, res.status)}
                </div>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                  {res.reason}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. CASCADE PROPAGATION & IMPACT REPORT TABLE */}
      <div ref={reportTableRef} className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Step-by-Step Impact Breakdown
          </h3>
          <span className="text-xs text-slate-500 font-mono">
            {impactedNodeList.length} affected out of {graph.nodes.length} total parts
          </span>
        </div>

        {impactedNodeList.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <p className="text-sm font-semibold text-slate-800">Everything is Working Normally</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Choose any API route, React screen, backend service, or database query above and click the button to see which parts of your app get affected.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Part Name</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">What Happens</th>
                  <th className="py-3 px-4">Steps Away</th>
                  <th className="py-3 px-4">Simple Explanation</th>
                  <th className="py-3 px-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {impactedNodeList.map((res) => {
                  const node = res.node;
                  return (
                    <tr
                      key={res.nodeId}
                      className={`hover:bg-slate-50/70 transition cursor-pointer ${
                        selectedNodeId === res.nodeId ? 'bg-indigo-50/40' : ''
                      }`}
                      onClick={() => onSelectNode(res.nodeId)}
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900 flex items-center gap-2">
                        {getNodeIcon(node.type)}
                        <span>{node.name}</span>
                      </td>
                      <td className="py-3 px-4 text-slate-500 font-mono text-[11px]">
                        {node.type.replace('-function', '').replace('-point', '')}
                      </td>
                      <td className="py-3 px-4">{getPlainStatusLabel(res.nodeId, res.status)}</td>
                      <td className="py-3 px-4 font-mono text-slate-500 text-[11px]">
                        {res.nodeId === simulation?.scenario.targetNodeId
                          ? 'Target (0)'
                          : `${Math.max(1, res.propagationPath.length - 1)} step(s)`}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-md leading-relaxed">
                        {res.reason}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectNode(res.nodeId);
                          }}
                          className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition cursor-pointer"
                        >
                          View Code
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 5. NODE INSPECTOR MODAL OVERLAY */}
      {selectedNode && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl">
            <NodeInspectorModal
              node={selectedNode}
              simulationResult={selectedNodeSimResult}
              onClose={() => onSelectNode(null)}
              onSimulateNode={(nodeId) => {
                const node = graph.nodes.find((n) => n.id === nodeId);
                let action: any = 'service_fail';
                if (node?.type === 'route') action = 'remove_route';
                else if (node?.type === 'db-access-point') action = 'db_fail';
                else if (node?.type === 'component') action = 'dependency_removed';

                onRunSimulation({
                  id: `sim_node_${Date.now()}`,
                  name: `Test Failure on ${node?.name || nodeId}`,
                  targetNodeId: nodeId,
                  action,
                  description: `Testing impact if ${node?.name || nodeId} changes or is removed`,
                });
                onSelectNode(null);
              }}
              theme={theme}
            />
          </div>
        </div>
      )}
    </div>
  );
};
