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
import { defaultParams } from '../engine/registry';
import type { EdgeSignal, EngineEdge, EngineNode, ParamValue } from '../engine/types';
import '../engine/blocks';

export interface BlockNodeData extends Record<string, unknown> {
  blockType: string;
  name?: string;
  params: Record<string, ParamValue>;
}

export type BlockFlowNode = Node<BlockNodeData, 'block'>;

export interface Settings {
  sampleRate: number;
  duration: number;
}

interface RFStore {
  nodes: BlockFlowNode[];
  edges: Edge[];
  settings: Settings;
  results: Record<string, Record<string, EdgeSignal | undefined>>;
  inputs: Record<string, Record<string, EdgeSignal | undefined>>;
  errors: Record<string, string>;
  onNodesChange: (changes: NodeChangeset<BlockFlowNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<Edge>) => void;
  onConnect: (connection: Connection) => void;
  addNode: (type: string, position: { x: number; y: number }) => void;
  setParam: (nodeId: string, key: string, value: ParamValue) => void;
  setName: (nodeId: string, name: string) => void;
  setSettings: (patch: Partial<Settings>) => void;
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

function isStructuralChange<T extends { id: string }>(before: T[], after: T[]): boolean {
  if (before.length !== after.length) return true;
  const ids = new Set(before.map((x) => x.id));
  return after.some((x) => !ids.has(x.id));
}

const initialNodes: BlockFlowNode[] = [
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

const initialEdges: Edge[] = [
  makeEdge({ source: 'sineSource-1', sourceHandle: 'signal', target: 'amModulator-1', targetHandle: 'carrier' }),
  makeEdge({ source: 'sineSource-2', sourceHandle: 'signal', target: 'amModulator-1', targetHandle: 'message' }),
  makeEdge({ source: 'amModulator-1', sourceHandle: 'signal', target: 'timeGraph-1', targetHandle: 'signal' }),
];

const initialSettings: Settings = { sampleRate: 100000, duration: 0.02 };

const initialEval = evaluate(toEngineNodes(initialNodes), toEngineEdges(initialEdges), initialSettings);

export const useRFStore = create<RFStore>((set, get) => ({
  nodes: initialNodes,
  edges: initialEdges,
  settings: initialSettings,
  results: initialEval.results,
  inputs: initialEval.inputs,
  errors: initialEval.errors,

  onNodesChange: (changes) => {
    const before = get().nodes;
    const nodes = changes.applyTo(before);
    if (isStructuralChange(before, nodes)) {
      const { results, inputs, errors } = evaluate(toEngineNodes(nodes), toEngineEdges(get().edges), get().settings);
      set({ nodes, results, inputs, errors });
    } else {
      set({ nodes });
    }
  },

  onEdgesChange: (changes) => {
    const before = get().edges;
    const edges = changes.applyTo(before);
    if (isStructuralChange(before, edges)) {
      const { results, inputs, errors } = evaluate(toEngineNodes(get().nodes), toEngineEdges(edges), get().settings);
      set({ edges, results, inputs, errors });
    } else {
      set({ edges });
    }
  },

  onConnect: (connection) => {
    // One signal per input handle: replace any existing edge into the same target handle.
    const edges = get().edges.filter(
      (e) => !(e.target === connection.target && e.targetHandle === connection.targetHandle),
    );
    const next = addEdge(makeEdge(connection), edges);
    const { results, inputs, errors } = evaluate(toEngineNodes(get().nodes), toEngineEdges(next), get().settings);
    set({ edges: next, results, inputs, errors });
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
    set({ nodes, results, inputs, errors });
  },

  setParam: (nodeId, key, value) => {
    const nodes = get().nodes.map((n) =>
      n.id === nodeId ? { ...n, data: { ...n.data, params: { ...n.data.params, [key]: value } } } : n,
    );
    const { results, inputs, errors } = evaluate(toEngineNodes(nodes), toEngineEdges(get().edges), get().settings);
    set({ nodes, results, inputs, errors });
  },

  setName: (nodeId, name) => {
    const nodes = get().nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, name } } : n));
    set({ nodes });
  },

  setSettings: (patch) => {
    const settings = { ...get().settings, ...patch };
    const { results, inputs, errors } = evaluate(toEngineNodes(get().nodes), toEngineEdges(get().edges), settings);
    set({ settings, results, inputs, errors });
  },
}));