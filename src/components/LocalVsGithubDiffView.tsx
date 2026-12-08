import React, { useState, useEffect } from 'react';
import { GitCompare, PlusCircle, MinusCircle, Edit3, CheckCircle2, RefreshCw, GitBranch, AlertCircle } from 'lucide-react';

interface DiffElementItem {
  id: string;
  name: string;
  type: string;
  status: 'added' | 'deleted' | 'modified' | 'synced';
  file: string;
  explanation: string;
}

interface DiffResult {
  sourceLabel: string;
  timestamp: string;
  counts: {
    added: number;
    deleted: number;
    modified: number;
    synced: number;
  };
  elements: DiffElementItem[];
  summaryText: string;
}

interface Props {
  projectKey?: string;
}

export const LocalVsGithubDiffView: React.FC<Props> = ({ projectKey }) => {
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [presetComparison, setPresetComparison] = useState('variant-1-removed-route');
  const [filterStatus, setFilterStatus] = useState<'all' | 'added' | 'deleted' | 'modified' | 'synced'>('all');
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCompare = async (overridePreset?: string) => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/diff/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoUrl: repoUrl.trim() || undefined,
          branch: branch.trim() || 'main',
          presetComparison: overridePreset ?? presetComparison,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setDiff(data.diff);
      } else {
        setError(data.error || 'Could not compare local code with GitHub.');
      }
    } catch (err: any) {
      setError(err.message || 'Network error while comparing.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runCompare('variant-1-removed-route');
  }, [projectKey]);

  const filteredElements = diff
    ? filterStatus === 'all'
      ? diff.elements
      : diff.elements.filter((e) => e.status === filterStatus)
    : [];

  const getBadge = (status: DiffElementItem['status']) => {
    switch (status) {
      case 'added':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            Added Locally
          </span>
        );
      case 'deleted':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
            Deleted Locally
          </span>
        );
      case 'modified':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
            Modified
          </span>
        );
      case 'synced':
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
            Synced
          </span>
        );
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full pb-10">
      {/* Header & Controls Card */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-4">
        <div>
          <div className="flex items-center space-x-2 text-indigo-600 font-bold text-xs uppercase tracking-wider">
            <GitCompare className="w-4 h-4" />
            <span>Local vs GitHub Diff</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Compares your local codebase against a GitHub repository or branch and clearly shows what was Added, Deleted, Modified, or stays Synced.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
          <div className="md:col-span-5">
            <label className="text-xs font-semibold text-slate-700 block mb-1.5">
              Public GitHub Repo (optional, or pick a GitHub snapshot):
            </label>
            <div className="relative">
              <GitBranch className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="owner/repo (leave blank to compare local snapshots)"
                className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-800 outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="text-xs font-semibold text-slate-700 block mb-1.5">Branch:</label>
            <input
              type="text"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 outline-none focus:border-indigo-500"
            />
          </div>

          <div className="md:col-span-3">
            <label className="text-xs font-semibold text-slate-700 block mb-1.5">Or Test Against Branch Snapshot:</label>
            <select
              value={presetComparison}
              onChange={(e) => {
                setPresetComparison(e.target.value);
                setRepoUrl('');
                runCompare(e.target.value);
              }}
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 outline-none focus:border-indigo-500 cursor-pointer"
            >
              <option value="variant-1-removed-route">Branch: Route Removed on GitHub</option>
              <option value="variant-2-deleted-service">Branch: Service Deleted</option>
              <option value="variant-4-field-rename">Branch: Field Renamed</option>
              <option value="synced-baseline">Branch: Synced Clean Copy</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              onClick={() => runCompare()}
              disabled={loading}
              className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-70"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Comparing...' : 'Compare Now'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Plain English Summary + 4 Status Cards */}
      {diff && (
        <>
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-bold text-slate-900">Simple Summary: </span>
              <span>{diff.summaryText}</span>
            </div>
            <span className="text-[11px] font-mono text-indigo-700 bg-white px-2.5 py-1 rounded border border-indigo-200">
              Comparing against: {diff.sourceLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <button
              onClick={() => setFilterStatus(filterStatus === 'added' ? 'all' : 'added')}
              className={`text-left p-4 rounded-xl border transition cursor-pointer ${
                filterStatus === 'added' ? 'bg-emerald-50 border-emerald-400 shadow-xs' : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">Added</span>
                <PlusCircle className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-bold text-emerald-700 mt-1">{diff.counts.added}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">New in your local code</div>
            </button>

            <button
              onClick={() => setFilterStatus(filterStatus === 'deleted' ? 'all' : 'deleted')}
              className={`text-left p-4 rounded-xl border transition cursor-pointer ${
                filterStatus === 'deleted' ? 'bg-rose-50 border-rose-400 shadow-xs' : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">Deleted</span>
                <MinusCircle className="w-4 h-4 text-rose-600" />
              </div>
              <div className="text-2xl font-bold text-rose-700 mt-1">{diff.counts.deleted}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Removed from local code</div>
            </button>

            <button
              onClick={() => setFilterStatus(filterStatus === 'modified' ? 'all' : 'modified')}
              className={`text-left p-4 rounded-xl border transition cursor-pointer ${
                filterStatus === 'modified' ? 'bg-amber-50 border-amber-400 shadow-xs' : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">Modified</span>
                <Edit3 className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-2xl font-bold text-amber-700 mt-1">{diff.counts.modified}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Changed between local &amp; GitHub</div>
            </button>

            <button
              onClick={() => setFilterStatus(filterStatus === 'synced' ? 'all' : 'synced')}
              className={`text-left p-4 rounded-xl border transition cursor-pointer ${
                filterStatus === 'synced' ? 'bg-slate-100 border-slate-400 shadow-xs' : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">Synced</span>
                <CheckCircle2 className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="text-2xl font-bold text-slate-800 mt-1">{diff.counts.synced}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Identical on both sides</div>
            </button>
          </div>

          {/* Elements Diff Table */}
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                Code Comparison Results ({filteredElements.length} items)
              </h3>
              {filterStatus !== 'all' && (
                <button
                  onClick={() => setFilterStatus('all')}
                  className="text-xs text-indigo-600 font-semibold hover:underline cursor-pointer"
                >
                  Show All
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Element Name</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">File</th>
                    <th className="py-3 px-4">Simple Explanation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {filteredElements.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-4 font-semibold text-slate-900">{item.name}</td>
                      <td className="py-3 px-4 font-mono text-slate-500 text-[11px]">
                        {item.type.replace('-function', '').replace('-point', '')}
                      </td>
                      <td className="py-3 px-4">{getBadge(item.status)}</td>
                      <td className="py-3 px-4 font-mono text-slate-500 text-[11px]">{item.file}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">{item.explanation}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
