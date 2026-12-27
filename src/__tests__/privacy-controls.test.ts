import { describe, expect, it, beforeEach, vi } from 'vitest';
import { createPrivacyRuntime, resolvePrivacyRegion } from '../privacy/runtime';
import { PRIVACY_SETTINGS_KEY } from '../privacy/settings';
import { defaultProxyFailoverState, type ProxyCandidate } from '../runtime/proxy-failover';

const mock = vi.hoisted(() => {
    const storage: Record<string, unknown> = {};
    const scripts = new Map();
    const headers: { rules: { id: number }[] } = { rules: [] };
    const register = async (items: { id: string }[]) => {
        for (const item of items) scripts.set(item.id, item);
    };
    return {
        storage, scripts, headers,
        browser: {
            storage: {
                local: {
                    get: async () => ({ ...storage }),
                    set: async (records: object) => { Object.assign(storage, records); },
                },
            },
            permissions: { contains: vi.fn(async ({ permissions }: { permissions: string[] }) => permissions.includes('scripting')) },
            scripting: {
                getRegisteredContentScripts: async () => [...scripts.values()],
                registerContentScripts: register,
                updateContentScripts: register,
                unregisterContentScripts: async ({ ids }: { ids: string[] }) => {
                    for (const id of ids) scripts.delete(id);
                },
            },
            declarativeNetRequest: {
                getSessionRules: async () => headers.rules,
                updateSessionRules: async ({ addRules }: { addRules: { id: number }[] }) => { headers.rules = addRules; },
            },
        },
    };
});

vi.mock('webextension-polyfill', () => ({ default: mock.browser }));

const makeServer = (country_code: string, location: string) => ({ country_code, location }) as ProxyCandidate;

describe('proxy privacy controls', () => {
    beforeEach(() => {
        delete mock.storage[PRIVACY_SETTINGS_KEY];
        mock.scripts.clear();
        mock.headers.rules = [];
        mock.browser.permissions.contains.mockReset();
    });

    it('waits for optional scripting permission before enabling a page privacy control', async () => {
        const runtime = createPrivacyRuntime({
            firefox: false, readRoute: async () => defaultProxyFailoverState(),
            readBypass: () => [], readExclusions: async () => [],
            setCookieCleanup: async () => {},
        });
        mock.browser.permissions.contains.mockResolvedValueOnce(false);
        expect((await runtime.synchronize({ feature: 'workers', enabled: true })).states.workers).toBe('permission');
        expect(mock.scripts.size).toBe(0);
        expect((await runtime.synchronize()).states.workers).toBe('active');
        expect(mock.scripts.get('privacy-workers').js).toEqual(['privacy/workers.js']);
    });

    it('moves location, time zone and language to the active region, and removes them when disconnected', async () => {
        const route = defaultProxyFailoverState();
        const runtime = createPrivacyRuntime({
            firefox: false,
            readRoute: async () => route,
            readExclusions: async () => [{ domain: 'example.test', includeSubdomains: false }],
            readBypass: () => ['vpn.example.test'],
            setCookieCleanup: async () => {},
        });
        route.enabled = true;
        route.phase = 'connected';
        route.activeServer = makeServer('DO', 'Santo Domingo');
        for (const feature of ['location', 'timeZone', 'language'] as const) {
            const status = await runtime.synchronize({ feature, enabled: true });
            expect(status.states[feature]).toBe('active');
        }
        expect(mock.scripts.get('privacy-language')).toMatchObject({
            js: ['privacy/locale-es-DO.js'], excludeMatches: expect.arrayContaining(['*://example.test/*']),
        });
        expect(mock.headers.rules).toContainEqual(expect.objectContaining({
            action: { type: 'modifyHeaders', requestHeaders: [{ header: 'accept-language', operation: 'set', value: 'es-DO,es;q=0.9' }] },
        }));

        route.activeServer = makeServer('US', 'Miami, FL');
        await runtime.synchronize();
        expect(mock.scripts.get('privacy-language').js).toEqual(['privacy/locale-en-US.js']);
        expect(mock.scripts.get('privacy-timeZone').js).toEqual(['privacy/zone-miami.js']);
        expect(mock.scripts.get('privacy-location').js).toEqual(['privacy/geo-miami.js']);

        route.phase = 'retrying';
        const status = await runtime.synchronize();
        expect(status.states.location).toBe('disconnected');
        expect(mock.scripts.size).toBe(0);
        expect(mock.headers.rules).toEqual([]);
    });

    it('keeps unknown city coordinates unavailable and asks for revoked permissions', async () => {
        expect(resolvePrivacyRegion(makeServer('US', 'Unknown'))).toEqual({
            locale: 'en-US', zone: undefined, geo: undefined,
        });
        const runtime = createPrivacyRuntime({
            firefox: true, readRoute: async () => defaultProxyFailoverState(),
            readBypass: () => [], readExclusions: async () => [],
            setCookieCleanup: async () => {},
        });
        const result = await runtime.synchronize({ feature: 'webRTC', enabled: true });
        expect(result.states.webRTC).toBe('permission');
        expect(result.settings.webRTC).toBe(true);
    });
});
