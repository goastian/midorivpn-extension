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

export function resolveProxyServer(activeServer: ActiveServer | null | undefined): ProxyServer | null {
    if (!activeServer) return null;
    if (activeServer.supports_proxy === false) return null;

    const raw = activeServer.endpoint || activeServer.host || '';
    const host = String(raw).split(':')[0];
    const rawPort = activeServer.proxy_port ?? 443;
    const port = Number(rawPort);

    if (!host || !Number.isFinite(port) || port <= 0) {
        return null;
    }

    const scheme: 'https' | 'http' = activeServer.proxy_scheme === 'http' ? 'http' : 'https';

    return { host, port, scheme };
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
