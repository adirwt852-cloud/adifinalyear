import React from 'react';
import { GraphNode, SimulationNodeResult } from '../../packages/graph-builder/src/types';
import { X, FileCode, CheckCircle2, AlertTriangle, ShieldCheck, ArrowRight, Zap, ExternalLink, Activity } from 'lucide-react';

interface Props {
  node: GraphNode;
  simulationResult: SimulationNodeResult | undefined;
  onClose: () => void;
  onSimulateNode: (nodeId: string) => void;
  theme?: 'light' | 'dark';
}

export const NodeInspectorModal: React.FC<Props> = ({ node, simulationResult, onClose, onSimulateNode, theme = 'light' }) => {
  const status = simulationResult?.status || 'Safe';
  const isLight = theme === 'light';

  const getStatusBadge = () => {
    switch (status) {
      case 'Failed':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1.5 shadow-2xs">
            <X className="w-3.5 h-3.5" /> Failed
          </span>
        );
      case 'Degraded':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1.5 shadow-2xs">
            <AlertTriangle className="w-3.5 h-3.5" /> Degraded (Resilient)
          </span>
        );
      case 'Affected':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-orange-50 text-orange-700 border border-orange-200 flex items-center gap-1.5 shadow-2xs">
            <Zap className="w-3.5 h-3.5" /> Affected
          </span>
        );
      case 'Safe':
      default:
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1.5 shadow-2xs">
            <CheckCircle2 className="w-3.5 h-3.5" /> Safe
          </span>
        );
    }
  };

  return (
    <div className={isLight
      ? "bg-white border border-slate-200/90 rounded-xl p-5 shadow-lg space-y-4 text-slate-800"
      : "bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-2xl space-y-4 text-slate-200"
    }>
      {/* Header */}
      <div className={`flex items-start justify-between pb-3 border-b ${isLight ? 'border-slate-100' : 'border-slate-800'}`}>
        <div>
          <div className="flex items-center space-x-2">
            <span className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border ${
              isLight ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-indigo-600/30 text-indigo-300 border-indigo-500/30'
            }`}>
              {node.type}
            </span>
            {node.httpMethod && (
              <span className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded border ${
                isLight ? 'bg-cyan-50 text-cyan-700 border-cyan-200' : 'bg-cyan-600/30 text-cyan-300 border-cyan-500/30'
              }`}>
                {node.httpMethod}
              </span>
            )}
          </div>
          <h2 className={`text-base font-bold mt-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>{node.name}</h2>
          <div className={`flex items-center text-xs mt-0.5 gap-1.5 font-mono ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
            <FileCode className="w-3.5 h-3.5 text-slate-400" />
            <span className="truncate max-w-sm">{node.file}:{node.line}</span>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          {getStatusBadge()}
          <button
            onClick={onClose}
            className={`p-1 rounded transition ${
              isLight ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100' : 'text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Root Cause / Blast Radius Reason */}
      <div className="space-y-1.5">
        <h3 className={`text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5 ${
          isLight ? 'text-slate-500' : 'text-slate-400'
        }`}>
          <Activity className="w-3.5 h-3.5 text-indigo-500" />
          Status Analysis &amp; Explanation
        </h3>
        <div className={`p-3 rounded-lg border text-xs leading-relaxed ${
          isLight ? 'bg-slate-50 border-slate-200/80 text-slate-700' : 'bg-slate-950 border-slate-800'
        }`}>
          {simulationResult?.reason || 'Node is operating normally with no upstream failures or schema changes detected.'}
        </div>
      </div>

      {/* Field Level Blame */}
      {simulationResult?.fieldBlame && (
        <div className={`p-3.5 rounded-lg border space-y-1 ${
          isLight ? 'bg-rose-50/80 border-rose-200' : 'bg-rose-950/40 border-rose-800/50'
        }`}>
          <div className={`flex items-center gap-1.5 text-xs font-bold ${isLight ? 'text-rose-800' : 'text-rose-300'}`}>
            <Zap className="w-3.5 h-3.5" />
            Field-Level Blame Detected: `{simulationResult.fieldBlame.field}`
          </div>
          <p className={`text-xs font-mono ${isLight ? 'text-rose-700' : 'text-rose-200'}`}>{simulationResult.fieldBlame.explanation}</p>
          <div className={`text-[11px] font-medium ${isLight ? 'text-rose-600' : 'text-rose-400'}`}>
            Confidence: <b>{simulationResult.fieldBlame.confidence.toUpperCase()}</b>
          </div>
        </div>
      )}

      {/* Propagation Path Chain */}
      {simulationResult?.propagationPath && simulationResult.propagationPath.length > 0 && (
        <div className="space-y-1.5">
          <h3 className={`text-[11px] font-semibold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
            Propagation Path Chain ({simulationResult.propagationPath.length} hops)
          </h3>
          <div className={`p-2.5 rounded-lg border space-y-1 font-mono text-xs ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950 border-slate-800'
          }`}>
            {simulationResult.propagationPath.map((hop, idx) => (
              <div key={hop} className="flex items-center space-x-2">
                <span className="text-slate-400 text-[10px] w-4">{idx + 1}.</span>
                <span className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                  isLight ? 'bg-white border-slate-200 text-indigo-700 shadow-2xs' : 'bg-slate-900 border-slate-800 text-indigo-300'
                }`}>
                  {hop}
                </span>
                {idx < simulationResult.propagationPath.length - 1 && (
                  <ArrowRight className="w-3 h-3 text-slate-400" />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Code Snippet */}
      {node.codeSnippet && (
        <div className="space-y-1.5">
          <h3 className={`text-[11px] font-semibold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
            Source Code Preview
          </h3>
          <pre className="p-3 bg-slate-900 rounded-lg border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-48 leading-relaxed">
            {node.codeSnippet}
          </pre>
        </div>
      )}

      {/* Actions */}
      <div className={`pt-2 flex items-center justify-between border-t text-xs ${isLight ? 'border-slate-100' : 'border-slate-800'}`}>
        <button
          onClick={() => onSimulateNode(node.id)}
          className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition shadow-xs flex items-center gap-1.5 cursor-pointer"
        >
          <Zap className="w-3.5 h-3.5" />
          Simulate Outage on This Node
        </button>

        <span className={`font-mono text-[11px] ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>
          ID: {node.id}
        </span>
      </div>
    </div>
  );
};
