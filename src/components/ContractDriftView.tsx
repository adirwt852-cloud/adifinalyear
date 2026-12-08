import React, { useState, useEffect } from 'react';
import { FileWarning, CheckCircle2, AlertTriangle, RefreshCw, ArrowLeftRight } from 'lucide-react';

interface ContractDriftItem {
  id: string;
  componentName: string;
  componentFile: string;
  componentLine: number;
  endpoint: string;
  httpMethod: string;
  status: 'synced' | 'drift' | 'missing-route';
  expectedFields: string[];
  backendFields: string[];
  missingFields: string[];
  explanation: string;
}

interface ContractDriftReport {
  timestamp: string;
  modeLabel: string;
  totalContracts: number;
  syncedCount: number;
  driftCount: number;
  missingRouteCount: number;
  items: ContractDriftItem[];
  summaryText: string;
}

interface Props {
  projectKey?: string;
}

export const ContractDriftView: React.FC<Props> = ({ projectKey }) => {
  const [mode, setMode] = useState<'local' | 'drift-example'>('local');
  const [report, setReport] = useState<ContractDriftReport | null>(null);
  const [loading, setLoading] = useState(false);

  const loadDrift = async (selectedMode: 'local' | 'drift-example') => {
    try {
      setLoading(true);
      const res = await fetch(`/api/contracts/drift?mode=${selectedMode}`);
      const data = await res.json();
      if (data.success) {
        setReport(data.report);
      }
    } catch (err) {
      console.error('Failed to check API contract drift:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDrift(mode);
  }, [mode, projectKey]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full pb-10">
      {/* Header & Mode Switch */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2 text-indigo-600 font-bold text-xs uppercase tracking-wider">
            <ArrowLeftRight className="w-4 h-4" />
            <span>API Contract Drift Detection</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Compares what fields your React screens expect to receive from the API against what your backend routes actually send back.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            onClick={() => setMode('local')}
            className={`px-3 py-1.5 rounded-lg font-medium border transition cursor-pointer ${
              mode === 'local'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Check Current Local Code
          </button>
          <button
            onClick={() => setMode('drift-example')}
            className={`px-3 py-1.5 rounded-lg font-medium border transition cursor-pointer ${
              mode === 'drift-example'
                ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Test Field Rename Mismatch
          </button>
          <button
            onClick={() => loadDrift(mode)}
            disabled={loading}
            className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg border border-slate-200 transition cursor-pointer"
            title="Refresh Check"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {report && (
        <>
          {/* Summary Banner */}
          <div
            className={`rounded-xl p-4 border text-xs flex flex-wrap items-center justify-between gap-3 ${
              report.driftCount > 0 || report.missingRouteCount > 0
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {report.driftCount > 0 || report.missingRouteCount > 0 ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              )}
              <div>
                <span className="font-bold">Simple Summary: </span>
                <span>{report.summaryText}</span>
              </div>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-emerald-700 font-semibold">
                {report.syncedCount} Synced
              </span>
              <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-rose-700 font-semibold">
                {report.driftCount + report.missingRouteCount} Mismatches
              </span>
            </div>
          </div>

          {/* Contract Comparison Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {report.items.map((item) => (
              <div
                key={item.id}
                className={`bg-white rounded-xl p-5 border shadow-xs space-y-3 ${
                  item.status === 'synced' ? 'border-slate-200/90' : 'border-rose-300 bg-rose-50/20'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{item.componentName}</span>
                      <span className="text-slate-400">&rarr;</span>
                      <span className="font-mono text-xs font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                        {item.httpMethod} {item.endpoint}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-1">
                      {item.componentFile}:{item.componentLine}
                    </div>
                  </div>

                  {item.status === 'synced' ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      Matching Cleanly
                    </span>
                  ) : item.status === 'drift' ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                      Mismatch Found
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                      Missing API
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">{item.explanation}</p>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-[11px]">
                  <div>
                    <div className="font-semibold text-slate-500 mb-1">Frontend Expects:</div>
                    <div className="flex flex-wrap gap-1">
                      {item.expectedFields.length > 0 ? (
                        item.expectedFields.map((f) => {
                          const isMissing = item.missingFields.includes(f);
                          return (
                            <span
                              key={f}
                              className={`px-1.5 py-0.5 rounded font-mono border ${
                                isMissing
                                  ? 'bg-rose-100 text-rose-800 border-rose-300 font-bold'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {f}
                            </span>
                          );
                        })
                      ) : (
                        <span className="text-slate-400 italic">No specific fields checked</span>
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="font-semibold text-slate-500 mb-1">Backend Sends:</div>
                    <div className="flex flex-wrap gap-1">
                      {item.backendFields.length > 0 ? (
                        item.backendFields.map((f) => (
                          <span
                            key={f}
                            className="px-1.5 py-0.5 rounded font-mono bg-emerald-50 text-emerald-700 border border-emerald-200"
                          >
                            {f}
                          </span>
                        ))
                      ) : (
                        <span className="text-slate-400 italic">Dynamic / Unknown shape</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
