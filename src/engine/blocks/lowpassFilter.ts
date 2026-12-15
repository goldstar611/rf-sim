import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal } from '../types';
import { num } from '../params';

const MIN_TAPS = 7;
const MAX_TAPS = 127;

function tapsOf(params: Record<string, ParamValue>): number {
  const v = Math.round(num(params, 'taps', 31));
  if (v < MIN_TAPS || v > MAX_TAPS) return 31;
  return v % 2 === 0 ? v + 1 : v;
}

function windowOf(params: Record<string, ParamValue>, n: number): Float32Array {
  const kind = params.window;
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / (n - 1);
    if (kind === 'blackmanHarris') {
      w[i] = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
    } else if (kind === 'hann') {
      w[i] = 0.5 * (1 - Math.cos(t));
    } else {
      w[i] = 1;
    }
  }
  return w;
}

function designTaps(cutoff: number, sampleRate: number, taps: number, window: Float32Array): Float32Array {
  const fc = Math.min(Math.max(cutoff / sampleRate, 0.0001), 0.5);
  const m = (taps - 1) / 2;
  const h = new Float32Array(taps);
  let sum = 0;
  for (let k = 0; k < taps; k++) {
    const x = (2 * Math.PI * fc * (k - m));
    h[k] = (2 * fc * (x === 0 ? 1 : Math.sin(x) / x)) * window[k];
    sum += h[k];
  }
  if (sum !== 0) {
    for (let k = 0; k < taps; k++) h[k] /= sum;
  }
  return h;
}

const lowpassFilter: BlockDef = {
  type: 'lowpassFilter',
  label: 'Lowpass Filter',
  category: 'filter',
  key: 'l',
  inputs: [{ key: 'in', label: 'in', domain: 'time' }],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'cutoff', label: 'Cutoff', kind: 'knob', default: 4000, min: 50, max: 25000, step: 10, unit: 'Hz', log: true },
    { key: 'taps', label: 'Taps', kind: 'knob', default: 31, min: MIN_TAPS, max: MAX_TAPS, step: 2, unit: '' },
    {
      key: 'window',
      label: 'Window',
      kind: 'select',
      default: 'hann',
      options: [
        { value: 'rectangular', label: 'Rectangular' },
        { value: 'hann', label: 'Hann' },
        { value: 'blackmanHarris', label: 'Blackman-Harris' },
      ],
    },
  ],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const input = inputs.in;
    if (!input || !isSignal(input)) return {};
    const floats = input.samples.length;
    const n = floats >> 1;
    const cutoff = num(params, 'cutoff', 4000);
    if (cutoff >= input.sampleRate / 2) {
      return { signal: { samples: new Float32Array(input.samples), sampleRate: input.sampleRate, duration: n / input.sampleRate, complex: input.complex } };
    }
    const taps = tapsOf(params);
    const h = designTaps(cutoff, input.sampleRate, taps, windowOf(params, taps));
    const m = (taps - 1) / 2;
    const samples = new Float32Array(floats);
    for (let i = 0; i < n; i++) {
      let accRe = 0;
      let accIm = 0;
      for (let k = 0; k < taps; k++) {
        const j = i + m - k;
        if (j >= 0 && j < n) {
          accRe += h[k] * input.samples[j * 2];
          accIm += h[k] * input.samples[j * 2 + 1];
        }
      }
      samples[i * 2] = accRe;
      samples[i * 2 + 1] = accIm;
    }
    return { signal: { samples, sampleRate: input.sampleRate, duration: n / input.sampleRate, complex: input.complex } };
  },
};

registerBlock(lowpassFilter);
