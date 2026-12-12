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

const fft: BlockDef = {
  type: 'fft',
  label: 'FFT',
  category: 'utility',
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
        { value: 'rectangular', label: 'None' },
        { value: 'hann', label: 'Hann' },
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
    const windowed = params.window === 'hann';
    const reim = new Float32Array(size * 2);
    const samples = sig.samples;
    const n = Math.min(size, samples.length);
    let gain = 1;
    if (windowed && n > 1) {
      const w = hannWindow(n);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        reim[i * 2] = samples[i] * w[i];
        sum += w[i];
      }
      gain = sum / n;
      for (let i = 0; i < n; i++) reim[i * 2] /= gain;
    } else {
      for (let i = 0; i < n; i++) reim[i * 2] = samples[i];
    }
    fftInPlace(reim, -1);
    return { spectrum: { bins: reim, fftSize: size, sampleRate: sig.sampleRate } };
  },
};

registerBlock(fft);