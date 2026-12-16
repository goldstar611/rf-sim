import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { num } from '../params';
import { samplesPerSymbol, symbolStream } from '../digital';

function qamOrder(params: Record<string, ParamValue>): number {
  const v = Number(params.order);
  return v === 4 || v === 16 ? v : 4;
}

const qamSource: BlockDef = {
  type: 'qamSource',
  label: 'QAM Source',
  category: 'modulation',
  key: 'q',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'bitRate', label: 'Bit Rate', kind: 'knob', default: 1000, min: 10, max: 50000, unit: 'Hz', log: true },
    { key: 'amplitude', label: 'Amp', kind: 'knob', default: 1, min: 0, max: 2, step: 0.01, unit: 'V' },
    { key: 'carrierFreq', label: 'Carrier', kind: 'knob', default: 5000, min: 10, max: 50000, unit: 'Hz', log: true },
    {
      key: 'order',
      label: 'Order',
      kind: 'select',
      default: '4',
      options: [
        { value: '4', label: '4 (QPSK)' },
        { value: '16', label: '16' },
      ],
    },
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
    const order = qamOrder(params);
    const seedRaw = num(params, 'seed', 1);
    const seed = Number.isInteger(seedRaw) ? seedRaw : 1;
    const bitsPerSymbol = Math.log2(order);
    const spb = samplesPerSymbol(ctx.sampleRate, bitRate, bitsPerSymbol);
    const n = Math.max(1, Math.round(ctx.sampleRate * ctx.duration));
    const symbols = symbolStream(seed, Math.ceil(n / spb), order);
    const pts = new Float64Array(order * 2);
    for (let v = 0; v < order; v++) {
      const dI = order === 4 ? (v >> 1) * 3 : v >> 2;
      const dQ = order === 4 ? (v & 1) * 3 : v & 3;
      pts[v * 2] = (2 * dI - 3) / 3 / Math.SQRT2;
      pts[v * 2 + 1] = (2 * dQ - 3) / 3 / Math.SQRT2;
    }
    const samples = new Float32Array(n * 2);
    const w = (2 * Math.PI * fc) / ctx.sampleRate;
    for (let i = 0; i < n; i++) {
      const k = Math.floor(i / spb);
      const I = pts[symbols[k] * 2];
      const Q = pts[symbols[k] * 2 + 1];
      samples[i * 2] = amp * (I * Math.cos(w * i) - Q * Math.sin(w * i));
    }
    return { signal: { samples, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } };
  },
};

registerBlock(qamSource);