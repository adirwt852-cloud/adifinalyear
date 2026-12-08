import React, { useEffect, useState } from 'react';
import { Code2, RefreshCw, Sparkles } from 'lucide-react';
import { SimulationResult } from '../../packages/graph-builder/src/types';

interface ArchifyViewProps {
  theme: 'dark' | 'light';
  activeSimulation: SimulationResult | null;
  initialMode?: 'code-analysis' | 'graphflow-bridge';
  bridgeUrl?: string | null;
  onRefreshBridge: () => Promise<string | null>;
}

export const ArchifyView: React.FC<ArchifyViewProps> = ({
  theme,
  activeSimulation,
  initialMode = 'code-analysis',
  bridgeUrl,
  onRefreshBridge,
}) => {
  const [mode, setMode] = useState<'code-analysis' | 'graphflow-bridge'>(initialMode);
  const [liveBridgeUrl, setLiveBridgeUrl] = useState<string | null>(bridgeUrl || null);
  const [renderingBridge, setRenderingBridge] = useState(false);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (bridgeUrl) {
      setLiveBridgeUrl(bridgeUrl);
    }
  }, [bridgeUrl]);

  const handleSyncBridge = async () => {
    setRenderingBridge(true);
    try {
      const url = await onRefreshBridge();
      if (url) {
        setLiveBridgeUrl(url);
      }
      setMode('graphflow-bridge');
    } finally {
      setRenderingBridge(false);
    }
  };

  let baseSrc = '/archify/';
  if (mode === 'graphflow-bridge') {
    baseSrc = liveBridgeUrl || '/api/archify/graphflow-live';
  }

  const separator = baseSrc.includes('?') ? '&' : '?';
  const iframeSrc = `${baseSrc}${separator}theme=${theme}`;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200/90 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-slate-800 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={() => setMode('code-analysis')}
            className={`px-3.5 py-1.5 rounded-lg font-medium transition flex items-center gap-1.5 border ${
              mode === 'code-analysis'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Interactive Diagram + Code Analysis</span>
          </button>

          <button
            onClick={handleSyncBridge}
            disabled={renderingBridge}
            className={`px-3.5 py-1.5 rounded-lg font-medium transition flex items-center gap-1.5 border ${
              mode === 'graphflow-bridge'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>
              {renderingBridge
                ? 'Rendering GraphFlow IR...'
                : activeSimulation
                  ? 'GraphFlow Simulation → Archify'
                  : 'GraphFlow Full-Stack → Archify'}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {mode === 'graphflow-bridge' && (
            <button
              onClick={handleSyncBridge}
              disabled={renderingBridge}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-xs font-medium flex items-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${renderingBridge ? 'animate-spin' : ''}`} />
              <span>Re-sync Graph</span>
            </button>
          )}

          {mode === 'code-analysis' && (
            <span className="text-slate-500 text-[11px]">
              Click <strong className="text-slate-700 font-semibold">Code Analysis</strong> inside the toolbar to launch 2D/3D Atlas &amp; Findings
            </span>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-sm">
        <iframe
          key={iframeSrc}
          src={iframeSrc}
          title="Archify Interactive Viewer"
          className="w-full h-[760px] border-0 bg-white"
        />
      </div>
    </div>
  );
};
