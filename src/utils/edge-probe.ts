const EDGE_HEALTH_PATH = '/.well-known/midorivpn/edge-health';
const MANAGED_DNS_NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function probeNamespace(baseURL: string | undefined): string | null {
    if (!baseURL) return null;
    try {
        const url = new URL(baseURL);
        return url.protocol === 'https:' && !url.username && !url.password && MANAGED_DNS_NAME.test(url.hostname)
            ? url.hostname : null;
    } catch {
        return null;
    }
}

function inNamespace(hostname: string, namespace: string | null): boolean {
    return namespace !== null && (hostname === namespace || hostname.endsWith(`.${namespace}`));
}

export function edgeProbeConnectSources(baseURL: string, explicitOrigins: string[]): string[] {
    const namespace = probeNamespace(baseURL);
    const sources = explicitOrigins.filter(origin => !inNamespace(new URL(origin).hostname, namespace))
        .map(origin => `${origin}${EDGE_HEALTH_PATH}`);
    if (namespace) sources.push(`https://${namespace}:*${EDGE_HEALTH_PATH}`, `https://*.${namespace}:*${EDGE_HEALTH_PATH}`);
    return sources;
}

const namespace = probeNamespace(process.env.PUBLIC_BASE_URL);
const explicitOrigins = new Set((process.env.EDGE_PROBE_ORIGINS || '').split(','));

export function parseEdgeProbeURL(value: unknown): URL | null {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.href === `${url.origin}${EDGE_HEALTH_PATH}` ? url : null;
    } catch {
        return null;
    }
}

export function allowedEdgeProbeURL(value: unknown): URL | null {
    const url = parseEdgeProbeURL(value);
    return url && (inNamespace(url.hostname, namespace) || explicitOrigins.has(url.origin)) ? url : null;
}
