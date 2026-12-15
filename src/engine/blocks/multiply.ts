import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal, isComplexSignal } from '../types';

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
    if (!a || !b || !isSignal(a) || !isSignal(b)) return {};
    const n = Math.min(a.samples.length, b.samples.length);
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i += 2) {
      const ar = a.samples[i];
      const ai = a.samples[i + 1];
      const br = b.samples[i];
      const bi = b.samples[i + 1];
      samples[i] = ar * br - ai * bi;
      samples[i + 1] = ar * bi + ai * br;
    }
    return {
      signal: {
        samples,
        sampleRate: a.sampleRate,
        duration: (n >> 1) / a.sampleRate,
        complex: isComplexSignal(a) || isComplexSignal(b) ? true : undefined,
      },
    };
  },
};

registerBlock(multiply);
