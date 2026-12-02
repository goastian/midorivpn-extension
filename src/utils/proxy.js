import { ensureValidAccessToken, getProxyScopedToken } from '../lib/api';
import log from './logger.js';
import { hasRequiredVpnPermissions } from './permissions.js';
import { resolveProxyServer, buildBypassDomains } from './proxy-routing';
import browser from 'webextension-polyfill';
import { isFirefox } from './vars.js';
import { normalizeConnectionSnapshot } from './connection-state';

const bypassDomains = buildBypassDomains({
    apiUrl: process.env.API_URL || '',
    authentikIssuer: process.env.AUTHENTIK_ISSUER || '',
});

const getLocalStorage = (keys) => new Promise((resolve) => {
    chrome.storage.local.get(keys, (storage) => resolve(storage || {}));
});

const blockProxyRequest = () => ({ type: 'https', host: '127.0.0.1', port: 1 });

export const validateProxyReady = async () => {
    const storage = await getLocalStorage(['server']);
    const proxyServer = resolveProxyServer(storage.server?.active);
    if (!proxyServer) {
        return { ok: false, error: 'Selected server does not support browser proxy mode' };
    }

    const hasVpnPermission = await hasRequiredVpnPermissions();
    if (!hasVpnPermission) {
        return { ok: false, error: 'Missing browser permissions' };
    }

    const token = await ensureValidAccessToken();
    if (!token) {
        return { ok: false, error: 'Login session expired' };
    }

    return { ok: true, proxy: proxyServer };
};

export const handleProxy = async (details) => {
    try {
        const url = new URL(details.url);
        const hostname = url.hostname;

        if (bypassDomains.includes(hostname)) {
            return { type: 'direct' };
        }

        const storage = await getLocalStorage(['store', 'server']);

        const snapshot = normalizeConnectionSnapshot(storage.store);
        if (snapshot.desiredState === 'off') {
            log.info('proxy', 'VPN toggle OFF, direct ->', hostname);
            return { type: 'direct' };
        }

        const hasVpnPermission = await hasRequiredVpnPermissions();
        if (!hasVpnPermission) {
            log.warn('proxy', 'Missing <all_urls> permission for', hostname, '— blocking to prevent IP leak');
            return blockProxyRequest();
        }

        log.info('proxy:dbg', 'state=ON host=', hostname,
            '| server.active=', JSON.stringify(storage.server?.active));

        const proxyServer = snapshot.appliedProxy;
        if (!proxyServer) {
            log.warn('proxy', 'No proxy server resolved from storage:', storage.server?.active);
            return blockProxyRequest();
        }

        log.info('proxy:dbg', `resolved → http://${proxyServer.host}:${proxyServer.port}`);

        // HTTP CONNECT tunnel
        const proxyInfo = {
            type: proxyServer.scheme || 'http',
            host: proxyServer.host,
            port: proxyServer.port,
        };

        let token;
        let tokenErr;
        try {
            token = await getProxyScopedToken();
        } catch (e) {
            tokenErr = e;
        }

        // Retry token if momentarily renewing
        if (!token) {
            for (let i = 0; i < 3 && !token; i++) {
                await new Promise(r => setTimeout(r, 300));
                try { token = await getProxyScopedToken(); } catch { /* retry */ }
            }
        }

        if (!token) {
            log.warn('proxy', 'No access token for', hostname, '— blocking to prevent IP leak', tokenErr?.message || '');
            return blockProxyRequest();
        }

        log.info('proxy:dbg', 'token OK, routing', proxyServer.scheme?.toUpperCase() || 'HTTP', 'CONNECT', hostname, '->', `${proxyServer.host}:${proxyServer.port}`);

        // username/password → Proxy-Authorization: Basic (for Firefox & Chrome onAuthRequired)
        proxyInfo.username = 'midorivpn';
        proxyInfo.password = token;
        // proxyAuthorizationHeader → Firefox 128+ custom header value
        proxyInfo.proxyAuthorizationHeader = `Bearer ${token}`;

        log.info('proxy', 'route', proxyServer.scheme?.toUpperCase() || 'HTTP', 'CONNECT', hostname, '->', `${proxyServer.host}:${proxyServer.port}`);
        return proxyInfo;
    } catch (e) {
        log.error('proxy', 'handleProxy error:', e);
        return blockProxyRequest();
    }
};

// ── Debug helper ─────────────────────────────────────────────────────────────
export const debugProxyState = async () => {
    const storage = await getLocalStorage(['store', 'server', 'connection', 'access_token']);
    const active = storage.server?.active;
    const proxyServer = resolveProxyServer(active);
    const report = {
        connection: normalizeConnectionSnapshot(storage.store),
        serverActive: active ?? null,
        resolvedProxy: proxyServer ?? null,
        hasAccessToken: !!(storage.access_token),
        hasAllUrlsPermission: await hasRequiredVpnPermissions(),
        legacyConnection: storage.connection ?? null,
    };
    log.warn('proxy', 'debug', JSON.stringify(report, null, 2));
    return report;
};

// ── Dual Engine Enable / Disable (Chromium + Firefox) ────────────────────────
const proxySettingsCall = (method, details) => new Promise((resolve, reject) => {
    chrome.proxy.settings[method](details, (result) => {
        if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
        } else {
            resolve(result);
        }
    });
});

export const isProxyConfigurationApplied = async (proxy) => {
    if (isFirefox) {
        return browser.proxy?.onRequest?.hasListener(handleProxy) === true;
    }
    if (!chrome.proxy?.settings?.get) return false;
    const settings = await proxySettingsCall('get', { incognito: false });
    const actual = settings?.value?.rules?.singleProxy;
    const bypass = settings?.value?.rules?.bypassList;
    return settings?.levelOfControl === 'controlled_by_this_extension' &&
        settings?.value?.mode === 'fixed_servers' &&
        actual?.scheme === proxy.scheme && actual?.host === proxy.host && actual?.port === proxy.port &&
        Array.isArray(bypass) && JSON.stringify([...bypass].sort()) === JSON.stringify([...bypassDomains].sort());
};

export const enableProxy = async (proxy) => {
    if (!proxy) {
        const result = await validateProxyReady();
        if (!result.ok) return false;
        proxy = result.proxy;
    }

    // If running in Chromium (chrome.proxy.settings API available)
    if (!isFirefox && chrome?.proxy?.settings?.set) {
        const config = {
            mode: 'fixed_servers',
            rules: {
                singleProxy: {
                    scheme: proxy.scheme,
                    host: proxy.host,
                    port: proxy.port,
                },
                bypassList: bypassDomains,
            },
        };
        await proxySettingsCall('set', { value: config, scope: 'regular' });
    }

    return isProxyConfigurationApplied(proxy);
};

export const disableProxy = async () => {
    if (!isFirefox) {
        if (!chrome.proxy?.settings?.clear || !chrome.proxy.settings.get) return false;
        await proxySettingsCall('clear', { scope: 'regular' });
        const settings = await proxySettingsCall('get', { incognito: false });
        return settings?.levelOfControl !== 'controlled_by_this_extension';
    }
    return true;
};
