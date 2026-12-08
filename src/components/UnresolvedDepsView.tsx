import React, { useState } from 'react';
import { DependencyGraph, UnresolvedCallSite } from '../../packages/graph-builder/src/types';
import { HelpCircle, CheckCircle2, AlertTriangle, Code2, Play, Sparkles } from 'lucide-react';

interface Props {
  graph: DependencyGraph;
  unresolved: UnresolvedCallSite[];
}

const SAMPLE_DYNAMIC_SNIPPET = `import React from 'react';

export function BillingBanner({ endpointUrl }: { endpointUrl: string }) {
  const loadBilling = async () => {
    // Dynamic variable URL cannot be resolved safely without guessing
    const res = await fetch(endpointUrl);
    return res.json();
  };
  return <button onClick={loadBilling}>Load Billing</button>;
}`;

export const UnresolvedDepsView: React.FC<Props> = ({ graph, unresolved }) => {
  const [snippet, setSnippet] = useState(SAMPLE_DYNAMIC_SNIPPET);
  const [testResult, setTestResult] = useState<{
    matchedCount: number;
    unresolved: UnresolvedCallSite[];
  } | null>(null);
  const [testing, setTesting] = useState(false);

  const unconfirmedEdges = graph.edges.filter((e) => e.runtimeStatus === 'unconfirmed' || e.confidence === 'low');

  const handleTestDynamicCode = async () => {
    try {
      setTesting(true);
      const res = await fetch('/api/unresolved/inspect-snippet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codeSnippet: snippet, fileName: 'BillingBanner.tsx' }),
      });
      const data = await res.json();
      if (data.success) {
        setTestResult({
          matchedCount: data.matchedCount,
          unresolved: data.unresolved || [],
        });
      }
    } catch (err) {
      console.error('Failed to test dynamic snippet:', err);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full pb-10">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-2">
        <div className="flex items-center space-x-2 text-indigo-600 font-bold text-xs uppercase tracking-wider">
          <HelpCircle className="w-4 h-4" />
          <span>Unresolved Dependency Detection</span>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
          When code uses dynamic variables or unknown URLs (like <code className="bg-slate-100 px-1 rounded">fetch(dynamicUrl)</code>), GraphFlow does not make wrong guesses. Instead, it records these uncertain connections here so you can review them safely.
        </p>
      </div>

      {/* Current Codebase Scan Status */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Cleanly Resolved API Calls</div>
          <div className="text-2xl font-bold text-emerald-600 mt-1">{graph.summary.matchRatePercentage}%</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Matched with backend routes reliably</div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Uncertain / Dynamic API Calls</div>
          <div className={`text-2xl font-bold mt-1 ${unresolved.length > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
            {unresolved.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Recorded instead of making bad assumptions</div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Low-Confidence / Unconfirmed Edges</div>
          <div className="text-2xl font-bold text-indigo-600 mt-1">{unconfirmedEdges.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Static links awaiting runtime verification</div>
        </div>
      </div>

      {/* Recorded Unresolved Sites List */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Uncertain Dependencies in Current Workspace ({unresolved.length})
          </h3>
        </div>

        {unresolved.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <p className="text-sm font-semibold text-slate-800">Zero Uncertain Dependencies Found</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Every API call in your current workspace matched a clear backend route with no guessing required. Try the live dynamic snippet tester below to see how uncertain calls are caught!
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {unresolved.map((u, idx) => (
              <div key={idx} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                    <span className="font-bold text-xs text-slate-900">{u.callerComponent}</span>
                    <span className="text-[11px] font-mono text-slate-500">
                      {u.file.split('/').pop()}:{u.line}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">{u.reason}</p>
                  <code className="text-[11px] font-mono bg-slate-100 text-slate-800 px-2 py-0.5 rounded inline-block mt-1.5">
                    {u.expression}
                  </code>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 self-start">
                  Uncertain (Not Guessed)
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Dynamic Code Scanner Tester */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-800">
              <Code2 className="w-4 h-4 text-indigo-600" />
              <span>Try It: Scan Dynamic / Uncertain Code Snippet</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Edit or run this React snippet with a dynamic URL variable to verify that GraphFlow records it as unresolved instead of guessing.
            </p>
          </div>
          <button
            onClick={handleTestDynamicCode}
            disabled={testing}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-white" />
            <span>{testing ? 'Scanning AST...' : 'Scan Snippet Now'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <textarea
            value={snippet}
            onChange={(e) => setSnippet(e.target.value)}
            rows={9}
            className="w-full bg-slate-900 text-slate-100 font-mono text-xs p-3.5 rounded-lg border border-slate-800 outline-none focus:border-indigo-500"
          />

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span>AST Detection Result</span>
            </div>

            {!testResult ? (
              <p className="text-xs text-slate-500">
                Click &ldquo;Scan Snippet Now&rdquo; to see how our parser handles dynamic API calls without making false assumptions.
              </p>
            ) : testResult.unresolved.length === 0 ? (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                All {testResult.matchedCount} API call(s) in this snippet resolved clearly against your backend routes!
              </div>
            ) : (
              <div className="space-y-2.5">
                {testResult.unresolved.map((item, idx) => (
                  <div key={idx} className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-1 text-xs">
                    <div className="font-bold text-amber-900">
                      Uncertain Call Recorded in {item.callerComponent} (Line {item.line})
                    </div>
                    <div className="font-mono text-[11px] text-amber-800 bg-white/80 px-2 py-1 rounded border border-amber-200">
                      {item.expression}
                    </div>
                    <p className="text-amber-800 text-[11px] leading-relaxed">
                      Why it wasn&apos;t guessed: {item.reason}. Using a clear route path like <code className="bg-white px-1 rounded">/api/users/:id</code> lets GraphFlow link it automatically.
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
