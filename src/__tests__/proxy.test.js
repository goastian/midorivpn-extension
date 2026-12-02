import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnectionSnapshot } from '../utils/connection-state';

const mocks = vi.hoisted(() => ({
    firefox: false, listenerRegistered: true, data: {}, settings: {}, level: 'controlled_by_this_extension',
    runtime: {}, settingsError: null, permits: true,
}));
vi.mock('../utils/vars.js', () => ({ get isFirefox() { return mocks.firefox; } }));
vi.mock('../lib/api', () => ({
    ensureValidAccessToken: async () => 'fixture-token', getProxyScopedToken: async () => 'fixture-token',
}));
vi.mock('../utils/permissions.js', () => ({ hasRequiredVpnPermissions: async () => mocks.permits }));
vi.mock('../utils/logger.js', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('webextension-polyfill', () => ({ default: {
    proxy: {
        onRequest: { hasListener: () => mocks.listenerRegistered },
        settings: { get: async () => ({ levelOfControl: 'controllable_by_this_extension', value: { proxyType: 'system' } }) },
    },
    webRequest: { onAuthRequired: { hasListeners: () => true } },
} }));

import { disableProxy, enableProxy, handleProxy } from '../utils/proxy';

const proxy = { host: 'proxy.example', port: 443, scheme: 'https' };
let settingsApi;

beforeEach(() => {
    mocks.firefox = false;
    mocks.listenerRegistered = true;
    mocks.data = { store: createConnectionSnapshot(), server: { active: { id: 'selected' } } };
    mocks.level = 'controlled_by_this_extension';
    mocks.runtime = {};
    mocks.settings = {};
    mocks.settingsError = null;
    mocks.permits = true;
    settingsApi = {
        set: vi.fn((details, callback) => {
            mocks.settings = details.value;
            if (mocks.settingsError) mocks.runtime.lastError = { message: mocks.settingsError };
            callback();
            delete mocks.runtime.lastError;
        }),
        get: vi.fn((_details, callback) => callback({ value: mocks.settings, levelOfControl: mocks.level })),
        clear: vi.fn((_details, callback) => { mocks.level = 'controllable_by_this_extension'; callback(); }),
    };
    vi.stubGlobal('chrome', {
        runtime: mocks.runtime, proxy: { settings: settingsApi },
        webRequest: { onAuthRequired: { hasListeners: () => true } },
        storage: { local: { get: (_keys, callback) => callback(mocks.data) } },
    });
});

describe('proxy configuration evidence', () => {
    it('checks Chromium ownership and actual settings after setting the proxy', async () => {
        expect(await enableProxy(proxy)).toBe(true);
        expect(settingsApi.get).toHaveBeenCalled();
    });

    it('rejects browser API errors rather than accepting the callback', async () => {
        mocks.settingsError = 'Setting denied';
        await expect(enableProxy(proxy)).rejects.toThrow('Setting denied');
    });

    it('rejects configuration controlled by another extension', async () => {
        mocks.level = 'controlled_by_other_extensions';
        expect(await enableProxy(proxy)).toBe(false);
    });

    it('rejects a different effective endpoint or bypass policy', async () => {
        settingsApi.get.mockImplementation((_details, callback) => callback({
            value: { ...mocks.settings, rules: { singleProxy: { ...proxy, host: 'other.example' }, bypassList: [] } },
            levelOfControl: mocks.level,
        }));
        expect(await enableProxy(proxy)).toBe(false);
    });

    it('rejects reordered bypass rules that would proxy explicit control hosts', async () => {
        settingsApi.get.mockImplementation((_details, callback) => callback({
            value: { ...mocks.settings, rules: { ...mocks.settings.rules,
                bypassList: [...mocks.settings.rules.bypassList.slice(1), '<-loopback>'],
            } },
            levelOfControl: mocks.level,
        }));
        expect(await enableProxy(proxy)).toBe(false);
    });

    it('requires the Firefox routing listener and does not use Chromium settings', async () => {
        mocks.firefox = true;
        expect(await enableProxy(proxy)).toBe(true);
        expect(settingsApi.set).not.toHaveBeenCalled();
        mocks.listenerRegistered = false;
        expect(await enableProxy(proxy)).toBe(false);
    });

    it('releases its setting and respects the browser configuration that remains', async () => {
        expect(await disableProxy()).toBe(true);
        expect(settingsApi.clear).toHaveBeenCalledWith({ scope: 'regular' }, expect.any(Function));
        expect(settingsApi.set).not.toHaveBeenCalled();
        settingsApi.clear.mockImplementation((_details, callback) => callback());
        mocks.level = 'controlled_by_this_extension';
        expect(await disableProxy()).toBe(false);
    });
});

describe('Firefox routing uses intent and the applied endpoint', () => {
    it.each(['http', 'https', 'ws', 'wss'])('keeps %s on the applied proxy without a direct fallback', async (protocol) => {
        mocks.data.store = { ...createConnectionSnapshot(), desiredState: 'on', configurationState: 'applied', appliedProxy: proxy };
        expect(await handleProxy({ url: `${protocol}://destination.example/resource` })).toEqual([
            { type: 'https', host: 'proxy.example', port: 443 }, null,
        ]);
    });

    it('does not treat unsupported schemes as permission for direct access', async () => {
        mocks.data.store = { ...createConnectionSnapshot(), desiredState: 'on', configurationState: 'applied', appliedProxy: proxy };
        expect(await handleProxy({ url: 'ftp://destination.example/' })).toEqual([{ type: 'https', host: '127.0.0.1', port: 1 }, null]);
    });
    it('uses direct only for explicit off intent', async () => {
        expect(await handleProxy({ url: 'https://destination.example/' })).toEqual({ type: 'direct' });
    });

    it('keeps a migrated on request from becoming direct without applied configuration', async () => {
        mocks.data.store = { state: true };
        expect(await handleProxy({ url: 'https://destination.example/' })).toEqual([{ type: 'https', host: '127.0.0.1', port: 1 }, null]);
    });

    it('routes through the applied endpoint rather than an unapplied selection', async () => {
        mocks.data.store = { ...createConnectionSnapshot(), desiredState: 'on', configurationState: 'applied', appliedProxy: proxy };
        mocks.data.server.active = { endpoint: 'different.example', proxy_port: 8888 };
        expect(await handleProxy({ url: 'https://destination.example/' })).toEqual([
            { type: 'https', host: 'proxy.example', port: 443 }, null,
        ]);
    });

    it('keeps on intent when permissions are lost and blocks the request', async () => {
        mocks.data.store = { ...createConnectionSnapshot(), desiredState: 'on', appliedProxy: proxy, failureReason: 'missing_permissions' };
        mocks.permits = false;
        expect(await handleProxy({ url: 'https://destination.example/' })).toEqual([{ type: 'https', host: '127.0.0.1', port: 1 }, null]);
    });
});
