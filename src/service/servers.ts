import { api, getAuthSessionKey } from '../lib/api';
import log from '../utils/logger';
import type { ProxyCandidate } from '../runtime/proxy-failover';

export interface ServerLoadMetadata {
    source: 'init' | 'cache' | 'network' | 'error';
    error: string | null;
}

export interface ServerLoadResult {
    servers: ProxyCandidate[] | null;
    meta: ServerLoadMetadata;
}

const SERVER_CACHE_TTL_MS = 5 * 60 * 1000;

export class ServerManager {
    private account: string | null = null;
    private cache: { result: ServerLoadResult; expiresAt: number; absent: Set<string> } | null = null;
    private pending: Promise<ServerLoadResult> | null = null;

    async loadServers(forceRefresh = false, requiredServerId = ''): Promise<ServerLoadResult> {
        const account = await getAuthSessionKey();
        if (this.account !== account) {
            this.account = account;
            this.cache = null;
            this.pending = null;
        }
        if (!account) throw new Error('Login session expired');

        const cache = this.cache;
        if (!this.pending && !forceRefresh && cache && cache.expiresAt > Date.now() &&
            (!requiredServerId || cache.absent.has(requiredServerId) ||
                cache.result.servers?.some((server) => server.id === requiredServerId))) {
            return { ...cache.result, meta: { ...cache.result.meta, source: 'cache' } };
        }
        if (!this.pending) {
            const network = this.fetchServers().then(async (result) => {
                if (this.account !== account || await getAuthSessionKey() !== account || this.pending !== network) {
                    throw new Error('Login session changed while loading the catalog');
                }
                this.cache = result.servers?.length
                    ? { result, expiresAt: Date.now() + SERVER_CACHE_TTL_MS, absent: new Set() }
                    : null;
                return result;
            }).finally(() => {
                if (this.pending === network) this.pending = null;
            });
            this.pending = network;
        }
        const result = await this.pending;
        if (requiredServerId && this.cache?.result === result &&
            !result.servers?.some((server) => server.id === requiredServerId)) {
            this.cache.absent.add(requiredServerId);
        }
        return result;
    }

    private async fetchServers(): Promise<ServerLoadResult> {
        try {
            return {
                servers: await this.loadProxyCandidates(),
                meta: { source: 'network', error: null },
            };
        } catch (error) {
            log.error('servers', 'Error loading servers:', error);
            return {
                servers: null,
                meta: {
                    source: 'error',
                    error: error instanceof Error ? error.message : String(error),
                },
            };
        }
    }

    async loadProxyCandidates(signal?: AbortSignal): Promise<ProxyCandidate[]> {
        const path = '/api/v1/control/servers/candidates?protocol=proxy';
        const payload = signal ? await api.get<unknown>(path, { signal }) : await api.get<unknown>(path);
        if (!Array.isArray(payload)) throw new Error('Invalid proxy candidate response');
        return payload.map(normalizeProxyCandidate);
    }

    async getManualCandidate(serverId: string): Promise<ProxyCandidate | null> {
        const result = await this.loadServers(true, serverId);
        return result.servers?.find((entry) => entry.id === serverId) ?? null;
    }
}

function normalizeProbeURL(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
        if (parsed.pathname !== '/.well-known/midorivpn/edge-health') return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function normalizeProxyCandidate(value: unknown): ProxyCandidate {
    if (!value || typeof value !== 'object') throw new Error('Invalid proxy candidate');
    const candidate = value as Record<string, unknown>;
    const id = typeof candidate.id === 'string' ? candidate.id : '';
    const name = typeof candidate.name === 'string' ? candidate.name : '';
    const endpoint = typeof candidate.endpoint === 'string' ? candidate.endpoint.trim() : '';
    const port = Number(candidate.port);
    const priority = Number(candidate.priority);
    const probeURL = normalizeProbeURL(candidate.probe_url);
    if (!id || !name || candidate.protocol !== 'proxy' || !validEndpointHost(endpoint) || !probeURL ||
        !Number.isInteger(port) || port < 1 || port > 65535 ||
        !Number.isInteger(priority) || priority < 0 || priority > 1000) {
        throw new Error('Invalid proxy candidate');
    }
    return {
        id,
        name,
        location: typeof candidate.location === 'string' ? candidate.location : '',
        country_code: typeof candidate.country_code === 'string' ? candidate.country_code : '',
        protocol: 'proxy',
        probe_url: probeURL,
        endpoint,
        port,
        priority,
        transports: [{
            protocol: 'proxy',
            host: endpoint,
            port,
            enabled: true,
            health_status: 'healthy',
        }],
    };
}

function validEndpointHost(value: string): boolean {
    return value.length > 0 && value.length <= 253 &&
        !value.includes('://') && !/[\s/@?#]/.test(value);
}

const serverManager = new ServerManager();
export default serverManager;
