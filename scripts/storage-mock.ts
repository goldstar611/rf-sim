const storageMap = new Map<string, string>();

const stub = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageMap.set(key, value);
  },
  removeItem: (key: string) => {
    storageMap.delete(key);
  },
  clear: () => {
    storageMap.clear();
  },
};

(globalThis as unknown as { localStorage: unknown }).localStorage = stub;

export function storedRaw(): string | null {
  return storageMap.get('web-rf-sim.graph') ?? null;
}

export function storedDoc(): Record<string, unknown> | null {
  const raw = storedRaw();
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
}

export function clearStorage(): void {
  storageMap.clear();
}
