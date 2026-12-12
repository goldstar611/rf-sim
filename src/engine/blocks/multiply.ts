import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSpectrum } from '../types';

const multiply: BlockDef = {
  type: 'multiply',
  label: 'Multiply',
  category: 'utility',
  key: 'm',
  inputs: [
    { key: 'a', label: 'in A', domain: 'time' },
    { key: 'b', label: 'in B', domain: 'time' },
  ],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    _params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const a = inputs.a;
    const b = inputs.b;
    if (!a || !b || isSpectrum(a) || isSpectrum(b)) return {};
    const n = Math.min(a.samples.length, b.samples.length);
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      samples[i] = a.samples[i] * b.samples[i];
    }
    return { signal: { samples, sampleRate: a.sampleRate, duration: n / a.sampleRate } };
  },
};

registerBlock(multiply);
