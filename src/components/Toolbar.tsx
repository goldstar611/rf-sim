import { useReactFlow } from '@xyflow/react';
import { listBlocks } from '../engine/registry';
import type { BlockCategory } from '../engine/types';
import { useRFStore } from '../state/store';

const CATEGORY_ORDER: BlockCategory[] = ['source', 'modulation', 'utility', 'sink'];

export function Toolbar() {
  const addNode = useRFStore((s) => s.addNode);
  const settings = useRFStore((s) => s.settings);
  const setSettings = useRFStore((s) => s.setSettings);
  const { screenToFlowPosition } = useReactFlow();

  const blocks = listBlocks();

  const add = (type: string) => {
    const pos = screenToFlowPosition({
      x: window.innerWidth / 2 - 100 + Math.random() * 60,
      y: window.innerHeight / 2 - 60 + Math.random() * 60,
    });
    addNode(type, pos);
  };

  return (
    <div className="toolbar">
      <span className="toolbar-title">RF SIM</span>

      {CATEGORY_ORDER.map((cat) => (
        <div key={cat} className="toolbar-group">
          {blocks
            .filter((b) => b.category === cat)
            .map((b) => (
              <button key={b.type} className={`tbtn cat-${cat}`} onClick={() => add(b.type)}>
                + {b.label}
              </button>
            ))}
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

      <span className="toolbar-hint">
        drag knob · shift = fine · dbl-click = reset · del / backspace = remove selection
      </span>
    </div>
  );
}