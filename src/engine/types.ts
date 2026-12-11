export interface Signal {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
}

export type ParamValue = number | string;

export interface ParamDef {
  key: string;
  label: string;
  kind: 'knob' | 'number' | 'select';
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
}

export interface EngineContext {
  sampleRate: number;
  duration: number;
}

export type BlockCategory = 'source' | 'modulation' | 'utility' | 'sink';

export interface BlockDef {
  type: string;
  label: string;
  category: BlockCategory;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
  process: (
    inputs: Record<string, Signal | undefined>,
    params: Record<string, ParamValue>,
    ctx: EngineContext,
  ) => Record<string, Signal | undefined>;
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
  results: Record<string, Record<string, Signal | undefined>>;
  inputs: Record<string, Record<string, Signal | undefined>>;
  errors: Record<string, string>;
}