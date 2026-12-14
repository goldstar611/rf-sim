import type { ParamValue } from './types';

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

export function windowSamples(kind: ParamValue, n: number): Float32Array | undefined {
  if (n <= 1) return undefined;
  if (kind === 'hann') return hannWindow(n);
  if (kind === 'blackmanHarris') return blackmanHarrisWindow(n);
  return undefined;
}

export function normalizedWindowSamples(kind: ParamValue, n: number): Float32Array | undefined {
  const w = windowSamples(kind, n);
  if (!w || n < 3) return undefined;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += w[i];
  const scale = n / sum;
  for (let i = 0; i < n; i++) w[i] *= scale;
  return w;
}
