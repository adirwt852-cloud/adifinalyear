import React, { useState, useEffect } from 'react';
import { RefreshCw, Webhook, FolderSync, CheckCircle2, Clock, Send, Bot, Copy, Check } from 'lucide-react';
import { DependencyGraph } from '../../packages/graph-builder/src/types';

interface McpAgentPreset {
  id: string;
  name: string;
  configPathHint: string;
  format: 'json' | 'toml' | 'shell';
  notes: string;
  content: string;
}

interface SyncEvent {
  id: string;
  timestamp: string;
  source: 'local-file-watch' | 'github-webhook' | 'manual-rescan';
  summary: string;
  details: string;
}

interface SyncStatus {
  watching: boolean;
  watchedDirectory: string;
  lastScannedAt: string;
  nodeCount: number;
  edgeCount: number;
  events: SyncEvent[];
}

interface Props {
  onGraphUpdated: (graph: DependencyGraph) => void;
  projectKey?: string;
}

export const AutoSyncView: React.FC<Props> = ({ onGraphUpdated, projectKey }) => {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [repoName, setRepoName] = useState('org/fullstack-app');
  const [branchName, setBranchName] = useState('main');
  const [changedFile, setChangedFile] = useState('src/routes/userRoutes.ts');
  const [loading, setLoading] = useState(false);
  const [mcpPresets, setMcpPresets] = useState<McpAgentPreset[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState('claude-code');
  const [mcpHttpEndpoint, setMcpHttpEndpoint] = useState('');
  const [copiedMcp, setCopiedMcp] = useState(false);

  const fetchSyncStatus = async () => {
    try {
      const res = await fetch('/api/sync/status');
      const data = await res.json();
      if (data.success) {
        setStatus(data);
      }
    } catch (err) {
      console.error('Failed to fetch sync status:', err);
    }
  };

  useEffect(() => {
    fetchSyncStatus();
    fetch('/api/mcp/configs')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.presets)) {
          setMcpPresets(d.presets);
          if (d.mcpHttpEndpoint) setMcpHttpEndpoint(d.mcpHttpEndpoint);
        }
      })
      .catch(console.error);
    const timer = setInterval(fetchSyncStatus, 8000);
    return () => clearInterval(timer);
  }, [projectKey]);

  const handleManualRescan = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/sync/rescan', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (data.graph) onGraphUpdated(data.graph);
        await fetchSyncStatus();
      }
    } catch (err) {
      console.error('Rescan failed:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleTriggerWebhook = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/webhooks/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ref: `refs/heads/${branchName || 'main'}`,
          repository: { full_name: repoName || 'org/fullstack-app' },
          head_commit: { message: `Updated ${changedFile}` },
          commits: [{ modified: [changedFile] }],
        }),
      });
      const data = await res.json();
      if (data.success) {
        if (data.graph) onGraphUpdated(data.graph);
        await fetchSyncStatus();
      }
    } catch (err) {
      console.error('Webhook test failed:', err);
    } finally {
      setLoading(false);
    }
  };

  const getSourceBadge = (source: SyncEvent['source']) => {
    switch (source) {
      case 'github-webhook':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
            GitHub Webhook
          </span>
        );
      case 'local-file-watch':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            Auto File Watcher
          </span>
        );
      default:
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
            Manual Sync
          </span>
        );
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full pb-10">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2 text-indigo-600 font-bold text-xs uppercase tracking-wider">
            <FolderSync className="w-4 h-4" />
            <span>Automatic Synchronization</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Automatically watches your local files for edits and listens for GitHub push webhooks to keep your dependency graph up to date.
          </p>
        </div>

        <button
          onClick={handleManualRescan}
          disabled={loading}
          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Re-scan Active Project Now</span>
        </button>
      </div>

      {/* 2 Cards: Local Watcher + GitHub Webhook */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Local File Watch Card */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">1. Live Project &amp; File Watch</h3>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" />
              {status?.watching ? 'Watching Active' : 'Connected'}
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Currently synced with <code className="bg-slate-100 px-1.5 py-0.5 rounded break-all">{status?.watchedDirectory || 'active project'}</code>. Local file edits and GitHub push webhooks automatically refresh the dependency graph.
          </p>
          {status && (
            <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200/80">
                <div className="text-[11px] text-slate-500">Tracked Elements</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">{status.nodeCount} Nodes</div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200/80">
                <div className="text-[11px] text-slate-500">Tracked Connections</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">{status.edgeCount} Links</div>
              </div>
            </div>
          )}
        </div>

        {/* GitHub Webhook Card */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900">2. GitHub Webhook Integration</h3>
            </div>
            <span className="text-[11px] font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
              POST /api/webhooks/github
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Connect your GitHub repository webhook to this endpoint so every push automatically triggers a fresh architecture scan. You can test sending a webhook update right here:
          </p>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <input
              type="text"
              value={repoName}
              onChange={(e) => setRepoName(e.target.value)}
              placeholder="owner/repo"
              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-indigo-500"
            />
            <input
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="main"
              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-indigo-500"
            />
            <input
              type="text"
              value={changedFile}
              onChange={(e) => setChangedFile(e.target.value)}
              placeholder="changed file path"
              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-indigo-500"
            />
          </div>

          <button
            onClick={handleTriggerWebhook}
            disabled={loading}
            className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Test GitHub Push Webhook</span>
          </button>
        </div>
      </div>

      {/* Universal MCP Server for ALL AI Agents */}
      {mcpPresets.length > 0 && (() => {
        const activePreset = mcpPresets.find((p) => p.id === selectedAgentId) || mcpPresets[0];
        return (
          <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Bot className="w-4 h-4 text-indigo-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    3. Connect Any AI Agent (Universal MCP Server)
                  </h3>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Works with all MCP-compatible AI agents via stdio or live Streamable HTTP (<code className="bg-slate-100 px-1.5 py-0.5 rounded">{mcpHttpEndpoint || '/mcp'}</code>).
                </p>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={activePreset.id}
                  onChange={(e) => {
                    setSelectedAgentId(e.target.value);
                    setCopiedMcp(false);
                  }}
                  className="bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500 cursor-pointer"
                >
                  {mcpPresets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>

                <button
                  onClick={() => {
                    navigator.clipboard.writeText(activePreset.content);
                    setCopiedMcp(true);
                    setTimeout(() => setCopiedMcp(false), 1800);
                  }}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedMcp ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedMcp ? 'Copied!' : 'Copy Config'}</span>
                </button>
              </div>
            </div>

            <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-700">Config file:</span>
              <code className="bg-slate-100 px-2 py-0.5 rounded border border-slate-200">{activePreset.configPathHint}</code>
              <span className="text-slate-400">&bull;</span>
              <span>{activePreset.notes}</span>
            </div>

            <pre className="bg-slate-900 text-slate-100 rounded-lg p-3.5 text-[11px] font-mono overflow-x-auto leading-relaxed">
              {activePreset.content}
            </pre>
          </div>
        );
      })()}

      {/* Sync Activity Log */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            <span>Recent Sync Activity</span>
          </h3>
          <span className="text-xs text-slate-500">
            {status?.events?.length || 0} recent updates
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {(status?.events || []).map((ev) => (
            <div key={ev.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {getSourceBadge(ev.source)}
                  <span className="font-semibold text-xs text-slate-900">{ev.summary}</span>
                </div>
                <p className="text-xs text-slate-500">{ev.details}</p>
              </div>
              <span className="text-[11px] font-mono text-slate-400 shrink-0">
                {new Date(ev.timestamp).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
