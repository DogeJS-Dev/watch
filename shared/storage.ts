/** The part of localStorage the apps use. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The browser's localStorage, or null when touching it throws (blocked cookies, sandboxed frames). */
export function browserStorage(probeKey: string): StorageLike | null {
  try {
    const s = globalThis.localStorage;
    s.setItem(probeKey, '1');
    s.removeItem(probeKey);
    return s;
  } catch {
    return null;
  }
}
