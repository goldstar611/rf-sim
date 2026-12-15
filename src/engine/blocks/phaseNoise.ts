import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal } from '../types';
import { num } from '../params';
import { gaussPair, mulberry32 } from '../random';

const TAPS = 63;
const HALF = (TAPS - 1) / 2;

function hilbertKernel(): Float64Array {
  const h = new Float64Array(TAPS);
  for (let k = 0; k < TAPS; k++) {
    const t = k - HALF;
    if (t !== 0) {
      h[k] = ((1 - Math.cos(Math.PI * t)) / (Math.PI * t)) * (0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (TAPS - 1)));
    }
  }
  return h;
}

const KERNEL = hilbertKernel();

const phaseNoise: BlockDef = {
  type: 'phaseNoise',
  label: 'Phase Noise',
  category: 'channel',
  key: 'p',
  inputs: [{ key: 'in', label: 'in', domain: 'time' }],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'sigma', label: 'Sigma', kind: 'knob', default: 1, min: 0, max: 45, step: 0.5, unit: '°' },
    { key: 'seed', label: 'Seed', kind: 'number', default: 1, min: 0, step: 1 },
  ],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal | undefined> {
    const input = inputs.in;
    if (!input || !isSignal(input)) return {};
    const n = input.samples.length;
    const sigmaDeg = Math.max(0, num(params, 'sigma', 1));
    if (sigmaDeg === 0 || n < 2) {
      return { signal: { samples: new Float32Array(input.samples), sampleRate: input.sampleRate, duration: n / input.sampleRate } };
    }
    const seed = Math.round(num(params, 'seed', 1));
    const rand = mulberry32(seed);
    const sigma = (sigmaDeg * Math.PI) / 180;
    const x = input.samples;
    let mean = 0;
    for (let i = 0; i < n; i++) mean += x[i];
    mean /= n;
    const hx = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = 0; k < TAPS; k++) {
        let j = i + k - HALF;
        if (j < 0) j = -j;
        if (j >= n) j = 2 * (n - 1) - j;
        acc += KERNEL[k] * x[j];
      }
      hx[i] = acc;
    }
    const samples = new Float32Array(n);
    let phi = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) phi += sigma * gaussPair(rand)[0];
      const xr = x[i] - mean;
      samples[i] = xr * Math.cos(phi) - hx[i] * Math.sin(phi) + mean;
    }
    return { signal: { samples, sampleRate: input.sampleRate, duration: n / input.sampleRate } };
  },
};

registerBlock(phaseNoise);
