import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal, isComplexSignal } from '../types';

const add: BlockDef = {
  type: 'add',
  label: 'Add',
  category: 'utility',
  key: 'a',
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
    for (let i = 0; i < n; i++) {
      samples[i] = a.samples[i] + b.samples[i];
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

registerBlock(add);
