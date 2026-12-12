import type { BlockDef, ParamValue } from './types';

const registry = new Map<string, BlockDef>();

export function registerBlock(def: BlockDef): void {
  if (registry.has(def.type)) {
    throw new Error(`Block type already registered: ${def.type}`);
  }
  if (def.key !== undefined) {
    const clash = [...registry.values()].find(
      (b) => b.category === def.category && b.key === def.key,
    );
    if (clash) {
      throw new Error(`Chord key '${def.key}' already used in category '${def.category}' by ${clash.type}`);
    }
  }
  registry.set(def.type, def);
}

export function getBlock(type: string): BlockDef | undefined {
  return registry.get(type);
}

export function listBlocks(): BlockDef[] {
  return [...registry.values()];
}

export function defaultParams(type: string): Record<string, ParamValue> {
  const def = registry.get(type);
  if (!def) return {};
  const params: Record<string, ParamValue> = {};
  for (const p of def.params) {
    params[p.key] = p.default;
  }
  return params;
}