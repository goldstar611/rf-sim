import { fftInPlace } from '../fft';
import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal } from '../types';
import { normalizedWindowSamples } from '../windows';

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
    const nSamples = samples.length >> 1;
    const frameCount =
      nSamples < size ? 1 : Math.floor((nSamples - size) / hop) + 1;
    const win = normalizedWindowSamples(params.window, Math.min(size, nSamples));
    const frames: Float32Array[] = [];
    for (let f = 0; f < frameCount; f++) {
      const start = f * hop;
      const reim = new Float32Array(size * 2);
      const n = Math.min(size, nSamples - start);
      if (win) {
        for (let i = 0; i < n; i++) {
          reim[i * 2] = samples[(start + i) * 2] * win[i];
          reim[i * 2 + 1] = samples[(start + i) * 2 + 1] * win[i];
        }
      } else {
        for (let i = 0; i < n * 2; i++) reim[i] = samples[start * 2 + i];
      }
      fftInPlace(reim, -1);
      frames.push(reim);
    }
    return {
      spectrogram: { frames, fftSize: size, sampleRate: sig.sampleRate, hopSize: hop, complex: sig.complex },
    };
  },
};

registerBlock(stft);
