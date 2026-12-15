export interface Signal {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
  complex?: boolean;
}

export interface Spectrum {
  bins: Float32Array;
  fftSize: number;
  sampleRate: number;
  complex?: boolean;
}

export interface Spectrogram {
  frames: Float32Array[];
  fftSize: number;
  sampleRate: number;
  hopSize: number;
  complex?: boolean;
}

export type SignalDomain = 'time' | 'freq' | 'spectrogram';

export type EdgeSignal = Signal | Spectrum | Spectrogram;

export function isSpectrum(sig: EdgeSignal | undefined): sig is Spectrum {
  return sig !== undefined && 'bins' in sig;
}

export function isSpectrogram(sig: EdgeSignal | undefined): sig is Spectrogram {
  return sig !== undefined && 'frames' in sig;
}

export function isSignal(sig: EdgeSignal | undefined): sig is Signal {
  return sig !== undefined && 'samples' in sig;
}

export function signalSampleCount(sig: Signal): number {
  return sig.samples.length >> 1;
}

export function isComplexSignal(sig: Signal | undefined): boolean {
  return sig?.complex === true;
}

export function isComplexSpectrum(sig: Spectrum | undefined): boolean {
  return sig?.complex === true;
}

export function isComplexSpectrogram(sig: Spectrogram | undefined): boolean {
  return sig?.complex === true;
}

export function signalDomain(sig: EdgeSignal | undefined): SignalDomain | undefined {
  if (!sig) return undefined;
  if (isSpectrum(sig)) return 'freq';
  if (isSpectrogram(sig)) return 'spectrogram';
  return 'time';
}

export type ParamValue = number | string | boolean;

export interface ParamDef {
  key: string;
  label: string;
  kind: 'knob' | 'number' | 'select' | 'checkbox';
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  log?: boolean;
  options?: { value: string; label: string }[];
}

export interface PortDef {
  key: string;
  label: string;
  domain: SignalDomain;
}

export interface EngineContext {
  sampleRate: number;
  duration: number;
}

export type BlockCategory = 'source' | 'modulation' | 'utility' | 'filter' | 'noise' | 'channel' | 'graph';

export interface BlockDef {
  type: string;
  label: string;
  category: BlockCategory;
  key?: string;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
  process: (
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    ctx: EngineContext,
  ) => Record<string, EdgeSignal | undefined>;
}

export interface EngineNode {
  id: string;
  type: string;
  params: Record<string, ParamValue>;
}

export interface EngineEdge {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
}

export interface EvalResult {
  results: Record<string, Record<string, EdgeSignal | undefined>>;
  inputs: Record<string, Record<string, EdgeSignal | undefined>>;
  errors: Record<string, string>;
}