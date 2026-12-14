import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSignal } from '../types';
import { num } from '../params';

function estimateTone(samples: Float32Array, n: number, sampleRate: number): { freq: number; amp: number; phase: number } {
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += samples[i] * samples[i];
  const amp = n > 0 ? Math.SQRT2 * Math.sqrt(sumSq / n) : 0;
  if (amp <= 0 || n < 2) return { freq: 0, amp, phase: 0 };
  let crossings = 0;
  for (let i = 1; i < n; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    if ((prev <= 0 && cur > 0) || (prev >= 0 && cur < 0)) crossings++;
  }
  const wrapPrev = samples[n - 1];
  const wrapCur = samples[0];
  if ((wrapPrev <= 0 && wrapCur > 0) || (wrapPrev >= 0 && wrapCur < 0)) crossings++;
  const freq = crossings / (2 * (n / sampleRate));
  const w = (2 * Math.PI * freq) / sampleRate;
  const y = samples[0] * Math.sin(w);
  const x = samples[1] - samples[0] * Math.cos(w);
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
    const kf = num(params, 'deviation', 5000);

    const n = Math.min(carrier.samples.length, message.samples.length);
    const h = 1 / carrier.sampleRate;
    const { freq, amp, phase } = estimateTone(carrier.samples, n, carrier.sampleRate);

    const samples = new Float32Array(n);
    let integral = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) integral += (h * (message.samples[i - 1] + message.samples[i])) / 2;
      samples[i] = amp * Math.sin(2 * Math.PI * freq * i * h + phase + 2 * Math.PI * kf * integral);
    }
    return { signal: { samples, sampleRate: carrier.sampleRate, duration: n / carrier.sampleRate } };
  },
};

registerBlock(fmModulator);
