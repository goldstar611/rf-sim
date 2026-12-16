import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { num } from '../params';
import { samplesPerSymbol, symbolStream } from '../digital';

const fskSource: BlockDef = {
  type: 'fskSource',
  label: 'FSK Source',
  category: 'modulation',
  key: 'f',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'bitRate', label: 'Bit Rate', kind: 'knob', default: 1000, min: 10, max: 50000, unit: 'Hz', log: true },
    { key: 'amplitude', label: 'Amp', kind: 'knob', default: 1, min: 0, max: 2, step: 0.01, unit: 'V' },
    { key: 'carrierFreq', label: 'Carrier', kind: 'knob', default: 5000, min: 10, max: 50000, unit: 'Hz', log: true },
    { key: 'spacing', label: 'Spacing', kind: 'knob', default: 2000, min: 100, max: 20000, step: 10, unit: 'Hz' },
    { key: 'seed', label: 'Seed', kind: 'number', default: 1, min: 0, step: 1 },
  ],
  process(
    _inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    ctx: EngineContext,
  ): Record<string, EdgeSignal> {
    const br = num(params, 'bitRate', 1000);
    const bitRate = br > 0 ? br : 1000;
    const amp = Math.max(0, num(params, 'amplitude', 1));
    const fc = num(params, 'carrierFreq', 5000);
    const sp = num(params, 'spacing', 2000);
    const spacing = sp > 0 ? sp : 2000;
    const seedRaw = num(params, 'seed', 1);
    const seed = Number.isInteger(seedRaw) ? seedRaw : 1;
    const spb = samplesPerSymbol(ctx.sampleRate, bitRate, 1);
    const n = Math.max(1, Math.round(ctx.sampleRate * ctx.duration));
    const symbols = symbolStream(seed, Math.ceil(n / spb), 2);
    const fLow = Math.max(0, fc - spacing / 2);
    const fHigh = fc + spacing / 2;
    const wLow = (2 * Math.PI * fLow) / ctx.sampleRate;
    const wHigh = (2 * Math.PI * fHigh) / ctx.sampleRate;
    const samples = new Float32Array(n * 2);
    let phi = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) phi += symbols[Math.floor(i / spb)] === 1 ? wHigh : wLow;
      samples[i * 2] = amp * Math.sin(phi);
    }
    return { signal: { samples, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } };
  },
};

registerBlock(fskSource);