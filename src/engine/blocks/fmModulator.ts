import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal, isComplexSignal } from '../types';
import { num } from '../params';

function estimateTone(samples: Float32Array, n: number, sampleRate: number): { freq: number; amp: number; phase: number } {
  const re = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = samples[i * 2];
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += re[i] * re[i];
  const amp = n > 0 ? Math.SQRT2 * Math.sqrt(sumSq / n) : 0;
  if (amp <= 0 || n < 2) return { freq: 0, amp, phase: 0 };
  let crossings = 0;
  for (let i = 1; i < n; i++) {
    const prev = re[i - 1];
    const cur = re[i];
    if ((prev <= 0 && cur > 0) || (prev >= 0 && cur < 0)) crossings++;
  }
  const wrapPrev = re[n - 1];
  const wrapCur = re[0];
  if ((wrapPrev <= 0 && wrapCur > 0) || (wrapPrev >= 0 && wrapCur < 0)) crossings++;
  const freq = crossings / (2 * (n / sampleRate));
  const w = (2 * Math.PI * freq) / sampleRate;
  const y = re[0] * Math.sin(w);
  const x = re[1] - re[0] * Math.cos(w);
  return { freq, amp, phase: Math.atan2(y, x) };
}

const fmModulator: BlockDef = {
  type: 'fmModulator',
  label: 'FM Modulator',
  category: 'modulation',
  key: 'm',
  inputs: [
    { key: 'carrier', label: 'carrier', domain: 'time' },
    { key: 'message', label: 'message', domain: 'time' },
  ],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'deviation', label: 'Deviation', kind: 'knob', default: 5000, min: 0, max: 25000, step: 10, unit: 'Hz' },
  ],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal> {
    const carrier = inputs.carrier;
    const message = inputs.message;
    if (!carrier || !message || !isSignal(carrier) || !isSignal(message)) return {};
    const kf = Math.max(0, num(params, 'deviation', 5000));

    const n = Math.min(carrier.samples.length, message.samples.length);
    const ns = n >> 1;
    const h = 1 / carrier.sampleRate;
    const { freq, amp, phase } = estimateTone(carrier.samples, ns, carrier.sampleRate);

    const samples = new Float32Array(n);
    let integral = 0;
    if (isComplexSignal(carrier)) {
      for (let i = 0; i < ns; i++) {
        if (i > 0) integral += (h * (message.samples[(i - 1) * 2] + message.samples[i * 2])) / 2;
        const theta = 2 * Math.PI * freq * i * h + phase + 2 * Math.PI * kf * integral - Math.PI / 2;
        samples[i * 2] = amp * Math.cos(theta);
        samples[i * 2 + 1] = amp * Math.sin(theta);
      }
      return { signal: { samples, sampleRate: carrier.sampleRate, duration: ns / carrier.sampleRate, complex: true } };
    }
    for (let i = 0; i < ns; i++) {
      if (i > 0) integral += (h * (message.samples[(i - 1) * 2] + message.samples[i * 2])) / 2;
      samples[i * 2] = amp * Math.sin(2 * Math.PI * freq * i * h + phase + 2 * Math.PI * kf * integral);
    }
    return { signal: { samples, sampleRate: carrier.sampleRate, duration: ns / carrier.sampleRate } };
  },
};

registerBlock(fmModulator);
