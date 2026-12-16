import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { num } from '../params';
import { samplesPerSymbol, symbolStream } from '../digital';

function pskOrder(params: Record<string, ParamValue>): number {
  const v = Number(params.order);
  return v === 2 || v === 4 ? v : 2;
}

const pskSource: BlockDef = {
  type: 'pskSource',
  label: 'PSK Source',
  category: 'modulation',
  key: 'p',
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
      default: '2',
      options: [
        { value: '2', label: '2 (BPSK)' },
        { value: '4', label: '4 (QPSK)' },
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
    const order = pskOrder(params);
    const seedRaw = num(params, 'seed', 1);
    const seed = Number.isInteger(seedRaw) ? seedRaw : 1;
    const bitsPerSymbol = Math.log2(order);
    const spb = samplesPerSymbol(ctx.sampleRate, bitRate, bitsPerSymbol);
    const n = Math.max(1, Math.round(ctx.sampleRate * ctx.duration));
    const symbols = symbolStream(seed, Math.ceil(n / spb), order);
    const samples = new Float32Array(n * 2);
    const w = (2 * Math.PI * fc) / ctx.sampleRate;
    for (let i = 0; i < n; i++) {
      const k = Math.floor(i / spb);
      const phi = (2 * Math.PI * symbols[k]) / order;
      samples[i * 2] = amp * Math.sin(w * (i - k * spb) + phi);
    }
    return { signal: { samples, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } };
  },
};

registerBlock(pskSource);