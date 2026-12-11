import { registerBlock } from '../registry';
import type { BlockDef, EngineContext, ParamValue, Signal } from '../types';

const resampler: BlockDef = {
  type: 'resampler',
  label: 'Resampler',
  category: 'utility',
  inputs: [{ key: 'signal', label: 'signal' }],
  outputs: [{ key: 'signal', label: 'signal' }],
  params: [],
  process(
    inputs: Record<string, Signal | undefined>,
    _params: Record<string, ParamValue>,
    ctx: EngineContext,
  ): Record<string, Signal | undefined> {
    const sig = inputs.signal;
    if (!sig) return {};
    if (sig.sampleRate === ctx.sampleRate) return { signal: sig };
    const outN = Math.max(1, Math.round(ctx.sampleRate * sig.duration));
    const out = new Float32Array(outN);
    const inN = sig.samples.length;
    const scale = (inN - 1) / Math.max(1, outN - 1);
    for (let j = 0; j < outN; j++) {
      const pos = j * scale;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const a = sig.samples[Math.min(i0, inN - 1)];
      const b = sig.samples[Math.min(i0 + 1, inN - 1)];
      out[j] = a + (b - a) * frac;
    }
    return { signal: { samples: out, sampleRate: ctx.sampleRate, duration: sig.duration } };
  },
};

registerBlock(resampler);
