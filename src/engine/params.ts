import type { ParamValue } from './types';

export function num(params: Record<string, ParamValue>, key: string, fallback: number): number {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
