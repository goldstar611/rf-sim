import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { num } from '../params';
import { gaussPair, mulberry32 } from '../random';

const noiseSource: BlockDef = {
  type: 'noiseSource',
  label: 'AWGN Source',
  category: 'noise',
  key: 'a',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'sigma', label: 'Sigma', kind: 'knob', default: 0.3, min: 0, max: 2, step: 0.01, unit: 'V' },
    { key: 'seed', label: 'Seed', kind: 'number', default: 1, min: 0, step: 1 },
  ],
  process(
    _inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    ctx: EngineContext,
  ): Record<string, EdgeSignal> {
    const sigma = Math.max(0, num(params, 'sigma', 0.3));
    const seed = Math.round(num(params, 'seed', 1));
    const n = Math.max(1, Math.round(ctx.sampleRate * ctx.duration));
    const samples = new Float32Array(n * 2);
    if (sigma > 0) {
      const rand = mulberry32(seed);
      for (let p = 0; p < Math.ceil(n / 2); p++) {
        const [g0, g1] = gaussPair(rand);
        samples[p * 4] = sigma * g0;
        if (p * 4 + 2 < n * 2) samples[p * 4 + 2] = sigma * g1;
      }
    }
    return { signal: { samples, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } };
  },
};

registerBlock(noiseSource);
