import type { ParamValue } from '../engine/types';
import { getBlock } from '../engine/registry';

export const STORAGE_KEY = 'web-rf-sim.graph';

export interface PersistedPlot {
  auto?: boolean;
  panY?: boolean;
  view?: { start: number; end: number; yMin?: number; yMax?: number } | null;
}

export interface PersistedNode {
  id: string;
  position: { x: number; y: number };
  data: {
    blockType: string;
    name?: string;
    params: Record<string, ParamValue>;
    plot?: PersistedPlot;
  };
}

export interface PersistedEdge {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
}

export interface PersistedViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface PersistedDoc {
  version: 1;
  settings: { sampleRate: number; duration: number };
  nodes: PersistedNode[];
  edges: PersistedEdge[];
  viewport?: PersistedViewport;
}

export const MIN_SAMPLE_RATE = 2000;
export const MAX_SAMPLE_RATE = 1_000_000;
export const MIN_DURATION = 0.001;
export const MAX_DURATION = 10;

export function clampSettings(s: { sampleRate: number; duration: number }): {
  sampleRate: number;
  duration: number;
} {
  return {
    sampleRate: Math.min(MAX_SAMPLE_RATE, Math.max(MIN_SAMPLE_RATE, s.sampleRate)),
    duration: Math.min(MAX_DURATION, Math.max(MIN_DURATION, s.duration)),
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isValidNode(n: unknown): n is PersistedNode {
  if (!isRecord(n)) return false;
  if (typeof n.id !== 'string') return false;
  if (!isRecord(n.position)) return false;
  if (!isFiniteNumber(n.position.x) || !isFiniteNumber(n.position.y)) return false;
  if (!isRecord(n.data)) return false;
  if (typeof n.data.blockType !== 'string') return false;
  if (!isRecord(n.data.params)) return false;
  return true;
}

function isValidEdge(e: unknown): e is PersistedEdge {
  if (!isRecord(e)) return false;
  if (typeof e.id !== 'string' || typeof e.source !== 'string' || typeof e.target !== 'string') return false;
  if (e.sourceHandle !== undefined && e.sourceHandle !== null && (typeof e.sourceHandle !== 'string' || e.sourceHandle === '')) return false;
  if (e.targetHandle !== undefined && e.targetHandle !== null && (typeof e.targetHandle !== 'string' || e.targetHandle === '')) return false;
  return true;
}

function sanitizePlot(p: unknown): PersistedPlot | undefined {
  if (!isRecord(p)) return undefined;
  const out: PersistedPlot = {};
  if (typeof p.auto === 'boolean') out.auto = p.auto;
  if (typeof p.panY === 'boolean') out.panY = p.panY;
  if (
    isRecord(p.view) &&
    isFiniteNumber(p.view.start) &&
    isFiniteNumber(p.view.end) &&
    p.view.start < p.view.end
  ) {
    const view: NonNullable<PersistedPlot['view']> = { start: p.view.start, end: p.view.end };
    if (
      isFiniteNumber(p.view.yMin) &&
      isFiniteNumber(p.view.yMax) &&
      p.view.yMax > p.view.yMin
    ) {
      view.yMin = p.view.yMin;
      view.yMax = p.view.yMax;
    }
    out.view = view;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeNode(n: PersistedNode): PersistedNode {
  const plot = sanitizePlot(n.data.plot);
  if (!plot) {
    const { plot: _dropped, ...rest } = n.data;
    return { ...n, data: rest };
  }
  return { ...n, data: { ...n.data, plot } };
}

function sanitizeViewport(v: unknown): PersistedViewport | undefined {
  if (!isRecord(v)) return undefined;
  if (!isFiniteNumber(v.x) || !isFiniteNumber(v.y) || !isFiniteNumber(v.zoom)) return undefined;
  if (v.zoom <= 0 || v.zoom > 10) return undefined;
  return { x: v.x, y: v.y, zoom: v.zoom };
}

export function parseDoc(raw: string | null): PersistedDoc | null {
  if (raw === null) return null;
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(doc)) return null;
  if (doc.version !== 1) return null;
  if (!isRecord(doc.settings)) return null;
  if (!isFiniteNumber(doc.settings.sampleRate) || !isFiniteNumber(doc.settings.duration)) return null;
  if (!Array.isArray(doc.nodes)) return null;
  if (!Array.isArray(doc.edges)) return null;
  const viewport = sanitizeViewport(doc.viewport);
  const validNodes = doc.nodes.filter(isValidNode);
  const knownNodes: PersistedNode[] = [];
  const seenIds = new Set<string>();
  for (const n of validNodes) {
    if (seenIds.has(n.id)) continue;
    if (!getBlock(n.data.blockType)) continue;
    seenIds.add(n.id);
    knownNodes.push(sanitizeNode(n));
  }
  const edges = doc.edges.filter(isValidEdge).filter((e) => seenIds.has(e.source) && seenIds.has(e.target));
  return {
    version: 1,
    settings: clampSettings({ sampleRate: doc.settings.sampleRate, duration: doc.settings.duration }),
    nodes: knownNodes,
    edges,
    viewport,
  };
}

export function maxIdCounter(doc: PersistedDoc): number {
  let max = 0;
  const scan = (id: string): void => {
    const match = /-(\d+)$/.exec(id);
    if (match) max = Math.max(max, Number(match[1]));
  };
  for (const n of doc.nodes) scan(n.id);
  for (const e of doc.edges) scan(e.id);
  return max;
}

export function readDoc(): PersistedDoc | null {
  try {
    return parseDoc(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeDoc(doc: PersistedDoc): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

export function clearDoc(): boolean {
  try {
    localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}