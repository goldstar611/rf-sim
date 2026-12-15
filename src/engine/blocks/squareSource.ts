import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { num } from '../params';

const squareSource: BlockDef = {
  type: 'squareSource',
  label: 'Square Source',
  category: 'source',
  key: 'q',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'frequency', label: 'Freq', kind: 'knob', default: 1000, min: 10, max: 50000, unit: 'Hz', log: true },
    { key: 'amplitude', label: 'Amp', kind: 'knob', default: 1, min: 0, max: 2, step: 0.01, unit: 'V' },
    { key: 'duty', label: 'Duty', kind: 'knob', default: 50, min: 0, max: 100, step: 1, unit: '%' },
    { key: 'phase', label: 'Phase', kind: 'knob', default: 0, min: 0, max: 360, unit: '°' },
  ],
  process(
    _inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    ctx: EngineContext,
  ): Record<string, EdgeSignal> {
    const freq = num(params, 'frequency', 1000);
    const amp = num(params, 'amplitude', 1);
    const dutyPct = num(params, 'duty', 50);
    const phaseDeg = num(params, 'phase', 0);
    const duty = Math.min(1, Math.max(0, dutyPct / 100));
    const n = Math.max(1, Math.round(ctx.sampleRate * ctx.duration));
    const samples = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      let frac = freq * i / ctx.sampleRate + phaseDeg / 360;
      frac -= Math.floor(frac);
      samples[i * 2] = frac < duty ? amp : -amp;
    }
    return { signal: { samples, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } };
  },
};

registerBlock(squareSource);
