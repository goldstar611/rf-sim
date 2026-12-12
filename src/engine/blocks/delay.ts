import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSpectrum } from '../types';
import { num } from '../params';

const delay: BlockDef = {
  type: 'delay',
  label: 'Delay',
  category: 'channel',
  key: 'd',
  inputs: [{ key: 'in', label: 'in', domain: 'time' }],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'delay', label: 'Delay', kind: 'knob', default: 1, min: 0, max: 50, step: 0.1, unit: 'ms' },
  ],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const input = inputs.in;
    if (!input || isSpectrum(input)) return {};
    const n = input.samples.length;
    const delayMs = num(params, 'delay', 1);
    const d = Math.round((delayMs / 1000) * input.sampleRate);
    if (d <= 0) {
      return { signal: { samples: new Float32Array(input.samples), sampleRate: input.sampleRate, duration: n / input.sampleRate } };
    }
    const samples = new Float32Array(n);
    for (let i = d; i < n; i++) {
      samples[i] = input.samples[i - d];
    }
    return { signal: { samples, sampleRate: input.sampleRate, duration: n / input.sampleRate } };
  },
};

registerBlock(delay);
