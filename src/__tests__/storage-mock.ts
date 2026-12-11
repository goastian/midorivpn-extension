import { vi } from 'vitest';

export function callbackStorage(store: Record<string, unknown>) {
  return {
    get: vi.fn((requested: string | string[] | null, callback?: (value: Record<string, unknown>) => void) => {
      queueMicrotask(() => {
        const keys = requested === null ? Object.keys(store) : [requested].flat();
        callback?.(Object.fromEntries(keys.filter(key => key in store).map(key => [key, store[key]])));
      });
    }),
    set: vi.fn((values: Record<string, unknown>, callback?: () => void) => {
      queueMicrotask(() => {
        Object.assign(store, values);
        callback?.();
      });
    }),
    remove: vi.fn((requested: string | string[], callback?: () => void) => {
      queueMicrotask(() => {
        for (const key of [requested].flat()) delete store[key];
        callback?.();
      });
    }),
  };
}
