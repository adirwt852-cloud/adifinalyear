import React, { useState } from 'react';
import { X, GitBranch, FolderOpen, KeyRound, Play, RefreshCw, AlertCircle, CheckCircle2 } from 'lucide-react';
import { DependencyGraph, UnresolvedCallSite } from '../../packages/graph-builder/src/types';

export interface ActiveProjectInfo {
  mode: 'local' | 'github';
  name: string;
  rootDir: string;
  frontendDir: string;
  backendDir: string;
  watchDir: string | null;
  repoUrl?: string;
  branch?: string;
  fileCount?: number;
  lastSyncedAt: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  activeProject: ActiveProjectInfo | null;
  onConnected: (payload: {
    project: ActiveProjectInfo;
    graph: DependencyGraph;
    unresolved: UnresolvedCallSite[];
  }) => void;
}

export const ProjectConnectorModal: React.FC<Props> = ({
  isOpen,
  onClose,
  activeProject,
  onConnected,
}) => {
  const [tab, setTab] = useState<'github' | 'local'>(activeProject?.mode || 'github');
  const [repoUrl, setRepoUrl] = useState(activeProject?.repoUrl || '');
  const [branch, setBranch] = useState(activeProject?.branch || '');
  const [token, setToken] = useState('');
  const [localPath, setLocalPath] = useState(
    activeProject?.mode === 'local' ? activeProject.rootDir : '.',
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const connectProject = async (body: Record<string, any>) => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/project/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not connect project. Please check your input.');
        return;
      }
      onConnected({
        project: data.project,
        graph: data.graph,
        unresolved: data.unresolved || [],
      });
      setToken('');
      onClose();
    } catch (err: any) {
      setError(err.message || 'Network error while connecting project.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Connect Live Project or GitHub Repo</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Switch from sample data to any live GitHub repository or local codebase folder.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200/80 text-xs">
            <button
              onClick={() => {
                setTab('github');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'github'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>GitHub Repo (Live)</span>
            </button>
            <button
              onClick={() => {
                setTab('local');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'local'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Local Project Folder</span>
            </button>
          </div>
        </div>

        {/* Form Body */}
        <div className="p-5 space-y-4 text-xs">
          {tab === 'github' ? (
            <div className="space-y-3">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  GitHub Repository URL or owner/repo:
                </label>
                <input
                  type="text"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="e.g. owner/repo or https://github.com/owner/repo"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Branch (optional):
                  </label>
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="Auto-detect (main/master)"
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 flex items-center gap-1 mb-1">
                    <KeyRound className="w-3 h-3 text-slate-400" />
                    <span>GitHub Token (private only):</span>
                  </label>
                  <input
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="Optional ghp_... (not saved)"
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <button
                onClick={() =>
                  connectProject({
                    mode: 'github',
                    repoUrl,
                    branch: branch.trim() || undefined,
                    token: token.trim() || undefined,
                  })
                }
                disabled={loading || !repoUrl.trim()}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Cloning &amp; Building Live Graph...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>Connect GitHub Repo &amp; Scan Live</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Quick Connect One-Click Presets:
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setLocalPath('.');
                      connectProject({ mode: 'local', localPath: '.' });
                    }}
                    className="p-2.5 rounded-lg border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100/70 text-left transition cursor-pointer"
                  >
                    <div className="font-bold text-indigo-800">This Current Workspace (.)</div>
                    <div className="text-[11px] text-indigo-600 mt-0.5">Scan your live project code</div>
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setLocalPath('./fixtures/standard');
                      connectProject({ mode: 'local', localPath: './fixtures/standard' });
                    }}
                    className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left transition cursor-pointer"
                  >
                    <div className="font-bold text-slate-800">Sample Full-Stack App</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Reset to built-in fixtures/standard</div>
                  </button>
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Or Enter Any Local Folder Path:
                </label>
                <input
                  type="text"
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  placeholder="/path/to/your/project or ."
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono text-slate-800 outline-none focus:border-indigo-500"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Automatically detects frontend/backend subfolders and watches files live for changes.
                </p>
              </div>

              <button
                onClick={() => connectProject({ mode: 'local', localPath })}
                disabled={loading || !localPath.trim()}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Scanning Folder &amp; Building Graph...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>Connect Local Folder &amp; Watch Live</span>
                  </>
                )}
              </button>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {activeProject && !error && (
            <div className="p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="truncate">
                Currently connected: <strong>{activeProject.name}</strong>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
