import { api, ApiError, getSessionGeneration } from '../lib/api';
import log from '../utils/logger.js';
import { resolveProxyServer } from '../utils/proxy-routing';

const CANDIDATES_PATH = '/api/v1/control/servers/candidates?protocol=proxy';
const SERVERS_PATH = '/api/v1/control/servers';

function proxyLocation(server, endpoint, port, scheme) {
    if (port == null) return null;
    const proxy = resolveProxyServer({ endpoint, proxy_port: port, proxy_scheme: scheme });
    if (!proxy) return null;
    return {
        id: server.id,
        name: typeof server.name === 'string' ? server.name : '',
        country_code: typeof server.country_code === 'string' ? server.country_code : '',
        endpoint: proxy.host,
        proxy_port: proxy.port,
        proxy_scheme: proxy.scheme,
        supports_proxy: true,
    };
}

function normalizeServer(server, fromCandidates) {
    if (typeof server?.id !== 'string' || !server.id || server.is_active === false ||
        server.supports_proxy === false || server.draining_at) return null;

    if (fromCandidates) {
        return server.protocol === 'proxy' ? proxyLocation(server, server.endpoint, server.port, 'https') : null;
    }
    if (Array.isArray(server.transports)) {
        const transport = server.transports.find((entry) =>
            entry?.protocol === 'proxy' && entry.enabled === true && entry.health_status === 'healthy'
        );
        return transport ? proxyLocation(server, transport.host, transport.port, 'https') : null;
    }
    return proxyLocation(server, server.endpoint || server.host, server.proxy_port, server.proxy_scheme);
}

async function fetchServers() {
    let fromCandidates = true;
    let data;
    try {
        data = await api.get(CANDIDATES_PATH);
    } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
        fromCandidates = false;
        data = (await api.get(SERVERS_PATH)) ?? [];
    }
    if (!Array.isArray(data)) throw new Error('The API returned an invalid server list');

    const servers = data.map((server) => normalizeServer(server, fromCandidates)).filter(Boolean);
    const meta = { total: data.length, eligibleProxy: servers.length, source: 'network' };
    log.diag('servers', 'catalog loaded', { ...meta, fromCandidates });
    return { servers, meta };
}

let pending;

function loadServers() {
    const generation = getSessionGeneration();
    if (pending?.generation === generation) return pending.promise;

    const promise = fetchServers().catch((error) => {
        log.error('servers', 'Error loading servers:', error);
        return { servers: [], meta: { source: 'error' } };
    }).finally(() => {
        if (pending?.promise === promise) pending = null;
    });
    pending = { generation, promise };
    return promise;
}

export default { loadServers };
