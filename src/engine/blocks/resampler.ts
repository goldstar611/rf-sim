import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal } from '../types';

const resampler: BlockDef = {
  type: 'resampler',
  label: 'Resampler',
  category: 'utility',
  key: 'r',
  inputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    _params: Record<string, ParamValue>,
    ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const sig = inputs.signal;
    if (!sig || !isSignal(sig)) return {};
    if (sig.sampleRate === ctx.sampleRate) return { signal: sig };
    const outN = Math.max(1, Math.round(ctx.sampleRate * sig.duration));
    const out = new Float32Array(outN * 2);
    const inN = sig.samples.length >> 1;
    const scale = (inN - 1) / Math.max(1, outN - 1);
    for (let j = 0; j < outN; j++) {
      const pos = j * scale;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const ai = Math.min(i0, inN - 1) * 2;
      const bi = Math.min(i0 + 1, inN - 1) * 2;
      out[j * 2] = sig.samples[ai] + (sig.samples[bi] - sig.samples[ai]) * frac;
      out[j * 2 + 1] = sig.samples[ai + 1] + (sig.samples[bi + 1] - sig.samples[ai + 1]) * frac;
    }
    return { signal: { samples: out, sampleRate: ctx.sampleRate, duration: outN / ctx.sampleRate, complex: sig.complex } };
  },
};

registerBlock(resampler);
