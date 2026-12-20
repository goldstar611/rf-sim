import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal, isComplexSignal } from '../types';
import { num } from '../params';
import { gaussPair, mulberry32 } from '../random';
import { hilbertTransform } from '../hilbert';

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
    const floats = input.samples.length;
    const n = floats >> 1;
    const sigmaDeg = Math.max(0, num(params, 'sigma', 1));
    if (sigmaDeg === 0 || n < 2) {
      return { signal: { samples: new Float32Array(input.samples), sampleRate: input.sampleRate, duration: n / input.sampleRate, complex: input.complex } };
    }
    const seed = Math.round(num(params, 'seed', 1));
    const rand = mulberry32(seed);
    const sigma = (sigmaDeg * Math.PI) / 180;
    const samples = new Float32Array(floats);
    let pair: [number, number] = [0, 0];
    let pairIdx = 2;
    const nextGauss = (): number => {
      if (pairIdx > 1) {
        pair = gaussPair(rand);
        pairIdx = 0;
      }
      return pair[pairIdx++];
    };
    if (isComplexSignal(input)) {
      let meanR = 0;
      let meanI = 0;
      for (let i = 0; i < n; i++) {
        meanR += input.samples[i * 2];
        meanI += input.samples[i * 2 + 1];
      }
      meanR /= n;
      meanI /= n;
      let phi = 0;
      for (let i = 0; i < n; i++) {
        if (i > 0) phi += sigma * nextGauss();
        const c = Math.cos(phi);
        const sn = Math.sin(phi);
        const zr = input.samples[i * 2] - meanR;
        const zi = input.samples[i * 2 + 1] - meanI;
        samples[i * 2] = zr * c - zi * sn + meanR;
        samples[i * 2 + 1] = zr * sn + zi * c + meanI;
      }
      return { signal: { samples, sampleRate: input.sampleRate, duration: n / input.sampleRate, complex: true } };
    }
    const x = new Float32Array(n);
    let mean = 0;
    for (let i = 0; i < n; i++) {
      x[i] = input.samples[i * 2];
      mean += x[i];
    }
    mean /= n;
    const hx = hilbertTransform(x, n);
    let phi = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) phi += sigma * nextGauss();
      const xr = x[i] - mean;
      samples[i * 2] = xr * Math.cos(phi) - hx[i] * Math.sin(phi) + mean;
    }
    return { signal: { samples, sampleRate: input.sampleRate, duration: n / input.sampleRate } };
  },
};

registerBlock(phaseNoise);
