import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callbackStorage } from './storage-mock';

const sessionStore: Record<string, unknown> = {};
const localStore: Record<string, unknown> = {};

const chromeMock = {
  storage: {
    session: callbackStorage(sessionStore),
    local: callbackStorage(localStore),
  },
  runtime: { lastError: undefined as { message: string } | undefined },
};
vi.stubGlobal('chrome', chromeMock);

import {
  consumePkceTransaction,
  loadPkceTransaction,
  MAX_PKCE_TRANSACTIONS,
  PKCE_KEY_PREFIX,
  PKCE_TTL_MS,
  storePkceTransaction,
} from '../lib/pkce';

const verifierA = 'a'.repeat(64);
const verifierB = 'b'.repeat(64);

beforeEach(() => {
  for (const store of [sessionStore, localStore]) {
    for (const key of Object.keys(store)) delete store[key];
  }
  vi.clearAllMocks();
});

describe('PKCE transaction storage', () => {
  it('uses Firefox promise storage instead of the MV2 callback namespace', async () => {
    const callbacks = callbackStorage({});
    const firefoxArea = {
      get: (keys: string | string[] | null) => new Promise(resolve => callbacks.get(keys, resolve)),
      set: (values: Record<string, unknown>) => new Promise<void>(resolve => callbacks.set(values, resolve)),
      remove: (keys: string | string[]) => new Promise<void>(resolve => callbacks.remove(keys, resolve)),
    };
    vi.stubGlobal('browser', { storage: { local: firefoxArea } });
    try {
      await storePkceTransaction('firefox-state', verifierA, 1000);
      await expect(loadPkceTransaction('firefox-state', 2000)).resolves.toBe(verifierA);
      expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('browser', undefined);
    }
  });

  it('keeps simultaneous OAuth transactions independent', async () => {
    await Promise.all([
      storePkceTransaction('state-a', verifierA, 1000),
      storePkceTransaction('state-b', verifierB, 1000),
    ]);

    await expect(loadPkceTransaction('state-a', 2000)).resolves.toBe(verifierA);
    await expect(loadPkceTransaction('state-b', 2000)).resolves.toBe(verifierB);
  });

  it('consumes only the callback transaction that completed', async () => {
    await storePkceTransaction('state-a', verifierA, 1000);
    await storePkceTransaction('state-b', verifierB, 1000);
    await consumePkceTransaction('state-a');

    await expect(loadPkceTransaction('state-a', 2000)).resolves.toBeNull();
    await expect(loadPkceTransaction('state-b', 2000)).resolves.toBe(verifierB);
  });

  it('uses local storage when the browser rejects the session write', async () => {
    chromeMock.storage.session.set.mockImplementationOnce((_values, callback) => {
      chromeMock.runtime.lastError = { message: 'Storage access denied' };
      callback?.();
      chromeMock.runtime.lastError = undefined;
    });

    await storePkceTransaction('state-a', verifierA, 1000);

    expect(sessionStore).toEqual({});
    await expect(loadPkceTransaction('state-a', 2000)).resolves.toBe(verifierA);
  });

  it('removes expired verifier material fail-closed', async () => {
    const key = `${PKCE_KEY_PREFIX}expired`;
    sessionStore[key] = { verifier: verifierA, created_at: 1000 };
    localStore[key] = { verifier: verifierA, created_at: 1000 };

    await expect(loadPkceTransaction('expired', 1001 + PKCE_TTL_MS)).resolves.toBeNull();
    expect(sessionStore[key]).toBeUndefined();
    expect(localStore[key]).toBeUndefined();
  });

  it('bounds abandoned OAuth transactions deterministically', async () => {
    for (let index = 0; index < MAX_PKCE_TRANSACTIONS + 2; index += 1) {
      await storePkceTransaction(`state-${index}`, verifierA, 1000 + index);
    }
    const transactionKeys = Object.keys(localStore)
      .filter((key) => key.startsWith(PKCE_KEY_PREFIX));
    expect(transactionKeys).toHaveLength(MAX_PKCE_TRANSACTIONS);
    expect(transactionKeys).not.toContain(`${PKCE_KEY_PREFIX}state-0`);
    expect(transactionKeys).not.toContain(`${PKCE_KEY_PREFIX}state-1`);
  });
});
