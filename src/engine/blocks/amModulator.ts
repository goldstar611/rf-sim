import { registerBlock } from '../registry';
import type { BlockDef, EdgeSignal, EngineContext, ParamValue } from '../types';
import { isSpectrum } from '../types';
import { num } from '../params';

const amModulator: BlockDef = {
  type: 'amModulator',
  label: 'AM Modulator',
  category: 'modulation',
  key: 'a',
  inputs: [
    { key: 'carrier', label: 'carrier', domain: 'time' },
    { key: 'message', label: 'message', domain: 'time' },
  ],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [
    { key: 'modulationIndex', label: 'Mod index', kind: 'knob', default: 0.8, min: 0, max: 1.5, step: 0.01 },
    { key: 'peakNormalize', label: 'Normalize message', kind: 'checkbox', default: false },
    { key: 'suppressedCarrier', label: 'Suppress carrier', kind: 'checkbox', default: false },
  ],
  process(
    inputs: Record<string, EdgeSignal | undefined>,
    params: Record<string, ParamValue>,
    _ctx: EngineContext,
  ): Record<string, EdgeSignal> {
    const carrier = inputs.carrier;
    const message = inputs.message;
    if (!carrier || !message || isSpectrum(carrier) || isSpectrum(message)) return {};
    const mu = num(params, 'modulationIndex', 0.8);
    const normalize = params.peakNormalize === true;
    const suppressed = params.suppressedCarrier === true;

    const n = Math.min(carrier.samples.length, message.samples.length);
    let norm = 1;
    if (normalize) {
      let peak = 0;
      for (let i = 0; i < n; i++) {
        const a = Math.abs(message.samples[i]);
        if (a > peak) peak = a;
      }
      norm = peak > 0 ? peak : 1;
    }

    const samples = new Float32Array(n);
    if (suppressed) {
      for (let i = 0; i < n; i++) {
        samples[i] = carrier.samples[i] * ((mu * message.samples[i]) / norm);
      }
    } else {
      for (let i = 0; i < n; i++) {
        samples[i] = carrier.samples[i] * (1 + (mu * message.samples[i]) / norm);
      }
    }
    return { signal: { samples, sampleRate: carrier.sampleRate, duration: n / carrier.sampleRate } };
  },
};

registerBlock(amModulator);