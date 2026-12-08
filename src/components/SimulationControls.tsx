import React, { useState } from 'react';
import { DependencyGraph, SimulationScenario } from '../../packages/graph-builder/src/types';
import { Zap, Play, RotateCcw, Sliders, Shield, AlertCircle, RefreshCw } from 'lucide-react';

interface Props {
  graph: DependencyGraph;
  onRunSimulation: (scenario: SimulationScenario) => void;
  onReset: () => void;
  theme?: 'light' | 'dark';
}

const PRESET_SCENARIOS: SimulationScenario[] = [
  {
    id: 'preset-1',
    name: '1. Remove Route: GET /api/users/:id',
    targetNodeId: 'route:GET:/api/users/:id',
    action: 'remove_route',
    description: 'Simulates unmounting /api/users/:id. UserProfile gracefully degrades via try/catch.'
  },
  {
    id: 'preset-2',
    name: '2. Service Outage: userService.findUserById',
    targetNodeId: 'service:userService:findUserById',
    action: 'service_fail',
    description: 'Cascades through both /api/users/:id route and order checkout validation in orderService.'
  },
  {
    id: 'preset-3',
    name: '3. DB Outage: db.orders.*',
    targetNodeId: 'db:db.orders.findOne',
    action: 'db_fail',
    description: 'Simulates database outage on orders collection. OrderSummary fails due to unhandled promise rejection.'
  },
  {
    id: 'preset-4',
    name: '4. Field Rename: User.userId ➔ accountIdentifier',
    targetNodeId: 'route:GET:/api/users/:id',
    action: 'field_rename',
    field: 'userId',
    newField: 'accountIdentifier',
    description: 'Performs AST field-level dataflow tracking to find exact JSX destructuring blame in UserProfile.tsx.'
  },
  {
    id: 'preset-5',
    name: '5. Latency Spike: db.users.findOne (+2500ms)',
    targetNodeId: 'db:db.users.findOne',
    action: 'latency_increase',
    latencyMs: 2500,
    description: 'Simulates DB query degradation. Direct callers become Degraded without triggering full outage cascade.'
  }
];

export const SimulationControls: React.FC<Props> = ({ graph, onRunSimulation, onReset, theme = 'light' }) => {
  const [selectedTarget, setSelectedTarget] = useState<string>(graph.nodes[0]?.id || '');
  const [selectedAction, setSelectedAction] = useState<any>('remove_route');
  const [customField, setCustomField] = useState('userId');
  const [customNewField, setCustomNewField] = useState('accountIdentifier');
  const [customLatency, setCustomLatency] = useState(2500);

  const isLight = theme === 'light';

  const handleCustomRun = () => {
    const targetNode = graph.nodes.find(n => n.id === selectedTarget);
    onRunSimulation({
      id: `custom_${Date.now()}`,
      name: `Custom: ${selectedAction} on ${targetNode?.name || selectedTarget}`,
      targetNodeId: selectedTarget,
      action: selectedAction,
      field: customField,
      newField: customNewField,
      latencyMs: customLatency
    });
  };

  return (
    <div className={isLight
      ? "bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 text-slate-800 shadow-xs"
      : "bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-5 text-slate-200 shadow-xl"
    }>
      <div className="flex items-center justify-between pb-1 border-b border-slate-100">
        <div className="flex items-center space-x-2">
          <Zap className="w-5 h-5 text-amber-500" />
          <h2 className={`font-bold text-sm tracking-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>
            What-If Blast Radius Simulator
          </h2>
        </div>
        <button
          onClick={onReset}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
            isLight
              ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Baseline
        </button>
      </div>

      {/* Preset Scenarios */}
      <div className="space-y-2">
        <label className={`text-[11px] font-semibold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
          Preset Verification Scenarios
        </label>
        <div className="grid grid-cols-1 gap-2">
          {PRESET_SCENARIOS.map((scenario) => (
            <button
              key={scenario.id}
              onClick={() => onRunSimulation(scenario)}
              className={`text-left p-3 rounded-lg border transition group flex items-start justify-between ${
                isLight
                  ? 'bg-slate-50/70 hover:bg-indigo-50/60 border-slate-200 hover:border-indigo-300'
                  : 'bg-slate-950/80 hover:bg-slate-800 border-slate-800 hover:border-indigo-500/50'
              }`}
            >
              <div>
                <div className={`font-semibold text-xs transition ${
                  isLight ? 'text-slate-900 group-hover:text-indigo-700' : 'text-white group-hover:text-indigo-300'
                }`}>
                  {scenario.name}
                </div>
                <div className={`text-[11px] mt-1 leading-snug ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                  {scenario.description}
                </div>
              </div>
              <Play className={`w-3.5 h-3.5 ml-2 mt-0.5 shrink-0 transition ${
                isLight ? 'text-slate-400 group-hover:text-indigo-600' : 'text-slate-500 group-hover:text-indigo-400'
              }`} />
            </button>
          ))}
        </div>
      </div>

      {/* Custom Scenario Builder */}
      <div className={`pt-3 border-t space-y-3 ${isLight ? 'border-slate-100' : 'border-slate-800/80'}`}>
        <div className={`flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider ${
          isLight ? 'text-slate-500' : 'text-slate-400'
        }`}>
          <Sliders className="w-3.5 h-3.5 text-indigo-500" />
          Custom Outage / Change Builder
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className={`text-[11px] block mb-1 font-medium ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              Target Node:
            </label>
            <select
              value={selectedTarget}
              onChange={(e) => setSelectedTarget(e.target.value)}
              className={`w-full rounded-lg p-2 text-xs outline-none transition border ${
                isLight
                  ? 'bg-white border-slate-300 text-slate-800 focus:border-indigo-500 shadow-2xs'
                  : 'bg-slate-950 border-slate-800 text-slate-200 focus:border-indigo-500'
              }`}
            >
              {graph.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  [{n.type.replace('-function', '').replace('-point', '')}] {n.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={`text-[11px] block mb-1 font-medium ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              Action Type:
            </label>
            <select
              value={selectedAction}
              onChange={(e) => setSelectedAction(e.target.value as any)}
              className={`w-full rounded-lg p-2 text-xs outline-none transition border ${
                isLight
                  ? 'bg-white border-slate-300 text-slate-800 focus:border-indigo-500 shadow-2xs'
                  : 'bg-slate-950 border-slate-800 text-slate-200 focus:border-indigo-500'
              }`}
            >
              <option value="remove_route">Remove Route (404 Outage)</option>
              <option value="service_fail">Service Exception / Failure</option>
              <option value="db_fail">Database Connection Outage</option>
              <option value="field_rename">Field Rename (Schema Drift)</option>
              <option value="latency_increase">Latency Increase (+ms)</option>
            </select>
          </div>
        </div>

        {selectedAction === 'field_rename' && (
          <div className={`grid grid-cols-2 gap-3 text-xs p-2.5 rounded-lg border ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950 border-slate-800'
          }`}>
            <div>
              <label className={`text-[11px] font-medium ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>Current Field:</label>
              <input
                type="text"
                value={customField}
                onChange={(e) => setCustomField(e.target.value)}
                className={`w-full rounded p-1.5 text-xs border ${
                  isLight ? 'bg-white border-slate-300 text-slate-800' : 'bg-slate-900 border-slate-700 text-white'
                }`}
                placeholder="e.g. userId"
              />
            </div>
            <div>
              <label className={`text-[11px] font-medium ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>Renamed To:</label>
              <input
                type="text"
                value={customNewField}
                onChange={(e) => setCustomNewField(e.target.value)}
                className={`w-full rounded p-1.5 text-xs border ${
                  isLight ? 'bg-white border-slate-300 text-slate-800' : 'bg-slate-900 border-slate-700 text-white'
                }`}
                placeholder="e.g. accountIdentifier"
              />
            </div>
          </div>
        )}

        {selectedAction === 'latency_increase' && (
          <div className={`p-2.5 rounded-lg border text-xs ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950 border-slate-800'
          }`}>
            <label className={`text-[11px] block mb-1 font-medium ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              Added Latency: {customLatency}ms
            </label>
            <input
              type="range"
              min="500"
              max="10000"
              step="500"
              value={customLatency}
              onChange={(e) => setCustomLatency(Number(e.target.value))}
              className="w-full accent-indigo-600"
            />
          </div>
        )}

        <button
          onClick={handleCustomRun}
          className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold transition flex items-center justify-center gap-2 shadow-xs cursor-pointer"
        >
          <Play className="w-3.5 h-3.5 fill-white" />
          Run Custom Blast Radius Simulation
        </button>
      </div>
    </div>
  );
};
