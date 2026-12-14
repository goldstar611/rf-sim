import { create } from 'zustand';
import {
  addEdge,
  MarkerType,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type Node,
  type NodeChangeset,
} from '@xyflow/react';
import { evaluate } from '../engine/evaluate';
import { defaultParams, getBlock } from '../engine/registry';
import type { EdgeSignal, EngineEdge, EngineNode, ParamValue, SignalDomain } from '../engine/types';
import '../engine/blocks';
import { createHistory, pushHistory, redoHistory, undoHistory, type HistoryState } from './history';
import { clampSettings, clearDoc, maxIdCounter, readDoc, writeDoc } from './persistence';
import type { PersistedDoc, PersistedEdge, PersistedNode, PersistedPlot } from './persistence';
import type { Viewport } from '@xyflow/react';

export interface BlockNodeData extends Record<string, unknown> {
  blockType: string;
  name?: string;
  params: Record<string, ParamValue>;
  plot?: PersistedPlot;
}

export type BlockFlowNode = Node<BlockNodeData, 'block'>;

export interface Settings {
  sampleRate: number;
  duration: number;
}

export interface WireSource {
  nodeId: string;
  handle: string;
  domain: SignalDomain;
}

export function converterForDomains(source: SignalDomain, target: SignalDomain): string | null {
  if (source === 'time' && target === 'freq') return 'FFT';
  if (source === 'freq' && target === 'time') return 'IFFT';
  if (source === 'time' && target === 'spectrogram') return 'STFT';
  if (source === 'freq' && target === 'spectrogram') return 'IFFT then STFT';
  return null;
}

export function domainMismatchMessage(source: SignalDomain, target: SignalDomain): string {
  const converter = converterForDomains(source, target);
  const hint = converter ? ` — convert with ${converter}` : '';
  return `domain mismatch: ${source} output into ${target} input${hint}`;
}

const WIRE_NO_OUTPUT = 'that block has no output ports';
const WIRE_NO_INPUT = 'that block has no input ports';
export const WIRE_ALREADY_WIRED = 'that input is already wired — delete the existing edge first';
export const WIRE_PORTS_MISMATCH = 'connect an output port to an input port';

let toastTimer: ReturnType<typeof setTimeout> | undefined;

interface RFStore {
  nodes: BlockFlowNode[];
  edges: Edge[];
  settings: Settings;
  viewport: Viewport | undefined;
  wireMode: boolean;
  wireSource: WireSource | null;
  results: Record<string, Record<string, EdgeSignal | undefined>>;
  inputs: Record<string, Record<string, EdgeSignal | undefined>>;
  errors: Record<string, string>;
  toast: string | null;
  canUndo: boolean;
  canRedo: boolean;
  showToast: (message: string) => void;
  undo: () => void;
  redo: () => void;
  beginGesture: () => void;
  endGesture: () => void;
  onNodesChange: (changes: NodeChangeset<BlockFlowNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<Edge>) => void;
  onConnect: (connection: Connection) => void;
  toggleWireMode: () => void;
  wireSelectNode: (nodeId: string) => void;
  addNode: (type: string, position: { x: number; y: number }) => void;
  setParam: (nodeId: string, key: string, value: ParamValue) => void;
  setName: (nodeId: string, name: string) => void;
  setPlotState: (nodeId: string, plot: PersistedPlot) => void;
  setViewport: (viewport: Viewport) => void;
  setSettings: (patch: Partial<Settings>) => void;
  resetGraph: () => void;
  exportGraph: () => void;
  loadGraph: (doc: PersistedDoc) => void;
}

let nodeCounter = 0;
function nextId(type: string): string {
  nodeCounter += 1;
  return `${type}-${nodeCounter}`;
}

function toEngineNodes(nodes: BlockFlowNode[]): EngineNode[] {
  return nodes.map((n) => ({ id: n.id, type: n.data.blockType, params: n.data.params }));
}

function toEngineEdges(edges: Edge[]): EngineEdge[] {
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    sourceHandle: e.sourceHandle,
    target: e.target,
    targetHandle: e.targetHandle,
  }));
}

function makeEdge(connection: Connection): Edge {
  return {
    ...connection,
    id: nextId('e'),
    type: 'smoothstep',
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
  };
}

function nodesToDoc(nodes: BlockFlowNode[]): PersistedNode[] {
  return nodes.map((n) => ({
    id: n.id,
    position: { x: n.position.x, y: n.position.y },
    data: {
      blockType: n.data.blockType,
      name: n.data.name,
      params: n.data.params,
      plot: n.data.plot,
    },
  }));
}

function edgesToDoc(edges: Edge[]): PersistedEdge[] {
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    sourceHandle: e.sourceHandle,
    target: e.target,
    targetHandle: e.targetHandle,
  }));
}

function buildDoc(
  settings: Settings,
  nodes: BlockFlowNode[],
  edges: Edge[],
  viewport: Viewport | undefined,
): PersistedDoc {
  return { version: 1, settings, nodes: nodesToDoc(nodes), edges: edgesToDoc(edges), viewport };
}

function docToNodes(list: PersistedNode[]): BlockFlowNode[] {
  return list.map((n) => ({
    id: n.id,
    type: 'block',
    position: n.position,
    data: {
      blockType: n.data.blockType,
      name: n.data.name,
      params: n.data.params,
      plot: n.data.plot,
    },
  }));
}

function docToEdges(list: PersistedEdge[]): Edge[] {
  return list.map((e) => ({
    id: e.id,
    source: e.source,
    sourceHandle: e.sourceHandle,
    target: e.target,
    targetHandle: e.targetHandle,
    type: 'smoothstep',
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
  }));
}

function isStructuralChange<T extends { id: string }>(before: T[], after: T[]): boolean {
  if (before.length !== after.length) return true;
  const ids = new Set(before.map((x) => x.id));
  return after.some((x) => !ids.has(x.id));
}

const defaultNodes: BlockFlowNode[] = [
  {
    id: 'sineSource-1',
    type: 'block',
    position: { x: 0, y: 0 },
    data: { blockType: 'sineSource', name: 'Carrier', params: defaultParams('sineSource') },
  },
  {
    id: 'sineSource-2',
    type: 'block',
    position: { x: 0, y: 280 },
    data: {
      blockType: 'sineSource',
      name: 'Message',
      params: { ...defaultParams('sineSource'), frequency: 100 },
    },
  },
  {
    id: 'amModulator-1',
    type: 'block',
    position: { x: 340, y: 140 },
    data: { blockType: 'amModulator', params: defaultParams('amModulator') },
  },
  {
    id: 'timeGraph-1',
    type: 'block',
    position: { x: 700, y: 20 },
    data: { blockType: 'timeGraph', name: 'AM Waveform', params: {} },
  },
];

const defaultEdges: Edge[] = [
  makeEdge({ source: 'sineSource-1', sourceHandle: 'signal', target: 'amModulator-1', targetHandle: 'carrier' }),
  makeEdge({ source: 'sineSource-2', sourceHandle: 'signal', target: 'amModulator-1', targetHandle: 'message' }),
  makeEdge({ source: 'amModulator-1', sourceHandle: 'signal', target: 'timeGraph-1', targetHandle: 'signal' }),
];

function commitEdges(edges: Edge[]): Partial<RFStore> {
  const { results, inputs, errors } = evaluate(
    toEngineNodes(useRFStore.getState().nodes),
    toEngineEdges(edges),
    useRFStore.getState().settings,
  );
  return { edges, results, inputs, errors };
}

function commitConnection(connection: Connection): Partial<RFStore> {
  const current = useRFStore.getState().edges;
  const edges = current.filter(
    (e) => !(e.target === connection.target && e.targetHandle === connection.targetHandle),
  );
  return commitEdges(addEdge(makeEdge(connection), edges));
}

const defaultSettings: Settings = { sampleRate: 100000, duration: 0.02 };

const persisted = readDoc();
if (persisted) nodeCounter = Math.max(nodeCounter, maxIdCounter(persisted));

const initialNodes = persisted ? docToNodes(persisted.nodes) : defaultNodes;
const initialEdges = persisted ? docToEdges(persisted.edges) : defaultEdges;
const initialSettings: Settings = persisted ? persisted.settings : defaultSettings;

const initialViewport: Viewport = persisted?.viewport ?? { x: 0, y: 0, zoom: 1 };
export const viewportRestored: boolean = persisted?.viewport !== undefined;

const initialEval = evaluate(toEngineNodes(initialNodes), toEngineEdges(initialEdges), initialSettings);

let history: HistoryState = createHistory(buildDoc(initialSettings, initialNodes, initialEdges, undefined));
let gestureStartDoc: PersistedDoc | null = null;
let coalesceTimer: ReturnType<typeof setTimeout> | null = null;

export const useRFStore = create<RFStore>((set, get) => ({
  nodes: initialNodes,
  edges: initialEdges,
  settings: initialSettings,
  viewport: initialViewport,
  wireMode: false,
  wireSource: null,
  results: initialEval.results,
  inputs: initialEval.inputs,
  errors: initialEval.errors,
  toast: null,
  canUndo: false,
  canRedo: false,

  showToast: (message) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: message });
    toastTimer = setTimeout(() => set({ toast: null }), 4500);
  },

  undo: () => {
    flushCoalesce();
    if (gestureStartDoc) return;
    const step = undoHistory(history);
    if (!step) return;
    history = step.history;
    set({ ...applyDoc(step.doc), ...syncFlags() });
  },

  redo: () => {
    flushCoalesce();
    if (gestureStartDoc) return;
    const step = redoHistory(history);
    if (!step) return;
    history = step.history;
    set({ ...applyDoc(step.doc), ...syncFlags() });
  },

  beginGesture,
  endGesture,

  onNodesChange: (changes) => {
    const before = get().nodes;
    const nodes = changes.applyTo(before);
    let startingDrag = false;
    let endingDrag = false;
    for (const change of changes) {
      if (change.type === 'position') {
        if (change.dragging === true) startingDrag = true;
        else if (gestureStartDoc) endingDrag = true;
      }
    }
    if (startingDrag && !gestureStartDoc) beginGesture();
    const structural = isStructuralChange(before, nodes);
    if (structural && gestureStartDoc) endingDrag = true;
    let patch: Partial<RFStore> = { nodes };
    if (structural) {
      const { results, inputs, errors } = evaluate(toEngineNodes(nodes), toEngineEdges(get().edges), get().settings);
      patch = { nodes, results, inputs, errors };
    }
    if (gestureStartDoc || startingDrag) {
      set(patch);
      if (endingDrag) endGesture();
    } else {
      set(withHistory(patch));
    }
  },

  onEdgesChange: (changes) => {
    const before = get().edges;
    const edges = changes.applyTo(before);
    if (isStructuralChange(before, edges)) {
      const { results, inputs, errors } = evaluate(toEngineNodes(get().nodes), toEngineEdges(edges), get().settings);
      set(withHistory({ edges, results, inputs, errors }));
    } else {
      set({ edges });
    }
  },

  onConnect: (connection) => {
    set(withHistory(commitConnection(connection)));
  },

  toggleWireMode: () => {
    set({ wireMode: !get().wireMode, wireSource: null });
  },

  wireSelectNode: (nodeId) => {
    const { wireSource, nodes, edges, wireMode, showToast } = get();
    if (!wireMode) return;
    const node = nodes.find((n) => n.id === nodeId);
    const def = node ? getBlock(node.data.blockType) : undefined;
    if (!def) return;
    if (!wireSource) {
      const out = def.outputs[0];
      if (!out) {
        showToast(WIRE_NO_OUTPUT);
        return;
      }
      set({ wireSource: { nodeId, handle: out.key, domain: out.domain } });
      return;
    }
    if (wireSource.nodeId === nodeId) return;
    if (def.inputs.length === 0) {
      set({ wireMode: false, wireSource: null });
      showToast(WIRE_NO_INPUT);
      return;
    }
    const domainMatch = def.inputs.some((p) => p.domain === wireSource.domain);
    if (!domainMatch) {
      set({ wireMode: false, wireSource: null });
      showToast(domainMismatchMessage(wireSource.domain, def.inputs[0].domain));
      return;
    }
    const inPort = def.inputs.find(
      (p) => p.domain === wireSource.domain && !edges.some((e) => e.target === nodeId && e.targetHandle === p.key),
    );
    set({ wireMode: false, wireSource: null });
    if (!inPort) {
      showToast(WIRE_ALREADY_WIRED);
      return;
    }
    set(
      withHistory(
        commitConnection({
          source: wireSource.nodeId,
          sourceHandle: wireSource.handle,
          target: nodeId,
          targetHandle: inPort.key,
        }),
      ),
    );
  },

  addNode: (type, position) => {
    const node: BlockFlowNode = {
      id: nextId(type),
      type: 'block',
      position,
      data: { blockType: type, params: defaultParams(type) },
    };
    const nodes = [...get().nodes, node];
    const { results, inputs, errors } = evaluate(toEngineNodes(nodes), toEngineEdges(get().edges), get().settings);
    set(withHistory({ nodes, results, inputs, errors }));
  },

  setParam: (nodeId, key, value) => {
    const nodes = get().nodes.map((n) =>
      n.id === nodeId ? { ...n, data: { ...n.data, params: { ...n.data.params, [key]: value } } } : n,
    );
    const { results, inputs, errors } = evaluate(toEngineNodes(nodes), toEngineEdges(get().edges), get().settings);
    const patch = { nodes, results, inputs, errors };
    if (gestureStartDoc) set(patch);
    else set(withHistory(patch));
  },

  setName: (nodeId, name) => {
    const nodes = get().nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, name } } : n));
    set({ nodes });
    coalesceCommit();
  },

  setPlotState: (nodeId, plot) => {
    const nodes = get().nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, plot } } : n));
    set({ nodes });
    if (!gestureStartDoc) coalesceCommit();
  },

  setViewport: (viewport) => {
    set({ viewport });
  },

  setSettings: (patch) => {
    const settings = clampSettings({ ...get().settings, ...patch });
    const { results, inputs, errors } = evaluate(toEngineNodes(get().nodes), toEngineEdges(get().edges), settings);
    set({ settings, results, inputs, errors });
    coalesceCommit();
  },

  resetGraph: () => {
    clearDoc();
    const { results, inputs, errors } = evaluate(
      toEngineNodes(defaultNodes),
      toEngineEdges(defaultEdges),
      defaultSettings,
    );
    set(
      withHistory({
        nodes: defaultNodes,
        edges: defaultEdges,
        settings: defaultSettings,
        viewport: undefined,
        results,
        inputs,
        errors,
        wireMode: false,
        wireSource: null,
      }),
    );
  },

  exportGraph: () => {
    const { settings, nodes, edges, viewport } = get();
    const blob = new Blob([JSON.stringify(buildDoc(settings, nodes, edges, viewport), null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'rf-sim-graph.json';
    link.click();
    URL.revokeObjectURL(url);
  },

  loadGraph: (doc) => {
    set(withHistory({ ...applyDoc(doc), viewport: doc.viewport ?? get().viewport }));
  },
}));

function snapshotDoc(state: RFStore): PersistedDoc {
  return buildDoc(state.settings, state.nodes, state.edges, undefined);
}

function currentDoc(): PersistedDoc {
  return snapshotDoc(useRFStore.getState());
}

function syncFlags(): Partial<RFStore> {
  return { canUndo: history.past.length > 0, canRedo: history.future.length > 0 };
}

function commitCurrent(): void {
  history = pushHistory(history, currentDoc());
  useRFStore.setState(syncFlags());
}

function flushCoalesce(): void {
  if (coalesceTimer === null) return;
  clearTimeout(coalesceTimer);
  coalesceTimer = null;
  commitCurrent();
}

function coalesceCommit(): void {
  if (coalesceTimer !== null) clearTimeout(coalesceTimer);
  coalesceTimer = setTimeout(() => {
    coalesceTimer = null;
    commitCurrent();
  }, 400);
}

function withHistory(patch: Partial<RFStore>): Partial<RFStore> {
  flushCoalesce();
  const nextState = { ...useRFStore.getState(), ...patch } as RFStore;
  history = pushHistory(history, snapshotDoc(nextState));
  return { ...patch, ...syncFlags() };
}

function beginGesture(): void {
  if (gestureStartDoc) return;
  flushCoalesce();
  gestureStartDoc = currentDoc();
}

function endGesture(): void {
  if (!gestureStartDoc) return;
  history = pushHistory(history, currentDoc());
  gestureStartDoc = null;
  useRFStore.setState(syncFlags());
}

function applyDoc(doc: PersistedDoc): Partial<RFStore> {
  nodeCounter = Math.max(nodeCounter, maxIdCounter(doc));
  const nodes = docToNodes(doc.nodes);
  const edges = docToEdges(doc.edges);
  const { results, inputs, errors } = evaluate(toEngineNodes(nodes), toEngineEdges(edges), doc.settings);
  return { nodes, edges, settings: doc.settings, results, inputs, errors, wireMode: false, wireSource: null };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
useRFStore.subscribe((state) => {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    writeDoc(buildDoc(state.settings, state.nodes, state.edges, state.viewport));
  }, 300);
});
