import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import { listBlocks } from '../engine/registry';
import type { BlockCategory, BlockDef } from '../engine/types';
import { isEditableTarget, setChordPending } from './keyboard';
import { MAX_DURATION, MAX_SAMPLE_RATE, MIN_DURATION, MIN_SAMPLE_RATE, parseDoc } from '../state/persistence';
import { useRFStore } from '../state/store';

const CATEGORY_ORDER: BlockCategory[] = ['source', 'modulation', 'noise', 'utility', 'filter', 'channel', 'graph'];

const CATEGORY_KEYS: Partial<Record<BlockCategory, string>> = {
  source: 's',
  modulation: 'm',
  noise: 'n',
  utility: 'u',
  filter: 'f',
  channel: 'c',
  graph: 'g',
};

const CATEGORY_BY_LETTER: Record<string, BlockCategory> = Object.fromEntries(
  Object.entries(CATEGORY_KEYS).map(([cat, letter]) => [letter, cat]),
) as Record<string, BlockCategory>;

type MenuId = 'file' | 'edit' | BlockCategory;

function orderedCategories(blocks: BlockDef[]): BlockCategory[] {
  const present = new Set(blocks.map((b) => b.category));
  const known = CATEGORY_ORDER.filter((c) => present.has(c));
  const extra = [...present].filter((c) => !CATEGORY_ORDER.includes(c)).sort();
  return [...known, ...extra];
}

function catLabel(cat: string): string {
  return cat.charAt(0).toUpperCase() + cat.slice(1);
}

function KeyLabel({ label, chord }: { label: string; chord?: string }) {
  if (!chord) return <>{label}</>;
  const i = label.toLowerCase().indexOf(chord);
  if (i < 0) {
    return (
      <>
        {label}
        <span className="key-cap">{chord}</span>
      </>
    );
  }
  return (
    <>
      {label.slice(0, i)}
      <span className="key-underline">{label[i]}</span>
      {label.slice(i + 1)}
    </>
  );
}

export function Toolbar() {
  const addNode = useRFStore((s) => s.addNode);
  const wireMode = useRFStore((s) => s.wireMode);
  const toggleWireMode = useRFStore((s) => s.toggleWireMode);
  const settings = useRFStore((s) => s.settings);
  const setSettings = useRFStore((s) => s.setSettings);
  const resetGraph = useRFStore((s) => s.resetGraph);
  const exportGraph = useRFStore((s) => s.exportGraph);
  const loadGraph = useRFStore((s) => s.loadGraph);
  const undo = useRFStore((s) => s.undo);
  const redo = useRFStore((s) => s.redo);
  const canUndo = useRFStore((s) => s.canUndo);
  const canRedo = useRFStore((s) => s.canRedo);
  const showToast = useRFStore((s) => s.showToast);
  const { screenToFlowPosition, setViewport: setFlowViewport, fitView } = useReactFlow();
  const [open, setOpen] = useState<MenuId | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [drafts, setDrafts] = useState<{ fs: string | null; dur: string | null; fsAt: number; durAt: number }>({
    fs: null,
    dur: null,
    fsAt: 0,
    durAt: 0,
  });
  const barRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const blocks = useMemo(() => listBlocks(), []);
  const categories = orderedCategories(blocks);

  const close = useCallback(() => {
    setOpen(null);
    setKeyOpen(false);
  }, []);

  const add = useCallback(
    (type: string) => {
      const pos = screenToFlowPosition({
        x: window.innerWidth / 2 - 100 + Math.random() * 60,
        y: window.innerHeight / 2 - 60 + Math.random() * 60,
      });
      addNode(type, pos);
      close();
    },
    [addNode, screenToFlowPosition, close],
  );

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!barRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.key.length === 1) {
        const k = e.key.toLowerCase();
        if (k === 'f' || k === 'e') {
          e.preventDefault();
          setOpen(k === 'f' ? 'file' : 'edit');
          setKeyOpen(true);
          return;
        }
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.length !== 1) return;
      const k = e.key.toLowerCase();
      if (!open) {
        const cat = CATEGORY_BY_LETTER[k];
        if (cat) {
          e.preventDefault();
          setOpen(cat);
          setKeyOpen(true);
        }
        return;
      }
      const hit = open === 'file' || open === 'edit' ? undefined : blocks.find((b) => b.category === open && b.key === k);
      if (hit) {
        e.preventDefault();
        add(hit.type);
        return;
      }
      const cat = CATEGORY_BY_LETTER[k];
      if (cat && cat !== open) {
        e.preventDefault();
        setOpen(cat);
        setKeyOpen(true);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, add, blocks, close]);

  useEffect(() => {
    setChordPending(open !== null);
    return () => setChordPending(false);
  }, [open]);

  useEffect(() => {
    if (!open || !keyOpen) return;
    const t = window.setTimeout(() => close(), 2000);
    return () => window.clearTimeout(t);
  }, [open, keyOpen, close]);

  const setFsDraft = (v: string) => setDrafts({ fs: v, dur: drafts.dur, fsAt: settings.sampleRate, durAt: drafts.durAt });
  const setDurDraft = (v: string) => setDrafts({ fs: drafts.fs, dur: v, fsAt: drafts.fsAt, durAt: settings.duration });
  const fsShown = drafts.fs !== null && drafts.fsAt === settings.sampleRate ? drafts.fs : settings.sampleRate;
  const durShown = drafts.dur !== null && drafts.durAt === settings.duration ? drafts.dur : Math.round(settings.duration * 1000);

  const commitFs = () => {
    if (drafts.fs === null) return;
    const v = Number(drafts.fs);
    if (Number.isFinite(v) && v >= MIN_SAMPLE_RATE && v <= MAX_SAMPLE_RATE) setSettings({ sampleRate: v });
    setDrafts({ fs: null, dur: drafts.dur, fsAt: drafts.fsAt, durAt: drafts.durAt });
  };

  const commitDur = () => {
    if (drafts.dur === null) return;
    const ms = Number(drafts.dur);
    if (Number.isFinite(ms) && ms >= MIN_DURATION * 1000 && ms <= MAX_DURATION * 1000) setSettings({ duration: ms / 1000 });
    setDrafts({ fs: drafts.fs, dur: null, fsAt: drafts.fsAt, durAt: drafts.durAt });
  };

  const clearDrafts = () => {
    setDrafts({ fs: null, dur: null, fsAt: 0, durAt: 0 });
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
        clearDrafts();
        showToast('graph imported');
      })
      .catch(() => showToast('import failed: could not read file'));
  };

  return (
    <div className="toolbar" ref={barRef}>
      <span className="toolbar-title">RF SIM</span>

      <div className={`tdrop ${open === 'file' ? 'open' : ''}`}>
        <button
          className="tbtn"
          aria-haspopup="menu"
          aria-expanded={open === 'file'}
          onClick={() => {
            if (open === 'file') close();
            else {
              setOpen('file');
              setKeyOpen(false);
            }
          }}
        >
          <KeyLabel label="File" chord="f" /> <span className="tdrop-caret">▾</span>
        </button>
        {open === 'file' && (
          <div className="tmenu" role="menu">
            <button
              className="tmenu-item"
              role="menuitem"
              onClick={() => {
                exportGraph();
                close();
              }}
            >
              Export
            </button>
            <button
              className="tmenu-item"
              role="menuitem"
              onClick={() => {
                close();
                fileRef.current?.click();
              }}
            >
              Import
            </button>
            <span className="tmenu-sep" />
            <button
              className="tmenu-item"
              role="menuitem"
              onClick={() => {
                close();
                if (window.confirm('Reset the graph to the default example? Your current graph will be replaced.')) {
                  resetGraph();
                  clearDrafts();
                  requestAnimationFrame(() => fitView({ padding: 0.15 }));
                }
              }}
            >
              Reset
            </button>
          </div>
        )}
      </div>

      <div className={`tdrop ${open === 'edit' ? 'open' : ''}`}>
        <button
          className="tbtn"
          aria-haspopup="menu"
          aria-expanded={open === 'edit'}
          onClick={() => {
            if (open === 'edit') close();
            else {
              setOpen('edit');
              setKeyOpen(false);
            }
          }}
        >
          <KeyLabel label="Edit" chord="e" /> <span className="tdrop-caret">▾</span>
        </button>
        {open === 'edit' && (
          <div className="tmenu" role="menu">
            <button
              className="tmenu-item"
              role="menuitem"
              disabled={!canUndo}
              onClick={() => {
                undo();
                clearDrafts();
                close();
              }}
            >
              Undo <span className="tmenu-shortcut">Ctrl/⌘+Z</span>
            </button>
            <button
              className="tmenu-item"
              role="menuitem"
              disabled={!canRedo}
              onClick={() => {
                redo();
                clearDrafts();
                close();
              }}
            >
              Redo <span className="tmenu-shortcut">Ctrl/⌘+Shift+Z</span>
            </button>
          </div>
        )}
      </div>

      <button
        className={`tbtn ${wireMode ? 'on' : ''}`}
        aria-pressed={wireMode}
        title="Wire tool (w)"
        onClick={() => {
          close();
          toggleWireMode();
        }}
      >
        <KeyLabel label="Wire" chord="w" />
      </button>

      {categories.map((cat) => (
        <div key={cat} className={`tdrop cat-${cat} ${open === cat ? 'open' : ''}`}>
          <button
            className={`tbtn cat-${cat}`}
            aria-haspopup="menu"
            aria-expanded={open === cat}
            onClick={() => {
              if (open === cat) close();
              else {
                setOpen(cat);
                setKeyOpen(false);
              }
            }}
          >
            <KeyLabel label={catLabel(cat)} chord={CATEGORY_KEYS[cat]} /> <span className="tdrop-caret">▾</span>
          </button>
          {open === cat && (
            <div className="tmenu" role="menu">
              {blocks
                .filter((b) => b.category === cat)
                .map((b) => (
                  <button
                    key={b.type}
                    className="tmenu-item"
                    role="menuitem"
                    onClick={() => add(b.type)}
                  >
                    <KeyLabel label={b.label} chord={b.key} />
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
          value={fsShown}
          min={MIN_SAMPLE_RATE}
          max={MAX_SAMPLE_RATE}
          step={10000}
          onChange={(e) => setFsDraft(e.target.value)}
          onBlur={commitFs}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitFs();
          }}
        />
        <span className="toolbar-label">Hz</span>
      </div>

      <div className="toolbar-group">
        <span className="toolbar-label">duration</span>
        <input
          className="tinput"
          type="number"
          value={durShown}
          min={MIN_DURATION * 1000}
          max={MAX_DURATION * 1000}
          step={1}
          onChange={(e) => setDurDraft(e.target.value)}
          onBlur={commitDur}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDur();
          }}
        />
        <span className="toolbar-label">ms</span>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        style={{ display: 'none' }}
        onChange={onImportFile}
      />

      <span className="toolbar-hint">
        drag knob (shift fine, dbl-click reset)
      </span>

      <span className="domain-legend">
        <span className="legend-dot dot-time" />
        time
        <span className="legend-dot dot-freq" />
        freq
        <span className="legend-dot dot-spectrogram" />
        spectrogram
      </span>
    </div>
  );
}
