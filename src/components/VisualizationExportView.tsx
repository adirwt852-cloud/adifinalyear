import React, { useState, useEffect } from 'react';
import { DependencyGraph } from '../../packages/graph-builder/src/types';
import { GraphCanvas } from './GraphCanvas';
import { NodeInspectorModal } from './NodeInspectorModal';
import { Share2, Copy, Check, Download, FileCode, Layers } from 'lucide-react';

interface Props {
  graph: DependencyGraph;
}

export const VisualizationExportView: React.FC<Props> = ({ graph }) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [mermaidCode, setMermaidCode] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const selectedNode = selectedNodeId ? graph.nodes.find((n) => n.id === selectedNodeId) : null;

  useEffect(() => {
    fetch('/api/export/mermaid')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.mermaid) {
          setMermaidCode(d.mermaid);
        }
      })
      .catch(console.error);
  }, [graph]);

  const handleCopyMermaid = async () => {
    if (!mermaidCode) return;
    await navigator.clipboard.writeText(mermaidCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadMermaid = () => {
    if (!mermaidCode) return;
    const blob = new Blob([mermaidCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'graphflow-dependencies.mmd';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadHtmlReport = async () => {
    try {
      const targetId = graph.nodes[0]?.id;
      const res = await fetch('/api/export-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenario: {
            id: 'export',
            name: 'Full Dependency Snapshot',
            targetNodeId: targetId,
            action: 'remove_route',
          },
        }),
      });
      const html = await res.text();
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'graphflow-report.html';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('HTML export failed:', err);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full pb-10">
      {/* Header Banner & Export Buttons */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2 text-indigo-600 font-bold text-xs uppercase tracking-wider">
            <Share2 className="w-4 h-4" />
            <span>Visualization &amp; Export</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Explore your full-stack dependency graph interactively and export it as a clean Mermaid diagram or HTML report for your documentation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={handleCopyMermaid}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 rounded-lg font-semibold transition flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied Mermaid!' : 'Copy Mermaid Code'}</span>
          </button>

          <button
            onClick={handleDownloadMermaid}
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download .mmd File</span>
          </button>

          <button
            onClick={handleDownloadHtmlReport}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-lg font-semibold transition flex items-center gap-1.5 cursor-pointer"
          >
            <FileCode className="w-3.5 h-3.5 text-indigo-600" />
            <span>Export HTML Report</span>
          </button>
        </div>
      </div>

      {/* Interactive Dependency Graph */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-600" />
            <span>Interactive Dependency Map (React &rarr; API &rarr; Service &rarr; Database)</span>
          </h3>
          <span className="text-[11px] text-slate-500">Click any box to view its file and source code</span>
        </div>

        <GraphCanvas
          graph={graph}
          simulation={null}
          selectedNodeId={selectedNodeId}
          onSelectNode={(id) => setSelectedNodeId(id === selectedNodeId ? null : id)}
          theme="light"
        />
      </div>

      {/* Mermaid Code Export Card */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Mermaid Diagram Code (.mmd)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Paste this into GitHub README, Notion, or Mermaid Live Editor to render your architecture map anywhere.
            </p>
          </div>
          <button
            onClick={handleCopyMermaid}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition cursor-pointer"
          >
            {copied ? 'Copied!' : 'Copy Code'}
          </button>
        </div>
        <pre className="p-4 bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto max-h-80 leading-relaxed">
          {mermaidCode || 'Generating Mermaid diagram...'}
        </pre>
      </div>

      {/* Node Inspector Overlay */}
      {selectedNode && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl">
            <NodeInspectorModal
              node={selectedNode}
              simulationResult={undefined}
              onClose={() => setSelectedNodeId(null)}
              onSimulateNode={() => setSelectedNodeId(null)}
              theme="light"
            />
          </div>
        </div>
      )}
    </div>
  );
};
