import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { num } from '../params';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
    const samples = new Float32Array(n);
    if (sigma > 0) {
      const rand = mulberry32(seed);
      for (let i = 0; i < n; i += 2) {
        const u1 = Math.max(rand(), 1e-12);
        const u2 = rand();
        const r = Math.sqrt(-2 * Math.log(u1));
        const angle = 2 * Math.PI * u2;
        samples[i] = sigma * r * Math.cos(angle);
        if (i + 1 < n) samples[i + 1] = sigma * r * Math.sin(angle);
      }
    }
    return { signal: { samples, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } };
  },
};

registerBlock(noiseSource);
