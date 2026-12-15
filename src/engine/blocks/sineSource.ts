import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { num } from '../params';

const sineSource: BlockDef = {
  type: 'sineSource',
  label: 'Sine Source',
  category: 'source',
  key: 's',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'frequency', label: 'Freq', kind: 'knob', default: 1000, min: 10, max: 50000, unit: 'Hz', log: true },
    { key: 'amplitude', label: 'Amp', kind: 'knob', default: 1, min: 0, max: 2, step: 0.01, unit: 'V' },
    { key: 'phase', label: 'Phase', kind: 'knob', default: 0, min: 0, max: 360, unit: '°' },
  ],
  process(
    _inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    ctx: EngineContext,
  ): Record<string, EdgeSignal> {
    const freq = num(params, 'frequency', 1000);
    const amp = num(params, 'amplitude', 1);
    const phaseDeg = num(params, 'phase', 0);
    const n = Math.max(1, Math.round(ctx.sampleRate * ctx.duration));
    const samples = new Float32Array(n * 2);
    const w = (2 * Math.PI * freq) / ctx.sampleRate;
    const phase = (phaseDeg * Math.PI) / 180;
    for (let i = 0; i < n; i++) {
      samples[i * 2] = amp * Math.sin(w * i + phase);
    }
    return { signal: { samples, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } };
  },
};

registerBlock(sineSource);