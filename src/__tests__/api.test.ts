import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ encrypt: vi.fn(), decrypt: vi.fn(), purge: vi.fn() }));
vi.mock('../utils/crypto-utils', () => ({ encryptToken: mocks.encrypt, decryptToken: mocks.decrypt, purgeLegacyKeyMaterial: mocks.purge }));
vi.mock('../utils/logger.js', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), diag: vi.fn() } }));
let data: Record<string, any>;
let session: Record<string, any>;
let api: typeof import('../lib/api');
let fetchMock: ReturnType<typeof vi.fn>;
const proxyResponse = (token: string) => ({ ok: true, data: { proxy_token: token, expires_in: 300, session_id: data.proxy_session_id, audience: 'midori-proxy', scope: 'proxy:connect', proxy_endpoints: [{ server_id: 'chosen', host: 'proxy.test', port: 8888 }] } });
const encrypted = (token: string) => ({ ciphertext: `sealed:${token}`, iv: 'fixture' });
const response = (value: any, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers });
const deferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
};

beforeEach(async () => {
    vi.resetModules();
    vi.resetAllMocks();
    data = { store: { effectiveServerId: 'chosen', appliedProxy: {host: 'proxy.test', port: 8888} }, settings: { theme: 'dark' }, server: { active: { id: 'chosen' } }, unrelated: 42 };
    session = {};
    const area = (source: Record<string, any>) => ({
        get: vi.fn((keys: string[], cb: (value: any) => void) => cb(Object.fromEntries(keys.filter(k => k in source).map(k => [k, source[k]])))),
        set: vi.fn((patch: any, cb?: () => void) => { Object.assign(source, patch); cb?.(); }),
        remove: vi.fn((keys: string[], cb?: () => void) => { keys.forEach(k => delete source[k]); cb?.(); }),
    });
    vi.stubGlobal('chrome', { runtime: {}, storage: { local: area(data), session: area(session) } });
    mocks.encrypt.mockImplementation(async (token) => encrypted(token));
    mocks.decrypt.mockImplementation(async (value) => value.ciphertext.slice('sealed:'.length));
    mocks.purge.mockResolvedValue(undefined);
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    api = await import('../lib/api');
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('browser server catalog', () => {
    const catalog = '/api/v1/control/servers/candidates?protocol=proxy';
    const vpnCandidate = { id: 'principal', name: 'Principal', country_code: 'US', protocol: 'proxy', endpoint: 'proxy.test', port: 8444 };
    const proxyLocation = { id: 'principal', name: 'Principal', country_code: 'US', endpoint: 'proxy.test', proxy_port: 8444, proxy_scheme: 'https', supports_proxy: true };
    async function getServerManager() {
        // @ts-expect-error untyped JS module
        return (await import('../service/servers.js')).default;
    }

    it('loads authenticated proxy candidates and shares an in-flight request', async () => {
        await api.saveTokens('access', 'refresh', 3600);
        const servers = await getServerManager();
        fetchMock.mockResolvedValueOnce(response({ ok: true, data: [
            vpnCandidate,
            { ...vpnCandidate, id: 'wireguard', protocol: 'wireguard' },
            { ...vpnCandidate, id: 'invalid-port', port: 65536 },
        ] }));
        const results = await Promise.all([servers.loadServers(), servers.loadServers()]);
        expect(results.map(result => result.servers)).toEqual([[proxyLocation], [proxyLocation]]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(catalog), expect.objectContaining({
            headers: expect.objectContaining({ Authorization: 'Bearer access', Accept: 'application/json' }),
        }));
    });

    it('uses advertised proxy transports and legacy ports when candidates are unsupported', async () => {
        const servers = await getServerManager();
        const proxy = { protocol: 'proxy', host: 'proxy.test', port: 8444, enabled: true, health_status: 'healthy' };
        fetchMock.mockResolvedValueOnce(new Response('404 page not found', { status: 404 }));
        fetchMock.mockResolvedValueOnce(response({ ok: true, data: [
            { id: 'principal', name: 'Principal', country_code: 'US', endpoint: 'wg.test:51820', supports_proxy: true, transports: [proxy] },
            { id: 'legacy', endpoint: 'legacy.test:51820', proxy_port: 443 },
            { id: 'unhealthy', endpoint: 'wg.test', proxy_port: 443, transports: [{ ...proxy, health_status: 'unhealthy' }] },
            { id: 'wireguard', endpoint: 'wg.test:51820', supports_proxy: false },
        ] }));
        expect((await servers.loadServers()).servers).toEqual([
            proxyLocation,
            expect.objectContaining({ id: 'legacy', endpoint: 'legacy.test', proxy_port: 443 }),
        ]);
        expect(fetchMock.mock.calls[1][0]).toMatch(/\/api\/v1\/control\/servers$/);
    });

    it('keeps an empty catalog distinct from an HTML response and reloads either result', async () => {
        const servers = await getServerManager();
        fetchMock.mockResolvedValueOnce(response({ ok: true, data: [] }));
        expect(await servers.loadServers()).toMatchObject({ servers: [], meta: { source: 'network' } });
        fetchMock.mockResolvedValueOnce(new Response('<!doctype html><title>Panel</title>'));
        expect(await servers.loadServers()).toMatchObject({ servers: [], meta: { source: 'error' } });
        fetchMock.mockResolvedValueOnce(response({ ok: true, data: [vpnCandidate] }));
        expect((await servers.loadServers()).servers).toEqual([proxyLocation]);
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(Array(3).fill(expect.stringContaining(catalog)));
    });
});

describe('secure session persistence', () => {
    it('only writes encrypted credentials and removes legacy plaintext', async () => {
        data.access_token = 'old'; data.refresh_token = 'old-refresh';
        await api.saveTokens('access', 'refresh', 3600);
        expect(data.access_token_enc).toEqual(encrypted('access'));
        expect(data.refresh_token_enc).toEqual(encrypted('refresh'));
        expect(data).not.toHaveProperty('access_token');
        expect(data).not.toHaveProperty('refresh_token');
    });

    it.each([1, 2])('fails closed when encryption of credential %s fails', async (position) => {
        if (position === 2) mocks.encrypt.mockResolvedValueOnce(encrypted('access'));
        mocks.encrypt.mockRejectedValueOnce(new Error('Keystore unavailable'));
        data.access_token = 'legacy'; data.refresh_token_enc = encrypted('old');
        await expect(api.saveTokens('secret', 'refresh-secret', 60)).rejects.toThrow('securely save');
        expect(data).toEqual({ store: { effectiveServerId: 'chosen', appliedProxy: {host: 'proxy.test', port: 8888} }, settings: { theme: 'dark' }, server: { active: { id: 'chosen' } }, unrelated: 42 });
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('discards legacy plaintext rather than authenticating with it', async () => {
        data.access_token = 'legacy'; data.refresh_token = 'legacy-refresh';
        expect(await api.ensureValidAccessToken()).toBeNull();
        expect(data).not.toHaveProperty('access_token');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('clears an unreadable session and reports storage failures', async () => {
        await api.saveTokens('access', 'refresh', 3600);
        mocks.decrypt.mockRejectedValueOnce(new Error('Corrupt ciphertext'));
        expect(await api.getTokens()).toEqual({});
        expect(data).not.toHaveProperty('access_token_enc');
        (chrome.runtime as any).lastError = { message: 'Storage denied' };
        await expect(api.saveTokens('access', 'refresh', 60)).rejects.toThrow();
    });

    it('clears credentials and proxy cache while keeping preferences', async () => {
        await api.saveTokens('access', 'refresh', 3600);
        data.pkce_state = 'pending'; data.pkce_verifier = 'secret';
        session.pkce_state = 'pending'; session.pkce_verifier = 'secret';
        fetchMock.mockImplementationOnce(async () => response(proxyResponse('mpx_proxy-a')));
        expect(await api.getProxyScopedToken()).toBe('mpx_proxy-a');
        await api.clearTokens();
        expect(data).not.toHaveProperty('pkce_verifier');
        expect(session).not.toHaveProperty('pkce_verifier');
        expect(await api.getProxyScopedToken()).toBeNull();
        await api.saveTokens('new-access', 'new-refresh', 3600);
        fetchMock.mockImplementationOnce(async () => response(proxyResponse('mpx_proxy-b')));
        expect(await api.getProxyScopedToken()).toBe('mpx_proxy-b');
        expect(data.settings.theme).toBe('dark');
        expect(data.server.active.id).toBe('chosen');
    });

    it('does not resurrect a session when logout races encryption', async () => {
        const encryption = deferred<any>();
        mocks.encrypt.mockReturnValueOnce(encryption.promise);
        const saving = api.saveTokens('late-secret');
        await vi.waitFor(() => expect(mocks.encrypt).toHaveBeenCalled());
        const clearing = api.clearTokens();
        encryption.resolve(encrypted('late-secret'));
        await expect(saving).rejects.toThrow('Session changed');
        await clearing;
        expect(data).not.toHaveProperty('access_token_enc');
    });
});

describe('refresh and session races', () => {
    it('deduplicates concurrent refreshes and retains an unrotated refresh token', async () => {
        await api.saveTokens('access', 'refresh', 3600);
        fetchMock.mockResolvedValue(response({ access_token: 'renewed', expires_in: 3600 }));
        expect(await Promise.all(Array.from({ length: 20 }, () => api.refreshAccessToken())))
            .toEqual(Array(20).fill('renewed'));
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect((await api.getTokens()).refresh_token).toBe('refresh');
    });

    it.each([429, 502, 503, 504])('honors retry-after without retry storms on %s', async (status) => {
        await api.saveTokens('access', 'refresh', 3600);
        fetchMock.mockResolvedValue(response({}, status, { 'Retry-After': '45' }));
        await expect(api.refreshAccessToken()).rejects.toMatchObject({ transient: true, retryAfterMs: 45000 });
        await expect(api.refreshAccessToken()).rejects.toMatchObject({ cooldownActive: true });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(await api.ensureValidAccessToken()).toBe('access');
        await api.clearTokens();
        expect(api.getNextRefreshAttemptTimestamp()).toBeNull();
    });

    it('shares network failures, backs off and can recover', async () => {
        vi.useFakeTimers();
        await api.saveTokens('access', 'refresh', 3600);
        fetchMock.mockRejectedValue(new Error('Offline'));
        const results = await Promise.allSettled(Array.from({ length: 10 }, () => api.refreshAccessToken()));
        expect(results.every(r => r.status === 'rejected')).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(31000);
        fetchMock.mockResolvedValue(response({ access_token: 'recovered', expires_in: 3600 }));
        expect(await api.refreshAccessToken()).toBe('recovered');
        expect(api.getNextRefreshAttemptTimestamp()).toBeNull();
    });

    it('does not reuse a revoked access token after a definitive refresh rejection', async () => {
        await api.saveTokens('access', 'refresh', 60);
        fetchMock.mockResolvedValue(response({}, 401));
        expect(await api.ensureValidAccessToken()).toBeNull();
        expect(data).not.toHaveProperty('access_token_enc');
    });

    it('rejects late refresh responses after logout', async () => {
        await api.saveTokens('access', 'refresh', 3600);
        const pending = deferred<Response>();
        fetchMock.mockReturnValue(pending.promise);
        const refreshing = api.refreshAccessToken();
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
        await api.clearTokens();
        pending.resolve(response({ access_token: 'late', refresh_token: 'late-refresh', expires_in: 3600 }));
        await expect(refreshing).rejects.toThrow('Session changed');
        expect(data).not.toHaveProperty('access_token_enc');
    });

    it('rejects late scoped credentials after logout', async () => {
        await api.saveTokens('access', 'refresh', 3600);
        const pending = deferred<Response>(); fetchMock.mockReturnValue(pending.promise);
        const acquiring = api.getProxyScopedToken();
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
        await api.clearTokens();
        pending.resolve(response({ ok: true, data: { proxy_token: 'late', expires_in: 900 } }));
        expect(await acquiring).toBeNull();
    });

    it('prevents an older refresh from overwriting a newly signed-in session', async () => {
        await api.saveTokens('access', 'refresh', 3600);
        const pending = deferred<Response>(); fetchMock.mockReturnValue(pending.promise);
        const refreshing = api.refreshAccessToken();
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
        await api.saveTokens('new-account', undefined, 3600);
        pending.resolve(response({ access_token: 'previous-account', expires_in: 3600 }));
        await expect(refreshing).rejects.toThrow('Session changed');
        expect(await api.getTokens()).toMatchObject({ access_token: 'new-account' });
        expect(data).not.toHaveProperty('refresh_token_enc');
    });
});
