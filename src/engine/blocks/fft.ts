import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSpectrum } from '../types';
import { fftInPlace } from '../fft';

const MIN_SIZE = 256;
const MAX_SIZE = 8192;
const DEFAULT_SIZE = 1024;

function fftSize(params: Record<string, ParamValue>): number {
  const v = Number(params.size);
  if (!Number.isInteger(v) || v < MIN_SIZE || v > MAX_SIZE) return DEFAULT_SIZE;
  if ((v & (v - 1)) !== 0) return DEFAULT_SIZE;
  return v;
}

function hannWindow(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  return w;
}

function blackmanHarrisWindow(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / (n - 1);
    w[i] =
      0.35875 -
      0.48829 * Math.cos(t) +
      0.14128 * Math.cos(2 * t) -
      0.01168 * Math.cos(3 * t);
  }
  return w;
}

function windowSamples(kind: ParamValue, n: number): Float32Array | undefined {
  if (n <= 1) return undefined;
  if (kind === 'hann') return hannWindow(n);
  if (kind === 'blackmanHarris') return blackmanHarrisWindow(n);
  return undefined;
}

const fft: BlockDef = {
  type: 'fft',
  label: 'FFT',
  category: 'utility',
  key: 'f',
  inputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  outputs: [{ key: 'spectrum', label: 'spectrum', domain: 'freq' }],
  params: [
    {
      key: 'size',
      label: 'Size',
      kind: 'select',
      default: String(DEFAULT_SIZE),
      options: [256, 512, 1024, 2048, 4096, 8192].map((n) => ({
        value: String(n),
        label: String(n),
      })),
    },
    {
      key: 'window',
      label: 'Window',
      kind: 'select',
      default: 'rectangular',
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
    const sig = inputs.signal;
    if (!sig || isSpectrum(sig)) return {};
    const size = fftSize(params);
    const reim = new Float32Array(size * 2);
    const samples = sig.samples;
    const n = Math.min(size, samples.length);
    const w = windowSamples(params.window, n);
    if (w) {
      let sum = 0;
      for (let i = 0; i < n; i++) {
        reim[i * 2] = samples[i] * w[i];
        sum += w[i];
      }
      const gain = sum / n;
      for (let i = 0; i < n; i++) reim[i * 2] /= gain;
    } else {
      for (let i = 0; i < n; i++) reim[i * 2] = samples[i];
    }
    fftInPlace(reim, -1);
    return { spectrum: { bins: reim, fftSize: size, sampleRate: sig.sampleRate } };
  },
};

registerBlock(fft);