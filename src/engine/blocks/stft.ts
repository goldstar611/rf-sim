import { fftInPlace } from '../fft';
import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal } from '../types';
import { windowSamples } from '../windows';

const MIN_SIZE = 256;
const MAX_SIZE = 8192;
const DEFAULT_SIZE = 256;

function fftSize(params: Record<string, ParamValue>): number {
  const v = Number(params.size);
  if (!Number.isInteger(v) || v < MIN_SIZE || v > MAX_SIZE) return DEFAULT_SIZE;
  if ((v & (v - 1)) !== 0) return DEFAULT_SIZE;
  return v;
}

function hopDivisor(params: Record<string, ParamValue>): number {
  const v = Number(params.hop);
  return v === 2 || v === 4 || v === 8 ? v : 4;
}

const stft: BlockDef = {
  type: 'stft',
  label: 'STFT',
  category: 'utility',
  key: 't',
  inputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  outputs: [{ key: 'spectrogram', label: 'spectrogram', domain: 'spectrogram' }],
  params: [
    {
      key: 'size',
      label: 'Size',
      kind: 'select',
      default: String(DEFAULT_SIZE),
      options: [256, 512, 1024, 2048, 4096, 8192].map((n) => ({ value: String(n), label: String(n) })),
    },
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
    {
      key: 'hop',
      label: 'Hop',
      kind: 'select',
      default: '4',
      options: [
        { value: '2', label: '1/2' },
        { value: '4', label: '1/4' },
        { value: '8', label: '1/8' },
      ],
    },
  ],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const sig = inputs.signal;
    if (!sig || !isSignal(sig) || sig.samples.length === 0) return {};
    const size = fftSize(params);
    const hop = Math.max(1, Math.floor(size / hopDivisor(params)));
    const samples = sig.samples;
    const frameCount =
      samples.length < size ? 1 : Math.floor((samples.length - size) / hop) + 1;
    const frames: Float32Array[] = [];
    for (let f = 0; f < frameCount; f++) {
      const start = f * hop;
      const reim = new Float32Array(size * 2);
      const n = Math.min(size, samples.length - start);
      const w = windowSamples(params.window, n);
      if (w) {
        let sum = 0;
        for (let i = 0; i < n; i++) {
          reim[i * 2] = samples[start + i] * w[i];
          sum += w[i];
        }
        const gain = sum / n;
        for (let i = 0; i < n; i++) reim[i * 2] /= gain;
      } else {
        for (let i = 0; i < n; i++) reim[i * 2] = samples[start + i];
      }
      fftInPlace(reim, -1);
      frames.push(reim);
    }
    return {
      spectrogram: { frames, fftSize: size, sampleRate: sig.sampleRate, hopSize: hop },
    };
  },
};

registerBlock(stft);
