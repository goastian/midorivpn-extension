export interface ActiveServer {
    endpoint?: string | null;
    host?: string | null;
    proxy_port?: number | string | null;
    supports_proxy?: boolean;
    proxy_scheme?: string | null;
}

export interface ProxyServer {
    host: string;
    port: number;
    scheme: 'https' | 'http';
}

export interface BypassConfig {
    apiUrl?: string;
    authentikIssuer?: string;
}

export function browserProxyProtocol(rawUrl: string): 'http' | 'https' | 'ws' | 'wss' | null {
    try {
        const protocol = new URL(rawUrl).protocol;
        if (protocol === 'http:') return 'http';
        if (protocol === 'https:') return 'https';
        if (protocol === 'ws:') return 'ws';
        if (protocol === 'wss:') return 'wss';
    } catch {
        return null;
    }
    return null;
}

function validPort(value: unknown): boolean {
    return (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) &&
        Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 65535;
}

export function parseEndpointHost(value: unknown): string | null {
    if (typeof value !== 'string' || !value || /[\s/@?#\\%]/.test(value)) return null;
    let authority = value;
    if (value.startsWith('[')) {
        const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(value);
        if (!match || !match[1].includes(':') || (match[2] !== undefined && !validPort(match[2]))) return null;
    } else if (value.includes(':')) {
        if (value.indexOf(':') !== value.lastIndexOf(':')) authority = `[${value}]`;
        else {
            const [host, port] = value.split(':');
            if (!host || !validPort(port)) return null;
        }
    }
    try {
        const url = new URL(`https://${authority}`);
        const host = url.hostname.replace(/^\[|\]$/g, '');
        if (!host.includes(':') && (host.length > 253 || !host.replace(/\.$/, '').split('.').every(
            (label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
        ))) return null;
        return host;
    } catch {
        return null;
    }
}

export function resolveProxyServer(activeServer: ActiveServer | null | undefined): ProxyServer | null {
    if (!activeServer) return null;
    if (activeServer.supports_proxy === false) return null;

    const host = parseEndpointHost(activeServer.endpoint || activeServer.host);
    const rawPort = activeServer.proxy_port ?? 443;
    if (!host || !validPort(rawPort)) {
        return null;
    }
    if (activeServer.proxy_scheme != null && !['http', 'https'].includes(activeServer.proxy_scheme)) return null;
    const scheme: 'https' | 'http' = activeServer.proxy_scheme === 'http' ? 'http' : 'https';
    if (scheme === 'http' && !['localhost', '127.0.0.1', '::1'].includes(host)) return null;
    return { host, port: Number(rawPort), scheme };
}

export function buildBypassDomains({ apiUrl, authentikIssuer }: BypassConfig = {}): string[] {
    const extras: string[] = [];
    const safeHost = (value?: string) => {
        if (!value) return;
        try {
            extras.push(new URL(value).hostname);
        } catch {
            /* ignore invalid URL */
        }
    };
    safeHost(apiUrl);
    safeHost(authentikIssuer);
    return ['localhost', '127.0.0.1', ...extras];
}
