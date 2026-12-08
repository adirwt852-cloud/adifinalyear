import React, { useState, useEffect } from 'react';
import {
  DependencyGraph,
  SimulationResult,
  SimulationScenario,
  UnresolvedCallSite
} from '../packages/graph-builder/src/types';
import { ArchifyView } from './components/ArchifyView';
import { BlastRadiusView } from './components/BlastRadiusView';
import { LocalVsGithubDiffView } from './components/LocalVsGithubDiffView';
import { ContractDriftView } from './components/ContractDriftView';
import { UnresolvedDepsView } from './components/UnresolvedDepsView';
import { AutoSyncView } from './components/AutoSyncView';
import { VisualizationExportView } from './components/VisualizationExportView';
import { ProjectConnectorModal, ActiveProjectInfo } from './components/ProjectConnectorModal';
import {
  Layers,
  AlertTriangle,
  GitCompare,
  ArrowLeftRight,
  HelpCircle,
  FolderSync,
  Share2,
  GitBranch,
  FolderOpen
} from 'lucide-react';

type ActiveTab =
  | 'architecture'
  | 'blast-radius'
  | 'diff'
  | 'drift'
  | 'unresolved'
  | 'sync'
  | 'export';

export default function App() {
  const [graph, setGraph] = useState<DependencyGraph | null>(null);
  const [unresolved, setUnresolved] = useState<UnresolvedCallSite[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>('blast-radius');
  const [activeSimulation, setActiveSimulation] = useState<SimulationResult | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [archifyMode, setArchifyMode] = useState<'code-analysis' | 'graphflow-bridge'>('code-analysis');
  const [archifyBridgeUrl, setArchifyBridgeUrl] = useState<string | null>('/api/archify/graphflow-live');
  const [blastRadiusBridgeUrl, setBlastRadiusBridgeUrl] = useState<string | null>('/api/archify/blast-radius-live');
  const [syncingArchify, setSyncingArchify] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [activeProject, setActiveProject] = useState<ActiveProjectInfo | null>(null);
  const [isConnectorOpen, setIsConnectorOpen] = useState<boolean>(false);
  const [projectVersion, setProjectVersion] = useState<number>(0);

  const renderIndependentDiagrams = async () => {
    const [archRes, blastRes] = await Promise.all([
      fetch('/api/archify/from-graphflow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: null }),
      }).then((r) => r.json()),
      fetch('/api/blast-radius/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: null }),
      }).then((r) => r.json()),
    ]);

    if (archRes?.success && archRes?.url) setArchifyBridgeUrl(archRes.url);
    if (blastRes?.success && blastRes?.url) setBlastRadiusBridgeUrl(blastRes.url);
  };

  const fetchData = async () => {
    try {
      setLoading(true);
      const scanRes = await fetch('/api/scan');
      const scanData = await scanRes.json();
      if (scanData.success) {
        setGraph(scanData.graph);
        setUnresolved(scanData.unresolved || []);
        if (scanData.project) setActiveProject(scanData.project);
      }
    } catch (err) {
      console.error('Failed to load initial data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    renderIndependentDiagrams().catch(console.error);
  }, []);

  const handleProjectConnected = async (payload: {
    project: ActiveProjectInfo;
    graph: DependencyGraph;
    unresolved: UnresolvedCallSite[];
  }) => {
    setActiveProject(payload.project);
    setGraph(payload.graph);
    setUnresolved(payload.unresolved);
    setActiveSimulation(null);
    setSelectedNodeId(null);
    setArchifyMode('graphflow-bridge');
    setProjectVersion((v) => v + 1);

    try {
      setSyncingArchify(true);
      await renderIndependentDiagrams();
    } catch (err) {
      console.error('Failed to re-render diagrams for newly connected project:', err);
    } finally {
      setSyncingArchify(false);
    }
  };

  const handleRunSimulation = async (scenario: SimulationScenario) => {
    try {
      setSyncingArchify(true);
      const res = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scenario),
      });
      const data = await res.json();
      if (data.success && data.result) {
        setActiveSimulation(data.result);
      }

      // Update ONLY the Blast Radius graph (Architecture & Code Analysis stays unaffected)
      const blastRes = await fetch('/api/blast-radius/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario }),
      });
      const blastData = await blastRes.json();
      if (blastData.success && blastData.url) {
        setBlastRadiusBridgeUrl(blastData.url);
      }
    } catch (err) {
      console.error('Failed to run blast radius simulation:', err);
    } finally {
      setSyncingArchify(false);
    }
  };

  const handleResetSimulation = async () => {
    setActiveSimulation(null);
    setSelectedNodeId(null);
    try {
      setSyncingArchify(true);
      const blastRes = await fetch('/api/blast-radius/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: null }),
      });
      const blastData = await blastRes.json();
      if (blastData.success && blastData.url) {
        setBlastRadiusBridgeUrl(blastData.url);
      }
    } catch (err) {
      console.error('Failed to reset blast radius simulation:', err);
    } finally {
      setSyncingArchify(false);
    }
  };

  const handleRefreshArchifyBridge = async (): Promise<string | null> => {
    try {
      const res = await fetch('/api/archify/from-graphflow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: null }),
      });
      const data = await res.json();
      if (data.success && data.url) {
        setArchifyBridgeUrl(data.url);
        return data.url;
      }
    } catch (err) {
      console.error('Failed to render Archify diagram from GraphFlow:', err);
    }
    return null;
  };

  if (loading || !graph) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center text-slate-600 space-y-4">
        <div className="w-12 h-12 rounded-xl bg-indigo-600 flex items-center justify-center font-bold text-white shadow-lg animate-pulse text-lg">
          GF
        </div>
        <p className="text-sm font-medium text-slate-500">Scanning Codebase &amp; Building Dependency Graph...</p>
      </div>
    );
  }

  const tabs: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'architecture',
      label: 'Architecture & Code Analysis',
      icon: <Layers className="w-3.5 h-3.5 text-indigo-600" />,
    },
    {
      id: 'blast-radius',
      label: 'Blast Radius Analysis',
      icon: <AlertTriangle className={`w-3.5 h-3.5 ${activeSimulation ? 'text-rose-600 animate-pulse' : 'text-amber-500'}`} />,
    },
    {
      id: 'diff',
      label: 'Local vs GitHub Diff',
      icon: <GitCompare className="w-3.5 h-3.5 text-emerald-600" />,
    },
    {
      id: 'drift',
      label: 'API Contract Drift',
      icon: <ArrowLeftRight className="w-3.5 h-3.5 text-cyan-600" />,
    },
    {
      id: 'unresolved',
      label: 'Unresolved Dependencies',
      icon: <HelpCircle className="w-3.5 h-3.5 text-amber-600" />,
    },
    {
      id: 'sync',
      label: 'Auto Sync & Webhooks',
      icon: <FolderSync className="w-3.5 h-3.5 text-indigo-600" />,
    },
    {
      id: 'export',
      label: 'Visualization & Export',
      icon: <Share2 className="w-3.5 h-3.5 text-violet-600" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50/70 text-slate-800 flex flex-col antialiased selection:bg-indigo-500/20">
      {/* Top Navigation Bar */}
      <header className="border-b border-slate-200/90 bg-white/95 backdrop-blur sticky top-0 z-40 shadow-xs">
        <div className="max-w-7xl mx-auto px-6 py-3 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-white shadow-xs tracking-wider text-xs">
              GF
            </div>
            <div className="flex items-center space-x-2.5">
              <h1 className="font-bold text-slate-900 text-base tracking-tight">GraphFlow</h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                AST Verified
              </span>
            </div>
          </div>

          <div className="flex items-center space-x-2.5 text-xs">
            {activeSimulation && (
              <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium text-[11px]">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping"></span>
                <span>Testing impact on {activeSimulation.scenario.targetNodeId.split(':').pop()}</span>
              </div>
            )}

            {activeProject && (
              <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 text-[11px] max-w-[260px]">
                {activeProject.mode === 'github' ? (
                  <GitBranch className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                ) : (
                  <FolderOpen className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <span className="truncate font-medium" title={activeProject.rootDir}>
                  {activeProject.name}
                </span>
              </div>
            )}

            <button
              onClick={() => setIsConnectorOpen(true)}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-semibold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Connect Project / GitHub</span>
            </button>

            <span className="text-[11px] font-mono text-slate-500 hidden md:inline">
              {graph.nodes.length} Parts &bull; {graph.edges.length} Links
            </span>
          </div>
        </div>

        {/* Clean Multi-Tab Bar */}
        <div className="max-w-7xl mx-auto px-6 pb-2.5 overflow-x-auto">
          <nav className="flex items-center space-x-1.5 bg-slate-100/80 p-1 rounded-xl border border-slate-200/80 text-xs w-max min-w-full">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg font-medium transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs font-semibold border border-slate-200/60'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.id === 'blast-radius' && activeSimulation && (
                  <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 w-full max-w-7xl mx-auto p-6 flex flex-col">
        {activeTab === 'architecture' && (
          <ArchifyView
            theme="light"
            activeSimulation={null}
            initialMode={archifyMode}
            bridgeUrl={archifyBridgeUrl}
            onRefreshBridge={handleRefreshArchifyBridge}
          />
        )}

        {activeTab === 'blast-radius' && (
          <BlastRadiusView
            graph={graph}
            simulation={activeSimulation}
            onRunSimulation={handleRunSimulation}
            onResetSimulation={handleResetSimulation}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
            bridgeUrl={blastRadiusBridgeUrl}
            syncingArchify={syncingArchify}
            onRefreshArchify={async () => {
              await handleRunSimulation(
                activeSimulation?.scenario || {
                  id: `refresh_${Date.now()}`,
                  name: 'Baseline',
                  targetNodeId: '',
                  action: 'remove_route',
                },
              );
            }}
            theme="light"
          />
        )}

        {activeTab === 'diff' && (
          <LocalVsGithubDiffView projectKey={`${activeProject?.name || 'default'}-${projectVersion}`} />
        )}

        {activeTab === 'drift' && (
          <ContractDriftView projectKey={`${activeProject?.name || 'default'}-${projectVersion}`} />
        )}

        {activeTab === 'unresolved' && <UnresolvedDepsView graph={graph} unresolved={unresolved} />}

        {activeTab === 'sync' && (
          <AutoSyncView
            projectKey={`${activeProject?.name || 'default'}-${projectVersion}`}
            onGraphUpdated={(updatedGraph) => {
              setGraph(updatedGraph);
            }}
          />
        )}

        {activeTab === 'export' && <VisualizationExportView graph={graph} />}
      </main>

      <ProjectConnectorModal
        isOpen={isConnectorOpen}
        onClose={() => setIsConnectorOpen(false)}
        activeProject={activeProject}
        onConnected={handleProjectConnected}
      />
    </div>
  );
}
