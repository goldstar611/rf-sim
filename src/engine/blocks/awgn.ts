import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal } from '../types';
import { num } from '../params';
import { gaussPair, mulberry32 } from '../random';

const awgn: BlockDef = {
  type: 'awgn',
  label: 'AWGN Channel',
  category: 'channel',
  key: 'a',
  inputs: [{ key: 'in', label: 'in', domain: 'time' }],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'sigma', label: 'Sigma', kind: 'knob', default: 0.3, min: 0, max: 2, step: 0.01, unit: 'V' },
    { key: 'seed', label: 'Seed', kind: 'number', default: 1, min: 0, step: 1 },
  ],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const input = inputs.in;
    if (!input || !isSignal(input)) return {};
    const n = input.samples.length;
    const sigma = Math.max(0, num(params, 'sigma', 0.3));
    if (sigma === 0) {
      return { signal: { samples: new Float32Array(input.samples), sampleRate: input.sampleRate, duration: n / input.sampleRate } };
    }
    const seed = Math.round(num(params, 'seed', 1));
    const rand = mulberry32(seed);
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i += 2) {
      const [g0, g1] = gaussPair(rand);
      samples[i] = input.samples[i] + sigma * g0;
      if (i + 1 < n) samples[i + 1] = input.samples[i + 1] + sigma * g1;
    }
    return { signal: { samples, sampleRate: input.sampleRate, duration: n / input.sampleRate } };
  },
};

registerBlock(awgn);
