import React, { useEffect, useState } from 'react';
import { Code2, Layers, RefreshCw, Sparkles } from 'lucide-react';
import { SimulationResult } from '../../packages/graph-builder/src/types';

interface ArchifyExample {
  type: string;
  file: string;
  title: string;
}

interface ArchifyViewProps {
  theme: 'dark' | 'light';
  activeSimulation: SimulationResult | null;
  initialMode?: 'code-analysis' | 'graphflow-bridge' | 'examples';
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
  const [mode, setMode] = useState<'code-analysis' | 'graphflow-bridge' | 'examples'>(initialMode);
  const [examples, setExamples] = useState<ArchifyExample[]>([]);
  const [selectedExample, setSelectedExample] = useState<ArchifyExample | null>(null);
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

  useEffect(() => {
    fetch('/api/archify/examples')
      .then((res) => res.json())
      .then((data) => {
        if (data.success && Array.isArray(data.examples)) {
          setExamples(data.examples);
          if (data.examples.length > 0) {
            setSelectedExample(data.examples[0]);
          }
        }
      })
      .catch((err) => console.error('Failed to load Archify examples:', err));
  }, []);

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
  } else if (mode === 'examples' && selectedExample) {
    baseSrc = `/api/archify/render/${encodeURIComponent(selectedExample.type)}/${encodeURIComponent(selectedExample.file)}`;
  }

  const separator = baseSrc.includes('?') ? '&' : '?';
  const iframeSrc = `${baseSrc}${separator}theme=${theme}`;

  return (
    <div className="space-y-3">
      <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-slate-200">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={() => setMode('code-analysis')}
            className={`px-3 py-1.5 rounded-lg font-medium transition flex items-center gap-1.5 border ${
              mode === 'code-analysis'
                ? 'bg-indigo-600 text-white border-indigo-500 shadow'
                : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Interactive Diagram + Code Analysis</span>
          </button>

          <button
            onClick={handleSyncBridge}
            disabled={renderingBridge}
            className={`px-3 py-1.5 rounded-lg font-medium transition flex items-center gap-1.5 border ${
              mode === 'graphflow-bridge'
                ? 'bg-indigo-600 text-white border-indigo-500 shadow'
                : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>
              {renderingBridge
                ? 'Rendering GraphFlow IR...'
                : activeSimulation
                  ? 'GraphFlow Simulation → Archify'
                  : 'GraphFlow Full-Stack → Archify'}
            </span>
          </button>

          <button
            onClick={() => setMode('examples')}
            className={`px-3 py-1.5 rounded-lg font-medium transition flex items-center gap-1.5 border ${
              mode === 'examples'
                ? 'bg-indigo-600 text-white border-indigo-500 shadow'
                : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            <span>10 Diagram Types &amp; Explainers</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {mode === 'examples' && examples.length > 0 && (
            <select
              value={selectedExample ? `${selectedExample.type}:${selectedExample.file}` : ''}
              onChange={(e) => {
                const [type, file] = e.target.value.split(':');
                const found = examples.find((ex) => ex.type === type && ex.file === file);
                if (found) setSelectedExample(found);
              }}
              className="bg-slate-950 border border-slate-700 text-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-indigo-500"
            >
              {examples.map((ex) => (
                <option key={`${ex.type}:${ex.file}`} value={`${ex.type}:${ex.file}`}>
                  {ex.title}
                </option>
              ))}
            </select>
          )}

          {mode === 'graphflow-bridge' && (
            <button
              onClick={handleSyncBridge}
              disabled={renderingBridge}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg text-xs font-medium flex items-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${renderingBridge ? 'animate-spin' : ''}`} />
              <span>Re-sync Graph</span>
            </button>
          )}

          {mode === 'code-analysis' && (
            <span className="text-slate-400 text-[11px]">
              Click <strong className="text-slate-200">Code Analysis</strong> inside the toolbar to launch 2D/3D Atlas &amp; Findings
            </span>
          )}
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl">
        <iframe
          key={iframeSrc}
          src={iframeSrc}
          title="Archify Interactive Viewer"
          className="w-full h-[760px] border-0 bg-slate-950"
        />
      </div>
    </div>
  );
};
