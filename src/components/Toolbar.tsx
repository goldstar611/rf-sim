import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import { listBlocks } from '../engine/registry';
import type { BlockCategory, BlockDef } from '../engine/types';
import { parseDoc } from '../state/persistence';
import { useRFStore } from '../state/store';

const CATEGORY_ORDER: BlockCategory[] = ['source', 'modulation', 'utility', 'sink'];

function orderedCategories(blocks: BlockDef[]): BlockCategory[] {
  const present = new Set(blocks.map((b) => b.category));
  const known = CATEGORY_ORDER.filter((c) => present.has(c));
  const extra = [...present].filter((c) => !CATEGORY_ORDER.includes(c)).sort();
  return [...known, ...extra];
}

function catLabel(cat: string): string {
  return cat.charAt(0).toUpperCase() + cat.slice(1);
}

export function Toolbar() {
  const addNode = useRFStore((s) => s.addNode);
  const wireMode = useRFStore((s) => s.wireMode);
  const wireSource = useRFStore((s) => s.wireSource);
  const settings = useRFStore((s) => s.settings);
  const setSettings = useRFStore((s) => s.setSettings);
  const resetGraph = useRFStore((s) => s.resetGraph);
  const exportGraph = useRFStore((s) => s.exportGraph);
  const loadGraph = useRFStore((s) => s.loadGraph);
  const showToast = useRFStore((s) => s.showToast);
  const { screenToFlowPosition, setViewport: setFlowViewport, fitView } = useReactFlow();
  const [open, setOpen] = useState<BlockCategory | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const blocks = listBlocks();
  const categories = orderedCategories(blocks);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const add = (type: string) => {
    const pos = screenToFlowPosition({
      x: window.innerWidth / 2 - 100 + Math.random() * 60,
      y: window.innerHeight / 2 - 60 + Math.random() * 60,
    });
    addNode(type, pos);
    setOpen(null);
  };

  const onImportFile = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    file
      .text()
      .then((raw) => {
        const doc = parseDoc(raw);
        if (!doc) {
          showToast('import failed: not a valid RF Sim graph file');
          return;
        }
        loadGraph(doc);
        if (doc.viewport) setFlowViewport(doc.viewport);
        showToast('graph imported');
      })
      .catch(() => showToast('import failed: could not read file'));
  };

  return (
    <div className="toolbar" ref={barRef}>
      <span className="toolbar-title">RF SIM</span>

      {wireMode && (
        <span className="wire-badge">
          {wireSource ? 'click sink node to connect' : 'wire mode: click source node'}
        </span>
      )}

      {categories.map((cat) => (
        <div key={cat} className={`tdrop cat-${cat} ${open === cat ? 'open' : ''}`}>
          <button
            className={`tbtn cat-${cat}`}
            aria-haspopup="menu"
            aria-expanded={open === cat}
            onClick={() => setOpen(open === cat ? null : cat)}
          >
            + {catLabel(cat)} <span className="tdrop-caret">▾</span>
          </button>
          {open === cat && (
            <div className="tmenu" role="menu">
              {blocks
                .filter((b) => b.category === cat)
                .map((b) => (
                  <button key={b.type} className="tmenu-item" role="menuitem" onClick={() => add(b.type)}>
                    {b.label}
                  </button>
                ))}
            </div>
          )}
        </div>
      ))}

      <div className="toolbar-group">
        <span className="toolbar-label">Fs</span>
        <input
          className="tinput"
          type="number"
          value={settings.sampleRate}
          min={2000}
          max={1000000}
          step={10000}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v >= 2000) setSettings({ sampleRate: v });
          }}
        />
        <span className="toolbar-label">Hz</span>
      </div>

      <div className="toolbar-group">
        <span className="toolbar-label">duration</span>
        <input
          className="tinput"
          type="number"
          value={Math.round(settings.duration * 1000)}
          min={1}
          max={1000}
          step={1}
          onChange={(e) => {
            const ms = Number(e.target.value);
            if (Number.isFinite(ms) && ms >= 1) setSettings({ duration: ms / 1000 });
          }}
        />
        <span className="toolbar-label">ms</span>
      </div>

      <button className="tbtn" title="Download the current graph as a JSON file" onClick={exportGraph}>
        Export
      </button>
      <button className="tbtn" title="Load a graph from a JSON file" onClick={() => fileRef.current?.click()}>
        Import
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        style={{ display: 'none' }}
        onChange={onImportFile}
      />

      <button
        className="tbtn"
        title="Replace the current graph with the default example"
        onClick={() => {
          if (window.confirm('Reset the graph to the default example? Your current graph will be replaced.')) {
            resetGraph();
            requestAnimationFrame(() => fitView({ padding: 0.15 }));
          }
        }}
      >
        Reset
      </button>

      <span className="toolbar-hint">
        w = wire tool · drag knob · shift = fine · dbl-click = reset · del / backspace = remove selection
      </span>

      <span className="domain-legend">
        <span className="legend-dot dot-time" />
        time
        <span className="legend-dot dot-freq" />
        freq
      </span>
    </div>
  );
}