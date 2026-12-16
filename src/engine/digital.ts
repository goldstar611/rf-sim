import { mulberry32 } from './random';

export function symbolStream(seed: number, count: number, levels: number): Uint8Array {
  const rand = mulberry32(seed);
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) out[i] = Math.floor(rand() * levels);
  return out;
}

export function samplesPerSymbol(sampleRate: number, bitRate: number, bitsPerSymbol: number): number {
  return Math.max(1, Math.round((sampleRate * bitsPerSymbol) / bitRate));
}