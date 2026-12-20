import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal, isComplexSignal } from '../types';
import { hilbertTransform } from '../hilbert';

const analyticSignal: BlockDef = {
  type: 'analyticSignal',
  label: 'Analytic Signal',
  category: 'utility',
  key: 'h',
  inputs: [{ key: 'in', label: 'in', domain: 'time' }],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    _params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const input = inputs.in;
    if (!input || !isSignal(input)) return {};
    const floats = input.samples.length;
    const n = floats >> 1;
    if (isComplexSignal(input) || n < 2) {
      return {
        signal: {
          samples: new Float32Array(input.samples),
          sampleRate: input.sampleRate,
          duration: n / input.sampleRate,
          complex: isComplexSignal(input),
        },
      };
    }
    let mean = 0;
    for (let i = 0; i < n; i++) mean += input.samples[i * 2];
    mean /= n;
    const xm = new Float32Array(n);
    for (let i = 0; i < n; i++) xm[i] = input.samples[i * 2] - mean;
    const hx = hilbertTransform(xm, n);
    const samples = new Float32Array(floats);
    for (let i = 0; i < n; i++) {
      samples[i * 2] = xm[i] + mean;
      samples[i * 2 + 1] = -hx[i];
    }
    return { signal: { samples, sampleRate: input.sampleRate, duration: n / input.sampleRate, complex: true } };
  },
};

registerBlock(analyticSignal);