import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal } from '../types';
import { num } from '../params';

const gain: BlockDef = {
  type: 'gain',
  label: 'Gain',
  category: 'utility',
  key: 'g',
  inputs: [{ key: 'in', label: 'in', domain: 'time' }],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'gainDb', label: 'Gain', kind: 'knob', default: 0, min: -60, max: 60, step: 0.5, unit: 'dB' },
  ],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const input = inputs.in;
    if (!input || !isSignal(input)) return {};
    const gainDb = num(params, 'gainDb', 0);
    const g = Math.pow(10, gainDb / 20);
    const n = input.samples.length;
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      samples[i] = input.samples[i] * g;
    }
    return { signal: { samples, sampleRate: input.sampleRate, duration: (n >> 1) / input.sampleRate, complex: input.complex } };
  },
};

registerBlock(gain);
