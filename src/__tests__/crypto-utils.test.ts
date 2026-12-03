import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';

vi.mock('../utils/logger.js', () => ({ default: { error: vi.fn(), warn: vi.fn() } }));
let persisted: CryptoKey | undefined;
let failPersistence: boolean;
let additions: number;

beforeEach(() => {
    vi.resetModules();
    persisted = undefined; failPersistence = false; additions = 0;
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('chrome', { storage: { local: { get: (_keys: any, callback: any) => callback({}) } } });
    vi.stubGlobal('indexedDB', { open: () => {
        const request: any = { result: {
            close: vi.fn(),
            transaction: () => {
                const tx: any = { error: new Error('Keystore write denied'), objectStore: () => ({
                    get: () => {
                        const read: any = {};
                        setTimeout(() => {
                            read.result = persisted; read.onsuccess();
                            queueMicrotask(() => failPersistence ? tx.onabort() : tx.oncomplete());
                        }, 0);
                        return read;
                    },
                    add: (key: CryptoKey) => { additions++; if (!failPersistence) persisted = key; },
                }) };
                return tx;
            },
        } };
        queueMicrotask(() => request.onsuccess());
        return request;
    } });
});
afterEach(() => vi.unstubAllGlobals());

it('requires durable key storage and retries after a failed keystore transaction', async () => {
    const cryptoUtils = await import('../utils/crypto-utils');
    failPersistence = true;
    await expect(cryptoUtils.encryptToken('secret')).rejects.toThrow('Keystore write denied');
    expect(persisted).toBeUndefined();
    failPersistence = false;
    const encrypted = await cryptoUtils.encryptToken('secret');
    expect(await cryptoUtils.decryptToken(encrypted)).toBe('secret');
    expect(persisted?.extractable).toBe(false);
    expect(JSON.stringify(encrypted)).not.toContain('secret');
});

it('reuses the persisted non-extractable key across contexts without overwriting it', async () => {
    const first = await import('../utils/crypto-utils');
    const values = await Promise.all(Array.from({ length: 10 }, () => first.encryptToken('fixture')));
    expect(additions).toBe(1);
    const original = persisted;
    vi.resetModules();
    const nextContext = await import('../utils/crypto-utils');
    expect(await nextContext.decryptToken(values[0])).toBe('fixture');
    expect(persisted).toBe(original);
    expect(additions).toBe(1);
});
