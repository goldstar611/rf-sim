import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSpectrum } from '../types';
import { fftInPlace } from '../fft';

const ifft: BlockDef = {
  type: 'ifft',
  label: 'IFFT',
  category: 'utility',
  key: 'i',
  inputs: [{ key: 'spectrum', label: 'spectrum', domain: 'freq' }],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    _params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const spec = inputs.spectrum;
    if (!spec || !isSpectrum(spec)) return {};
    const n = spec.fftSize;
    const reim = Float32Array.from(spec.bins);
    fftInPlace(reim, 1);
    const samples = new Float32Array(n * 2);
    const scale = 1 / n;
    for (let i = 0; i < n * 2; i++) samples[i] = reim[i] * scale;
    return { signal: { samples, sampleRate: spec.sampleRate, duration: n / spec.sampleRate, complex: spec.complex } };
  },
};

registerBlock(ifft);