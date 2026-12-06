/**
 * API client for vpn-core backend.
 * Adapted for browser extension context (chrome.storage.local).
 */

import { encryptToken, decryptToken, purgeLegacyKeyMaterial } from '../utils/crypto-utils';
import { parseEndpointHost } from '../utils/proxy-routing';
import type { ConnectionSnapshot } from '../utils/connection-state';
import { parseRetryAfterMs } from '../utils/http';
// @ts-expect-error untyped JS module
import log from '../utils/logger.js';

const API_URL = process.env.API_URL || '';
const CLIENT_ID = process.env.AUTHENTIK_CLIENT_ID || 'Wbc5hsIaK6kDp4cCFvzTtgAnEc5qNfWWARMmYXTn';

interface ApiResponse<T = any> {
    ok: boolean;
    data: T;
    error?: string;
}

export class ApiError extends Error {
    constructor(message: string, public readonly status: number) {
        super(message);
        this.name = 'ApiError';
    }
}

interface StoredTokens {
    access_token?: string;
    refresh_token?: string;
    token_expires_at?: number;
}

class RefreshTokenError extends Error {
    shouldClear: boolean;
    transient: boolean;
    retryAfterMs: number;
    cooldownActive: boolean;

    constructor(message: string, shouldClear = false, transient = false, retryAfterMs = 0, cooldownActive = false) {
        super(message);
        this.name = 'RefreshTokenError';
        this.shouldClear = shouldClear;
        this.transient = transient;
        this.retryAfterMs = retryAfterMs;
        this.cooldownActive = cooldownActive;
    }
}

let refreshPromise: Promise<string> | null = null;
let sessionGeneration = 0;
let tokenMutation: Promise<unknown> = Promise.resolve();

class TokenPersistenceError extends Error {}
class SessionChangedError extends Error {}

function mutateTokens<T>(operation: () => Promise<T>): Promise<T> {
    const result = tokenMutation.then(operation);
    tokenMutation = result.catch(() => {});
    return result;
}

function assertSession(generation: number): void {
    if (generation !== sessionGeneration) throw new SessionChangedError('Session changed');
}
let refreshBlockedUntil = 0;
let refreshFailureCount = 0;
let backoffHydrated = false;

const REFRESH_BACKOFF_STORAGE_KEY = 'midori_refresh_backoff';

// Refresh 3 minutes before exp so that bursts of concurrent proxy requests do
// not race a token that is seconds away from expiration. Proxy CONNECTs happen
// many times per page load and each one re-checks the token validity.
const TOKEN_REFRESH_LEEWAY_MS = 3 * 60 * 1000;
const DEFAULT_REFRESH_COOLDOWN_MS = 30 * 1000;
const MAX_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
const TRANSIENT_REFRESH_STATUSES = new Set([429, 502, 503, 504]);

function sessionStorageGet(keys: string[]): Promise<Record<string, any>> {
    return new Promise((resolve) => {
        const session = (chrome.storage as any)?.session;
        if (!session?.get) { resolve({}); return; }
        try { session.get(keys, (r: any) => resolve(r || {})); }
        catch { resolve({}); }
    });
}

function sessionStorageSet(data: Record<string, any>): Promise<void> {
    return new Promise((resolve) => {
        const session = (chrome.storage as any)?.session;
        if (!session?.set) { resolve(); return; }
        try { session.set(data, () => resolve()); }
        catch { resolve(); }
    });
}

async function hydrateRefreshBackoff(): Promise<void> {
    if (backoffHydrated) return;
    const generation = sessionGeneration;
    backoffHydrated = true;
    const stored = await sessionStorageGet([REFRESH_BACKOFF_STORAGE_KEY]);
    if (generation !== sessionGeneration) return;
    const entry = stored[REFRESH_BACKOFF_STORAGE_KEY];
    if (entry && typeof entry === 'object') {
        if (Number.isFinite(entry.refreshBlockedUntil)) {
            refreshBlockedUntil = entry.refreshBlockedUntil;
        }
        if (Number.isFinite(entry.refreshFailureCount)) {
            refreshFailureCount = entry.refreshFailureCount;
        }
    }
}

function persistRefreshBackoff(): void {
    sessionStorageSet({
        [REFRESH_BACKOFF_STORAGE_KEY]: { refreshBlockedUntil, refreshFailureCount },
    }).catch(() => { /* ignore */ });
}

function storageGet(keys: string[]): Promise<Record<string, any>> {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(keys, (result) => chrome.runtime?.lastError
            ? reject(new Error(chrome.runtime.lastError.message)) : resolve(result || {}));
    });
}

function storageSet(data: Record<string, any>): Promise<void> {
    return new Promise((resolve, reject) => {
        chrome.storage.local.set(data, () => chrome.runtime?.lastError
            ? reject(new Error(chrome.runtime.lastError.message)) : resolve());
    });
}

function storageRemove(keys: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
        chrome.storage.local.remove(keys, () => chrome.runtime?.lastError
            ? reject(new Error(chrome.runtime.lastError.message)) : resolve());
    });
}

const SESSION_KEYS = ['proxy_session_id', 'access_token', 'access_token_enc', 'refresh_token', 'refresh_token_enc',
    'token_expires_at', 'encryptedToken', 'tokenExpiry', 'encryptionSalt', 'installEncryptionKey', 'pkce_state', 'pkce_verifier'];

async function getTokens(): Promise<StoredTokens> {
    const generation = sessionGeneration;
    const raw = await storageGet(['access_token_enc', 'refresh_token_enc', 'token_expires_at', 'access_token', 'refresh_token']);
    if (raw.access_token || raw.refresh_token) await storageRemove(['access_token', 'refresh_token']);
    const result: StoredTokens = { token_expires_at: raw.token_expires_at };
    try {
        if (raw.access_token_enc) result.access_token = await decryptToken(raw.access_token_enc);
        if (raw.refresh_token_enc) result.refresh_token = await decryptToken(raw.refresh_token_enc);
    } catch {
        if (generation === sessionGeneration) await clearTokens();
        return {};
    }
    return generation === sessionGeneration ? result : {};
}

function resetSessionMemory(): void {
    sessionGeneration += 1;
    refreshPromise = null;
    invalidateProxyTokenCache();
    resetRefreshBackoff();
    backoffHydrated = true;
}

export function getSessionGeneration(): number {
    return sessionGeneration;
}

async function saveTokens(accessToken: string, refreshToken?: string, expiresIn?: number, expectedGeneration?: number): Promise<void> {
    if (expectedGeneration === undefined) resetSessionMemory();
    const generation = expectedGeneration ?? sessionGeneration;
    return mutateTokens(async () => {
        assertSession(generation);
        try {
            const data: Record<string, any> = { access_token_enc: await encryptToken(accessToken) };
            if (refreshToken) data.refresh_token_enc = await encryptToken(refreshToken);
            assertSession(generation);
            data.token_expires_at = expiresIn && Number.isFinite(expiresIn) && expiresIn > 0
                ? Date.now() + expiresIn * 1000 : null;
            await storageRemove([...(expectedGeneration === undefined ? ['proxy_session_id'] : []), 'access_token', 'refresh_token', ...(!refreshToken ? ['refresh_token_enc'] : [])]);
            assertSession(generation);
            await storageSet(data);
            assertSession(generation);
            await purgeLegacyKeyMaterial();
        } catch (error) {
            if (error instanceof SessionChangedError) throw error;
            if (generation === sessionGeneration) {
                resetSessionMemory();
                await storageRemove(SESSION_KEYS);
            }
            throw new TokenPersistenceError('Could not securely save session. Sign in again.', { cause: error });
        }
    });
}

export async function revokeProxySession(): Promise<void> {
    const { proxy_session_id: id } = await storageGet(['proxy_session_id']);
    if (!id) return;
    await request(`/api/v1/control/proxy-sessions/${encodeURIComponent(id)}`, { method: 'DELETE', signal: AbortSignal.timeout(5000) });
    invalidateProxyTokenCache();
    await storageRemove(['proxy_session_id']);
}

async function clearTokens(): Promise<void> {
    resetSessionMemory();
    await mutateTokens(async () => {
        await storageRemove(SESSION_KEYS);
        const session = chrome.storage.session;
        if (session?.remove) await session.remove(['pkce_state', 'pkce_verifier']);
    });
}

function nextRefreshBackoffMs(retryAfterMs = 0): number {
    if (retryAfterMs > 0) {
        return Math.min(retryAfterMs, MAX_REFRESH_COOLDOWN_MS);
    }

    const attempt = Math.min(refreshFailureCount, 4);
    return Math.min(DEFAULT_REFRESH_COOLDOWN_MS * 2 ** attempt, MAX_REFRESH_COOLDOWN_MS);
}

function getRefreshCooldownRemainingMs(): number {
    return Math.max(refreshBlockedUntil - Date.now(), 0);
}

function rememberTransientRefreshFailure(error: RefreshTokenError): RefreshTokenError {
    const cooldownMs = nextRefreshBackoffMs(error.retryAfterMs);
    refreshFailureCount += 1;
    refreshBlockedUntil = Date.now() + cooldownMs;
    persistRefreshBackoff();
    error.retryAfterMs = cooldownMs;
    log.warn('api', 'refresh paused for', `${Math.ceil(cooldownMs / 1000)}s`, '-', error.message);
    return error;
}

function resetRefreshBackoff() {
    refreshFailureCount = 0;
    refreshBlockedUntil = 0;
    persistRefreshBackoff();
}

async function tryRefreshToken(generation: number): Promise<string> {
    await hydrateRefreshBackoff();
    const cooldownMs = getRefreshCooldownRemainingMs();
    if (cooldownMs > 0) {
        throw new RefreshTokenError(
            `Token refresh paused for ${Math.ceil(cooldownMs / 1000)}s`,
            false,
            true,
            cooldownMs,
            true
        );
    }

    const { refresh_token } = await getTokens();
    assertSession(generation);
    if (!refresh_token) throw new RefreshTokenError('No refresh token', true);

    log.info('api', 'refreshing access token…');

    // 1. Direct Authentik token refresh (standard for public OAuth clients)
    try {
        const form = new URLSearchParams();
        form.set('grant_type', 'refresh_token');
        form.set('client_id', CLIENT_ID);
        form.set('refresh_token', refresh_token);

        const directRes = await fetch('https://accounts.astian.org/application/o/token/', {
            signal: AbortSignal.timeout(10000),
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form.toString(),
        });

        if (directRes.ok) {
            const authJson = await directRes.json();
            if (authJson?.access_token) {
                await saveTokens(authJson.access_token, authJson.refresh_token || refresh_token, authJson.expires_in, generation);
                resetRefreshBackoff();
                log.info('api', 'Authentik direct refresh OK, expires_in=', authJson.expires_in);
                return authJson.access_token;
            }
        } else {
            if (TRANSIENT_REFRESH_STATUSES.has(directRes.status) || [400, 401, 403].includes(directRes.status)) {
                throw new RefreshTokenError(`Token refresh failed: ${directRes.status}`,
                    [400, 401, 403].includes(directRes.status), TRANSIENT_REFRESH_STATUSES.has(directRes.status),
                    parseRetryAfterMs(directRes.headers.get('Retry-After'), MAX_REFRESH_COOLDOWN_MS));
            }
            log.warn('api', 'Direct Authentik refresh response:', directRes.status);
        }
    } catch (directErr) {
        if (directErr instanceof RefreshTokenError || directErr instanceof TokenPersistenceError || directErr instanceof SessionChangedError) throw directErr;
        assertSession(generation);
        log.warn('api', 'Direct Authentik refresh network error:', (directErr as Error)?.message || directErr);
    }

    // 2. Fallback to vpn-core proxy refresh
    assertSession(generation);
    let res: Response;
    try {
        res = await fetch(`${API_URL}/api/v1/auth/refresh`, {
            signal: AbortSignal.timeout(10000),
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token }),
        });
    } catch (e) {
        log.warn('api', 'refresh network error:', (e as Error)?.message || e);
        throw new RefreshTokenError('Token refresh failed: network error', false, true);
    }

    if (!res.ok) {
        const shouldClear = [400, 401, 403].includes(res.status);
        const transient = TRANSIENT_REFRESH_STATUSES.has(res.status);
        const retryAfterMs = transient ? parseRetryAfterMs(res.headers.get('Retry-After'), MAX_REFRESH_COOLDOWN_MS) : 0;
        log.warn('api', 'refresh HTTP', res.status, 'shouldClear=', shouldClear);
        throw new RefreshTokenError(`Token refresh failed: ${res.status}`, shouldClear, transient, retryAfterMs);
    }

    const json: ApiResponse<{ access_token: string; refresh_token?: string; expires_in?: number }> = await res.json();
    if (!json.ok || !json.data?.access_token) {
        log.warn('api', 'refresh response invalid:', json);
        throw new RefreshTokenError('Invalid refresh response');
    }

    await saveTokens(json.data.access_token, json.data.refresh_token || refresh_token, json.data.expires_in, generation);
    resetRefreshBackoff();
    const expires = json.data.expires_in ? `${json.data.expires_in}s` : 'unknown';
    log.info('api', 'refresh OK, expires_in=', expires);
    return json.data.access_token;
}

function isTokenExpiringSoon(tokenExpiresAt?: number): boolean {
    if (!tokenExpiresAt) {
        return false;
    }

    return tokenExpiresAt - Date.now() <= TOKEN_REFRESH_LEEWAY_MS;
}

async function refreshAccessToken(): Promise<string> {
    if (refreshPromise) return refreshPromise;
    const generation = sessionGeneration;
    const operation = (async () => {
        try {
            const token = await tryRefreshToken(generation);
            assertSession(generation);
            return token;
        } catch (error) {
            assertSession(generation);
            const refreshErr = error instanceof RefreshTokenError ? error :
                new RefreshTokenError((error as Error)?.message || 'Token refresh failed');
            if (refreshErr.transient && !refreshErr.cooldownActive) rememberTransientRefreshFailure(refreshErr);
            throw refreshErr;
        } finally {
            if (generation === sessionGeneration) refreshPromise = null;
        }
    })();
    refreshPromise = operation;
    return operation;
}

async function ensureValidAccessToken(forceRefresh = false): Promise<string | null> {
    const generation = sessionGeneration;
    const { access_token, refresh_token, token_expires_at } = await getTokens();

    if (!forceRefresh) {
        if (access_token && !isTokenExpiringSoon(token_expires_at)) {
            return access_token;
        }

        if (!access_token && !refresh_token) {
            return null;
        }
    }

    if (!refresh_token) {
        if (access_token && (!token_expires_at || token_expires_at > Date.now())) {
            return access_token;
        }

        return null;
    }

    try {
        return await refreshAccessToken();
    } catch (err) {
        if (generation !== sessionGeneration) return null;
        if ((err as RefreshTokenError).shouldClear) {
            await clearTokens();
            return null;
        }

        if (access_token && token_expires_at && token_expires_at > Date.now()) {
            return access_token;
        }

        return null;
    }
}

async function getRefreshAlarmTimestamp(): Promise<number | null> {
    await hydrateRefreshBackoff();
    const { refresh_token, token_expires_at } = await getTokens();

    if (!refresh_token || !token_expires_at) {
        return null;
    }

    return token_expires_at - TOKEN_REFRESH_LEEWAY_MS;
}

function getNextRefreshAttemptTimestamp(): number | null {
    return getRefreshCooldownRemainingMs() > 0 ? refreshBlockedUntil : null;
}

async function request<T>(path: string, options: RequestInit = {}, _isRetry = false): Promise<T> {
    const generation = sessionGeneration;
    const access_token = await ensureValidAccessToken();
    assertSession(generation);

    const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(options.headers as Record<string, string> || {}),
    };

    if (access_token) {
        headers['Authorization'] = `Bearer ${access_token}`;
    }

    const res = await fetch(`${API_URL}${path}`, { ...options, headers, signal: options.signal || AbortSignal.timeout(15000) });
    assertSession(generation);

    if (res.status === 401 && !_isRetry) {
        try {
            const newToken = await refreshAccessToken();

            return request<T>(path, {
                ...options,
                headers: {
                    ...headers,
                    Authorization: `Bearer ${newToken}`,
                },
            }, true);
        } catch (err) {
            if (generation === sessionGeneration && (err as RefreshTokenError).shouldClear) {
                await clearTokens();
            }

            throw new Error('Unauthorized', { cause: err });
        }
    }

    if (res.status === 401 && _isRetry) {
        await clearTokens();
        throw new Error('Unauthorized');
    }

    const json: ApiResponse<T> | null = await res.json().catch(() => {
        throw new ApiError(res.ok ? 'The API returned invalid JSON' : `Request failed: ${res.status}`, res.status);
    });
    assertSession(generation);

    if (!res.ok || json?.error) {
        throw new ApiError(json?.error || `Request failed: ${res.status}`, res.status);
    }
    if (!json || json.ok !== true || !('data' in json)) {
        throw new ApiError('The API returned an invalid response', res.status);
    }

    return json.data;
}

export const api = {
    get: <T>(path: string) => request<T>(path),
    post: <T>(path: string, body?: any) =>
        request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
    put: <T>(path: string, body?: any) =>
        request<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
    delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

// ─── Mesh networking types ────────────────────────────────────────────────────

export interface MeshNetwork {
    id: string;
    name: string;
    description: string;
    owner_id?: string;
    subnet: string;
    /** Only present for the owner of the network */
    invite_code?: string;
    max_members: number;
    is_active: boolean;
    member_count: number;
    country_code?: string;
    public_ip?: string;
    is_session?: boolean;
    created_at: string;
    updated_at: string;
}

export interface MeshMember {
    id: string;
    mesh_id: string;
    user_id: string;
    peer_id?: string;
    mesh_ip: string;
    display_name?: string;
    joined_at: string;
}

export interface MeshDetail extends MeshNetwork {
    members: MeshMember[];
}

export interface MeshNodeStatus {
    active: boolean;
    mesh_ip?: string;
    mesh_id?: string;
    public_ip?: string;
    peers: Array<{ mesh_ip: string; display_name?: string }>;
}

export const meshApi = {
    /** List all mesh networks the current user owns or belongs to */
    list: (): Promise<MeshNetwork[]> =>
        request<MeshNetwork[]>('/api/v1/control/mesh'),

    /** Get a mesh network (with members) by id — caller must be a member */
    get: (id: string): Promise<MeshDetail> =>
        request<MeshDetail>(`/api/v1/control/mesh/${encodeURIComponent(id)}`),

    /** Create a new mesh network */
    create: (name: string, description = '', maxMembers = 10): Promise<MeshNetwork> =>
        request<MeshNetwork>('/api/v1/control/mesh', {
            method: 'POST',
            body: JSON.stringify({ name, description, max_members: maxMembers }),
        }),

    /** Join a mesh network using an invite code */
    join: (inviteCode: string): Promise<MeshMember> =>
        request<MeshMember>('/api/v1/control/mesh/join', {
            method: 'POST',
            body: JSON.stringify({ invite_code: inviteCode }),
        }),

    /** Leave a mesh network (or delete it if you are the owner) */
    leave: (id: string): Promise<{ left?: string; deleted?: string }> =>
        request(`/api/v1/control/mesh/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    // ── Simple node activation ─────────────────────────────────────────────
    /** Get this user's mesh node status */
    nodeStatus: (): Promise<MeshNodeStatus> =>
        request<MeshNodeStatus>('/api/v1/control/mesh/node'),

    /** Activate as a mesh node (auto-provisions personal mesh) */
    activateNode: (): Promise<MeshNodeStatus> =>
        request<MeshNodeStatus>('/api/v1/control/mesh/node', { method: 'POST' }),

    /** Deactivate mesh node (leaves / deletes all meshes) */
    deactivateNode: (): Promise<MeshNodeStatus> =>
        request<MeshNodeStatus>('/api/v1/control/mesh/node', { method: 'DELETE' }),

    /** Regenerate the invite code for a mesh the user owns.
     *  Pass expiresInHours = 0 (or omit) for a non-expiring code. */
    createInvite: (meshId: string, expiresInHours = 0): Promise<{ invite_code: string; invite_expires_at?: string }> =>
        request<{ invite_code: string; invite_expires_at?: string }>(
            `/api/v1/control/mesh/${encodeURIComponent(meshId)}/invite`,
            {
                method: 'POST',
                body: JSON.stringify(
                    expiresInHours > 0
                        ? { expires_in_hours: expiresInHours }
                        : {}
                ),
            }
        ),

    /** Create (or return existing) the user's public session mesh named
     *  "Servidor Comunitario 🇩🇴 [CC]". Backend rejects unknown/private origins. */
    autoCreate: (): Promise<MeshNetwork> =>
        request<MeshNetwork>('/api/v1/control/mesh/auto', { method: 'POST' }),

    /** Delete all session meshes for this user.
     *  Call this on logout, browser close, or when the user disables mesh. */
    autoDelete: (): Promise<{ deleted: number }> =>
        request<{ deleted: number }>('/api/v1/control/mesh/auto', { method: 'DELETE' }),
};

export interface ProxyCredentialsResponse {
    proxy_token: string;
    expires_in: number;
    session_id: string;
    audience: string;
    scope: string;
    proxy_endpoints: Array<{ server_id: string; host: string; port: number }>;
}

let cachedProxyToken: string | null = null;
let proxyTokenExpiresAt = 0;
let proxyTokenServerID: string | null = null;
let proxyTokenEpoch = 0;
let proxyTokenRequest: { key: string; promise: Promise<string | null> } | null = null;

export function invalidateProxyTokenCache(): void {
    cachedProxyToken = null;
    proxyTokenExpiresAt = 0;
    proxyTokenServerID = null;
    proxyTokenEpoch += 1;
    proxyTokenRequest = null;
}

export async function getProxyScopedToken(snapshot?: ConnectionSnapshot): Promise<string | null> {
    const generation = sessionGeneration;
    const stored = await storageGet(['store', 'proxy_session_id']);
    const route = snapshot ?? stored.store;
    const serverID = route?.effectiveServerId;
    if (!serverID || !route?.appliedProxy) return null;
    const accessToken = await ensureValidAccessToken();
    if (!accessToken || generation !== sessionGeneration) return null;
    const epoch = proxyTokenEpoch;
    const key = `${generation}:${epoch}:${serverID}`;
    if (cachedProxyToken && proxyTokenServerID === serverID && proxyTokenExpiresAt > Date.now() + 30_000) return cachedProxyToken;
    if (proxyTokenRequest?.key === key) return proxyTokenRequest.promise;
    const acquire = async (): Promise<string | null> => {
        const id = await mutateTokens(async () => {
            assertSession(generation);
            const current = await storageGet(['proxy_session_id']);
            if (current.proxy_session_id) return current.proxy_session_id;
            const created = crypto.randomUUID();
            await storageSet({ proxy_session_id: created });
            assertSession(generation);
            return created;
        });
        const startedAt = Date.now();
        const res = await request<ProxyCredentialsResponse>('/api/v1/control/proxy-credentials', {
            method: 'POST', body: JSON.stringify({ session_id: id, server_id: serverID }),
            signal: AbortSignal.timeout(7000),
        });
        if (generation !== sessionGeneration || epoch !== proxyTokenEpoch) return null;
        if (!res?.proxy_token?.startsWith('mpx_') || res.session_id !== id || res.audience !== 'midori-proxy' ||
            res.scope !== 'proxy:connect' || !Number.isInteger(res.expires_in) || res.expires_in < 1 || res.expires_in > 300 ||
            !res.proxy_endpoints?.some(endpoint => endpoint.server_id === serverID &&
                parseEndpointHost(endpoint.host) === route.appliedProxy.host && endpoint.port === route.appliedProxy.port)) return null;
        cachedProxyToken = res.proxy_token;
        proxyTokenServerID = serverID;
        proxyTokenExpiresAt = startedAt + res.expires_in * 1000;
        return cachedProxyToken;
    };
    const promise = acquire().catch(() => {
        log.warn('api', 'scoped proxy credentials unavailable');
        return null;
    });
    proxyTokenRequest = { key, promise };
    try { return await promise; }
    finally { if (proxyTokenRequest?.promise === promise) proxyTokenRequest = null; }
}

export {
    API_URL,
    TOKEN_REFRESH_LEEWAY_MS,
    clearTokens,
    ensureValidAccessToken,
    getRefreshAlarmTimestamp,
    getNextRefreshAttemptTimestamp,
    getTokens,
    refreshAccessToken,
    saveTokens,
    storageGet,
    storageRemove,
    storageSet,
};
