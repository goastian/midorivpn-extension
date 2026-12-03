import { normalizeConnectionSnapshot } from '../utils/connection-state';
import { browserProxyProtocol } from '../utils/proxy-routing';

export function createProxyAuthHandler({ readSnapshot, getToken, refreshToken, onFailure, timeoutMs = 8000 }) {
    const requests = new Map();
    let refreshing = null;
    let lastRefreshAt = -Infinity;
    const hostKey = (host) => String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    const sameRoute = (snapshot, details) => snapshot.desiredState === 'on' &&
        snapshot.configurationState === 'applied' && snapshot.appliedProxy &&
        hostKey(snapshot.appliedProxy.host) === hostKey(details.challenger?.host) &&
        snapshot.appliedProxy.port === details.challenger?.port;

    const handler = (details) => {
        if (!details.isProxy) return Promise.resolve({});
        if (details.url && !browserProxyProtocol(details.url)) return Promise.resolve({ cancel: true });
        let timer;
        let timedOut = false;
        const failure = (reason) => {
            Promise.resolve().then(() => onFailure(reason)).catch(() => {});
            return { cancel: true };
        };
        const respond = async () => {
            const snapshot = normalizeConnectionSnapshot(await readSnapshot());
            if (!sameRoute(snapshot, details)) return { cancel: true };
            if (snapshot.failureReason || snapshot.blockingState === 'active') return { cancel: true };
            const key = `${details.requestId}:${snapshot.configurationId}`;
            const attempts = requests.get(key)?.attempts || 0;
            if (attempts >= 2) return failure('proxy_auth_failed');
            requests.set(key, { attempts: attempts + 1, at: Date.now() });
            for (const [request, record] of requests) {
                if (record.at < Date.now() - 60_000) requests.delete(request);
            }
            if (requests.size > 1024) requests.delete(requests.keys().next().value);
            if (attempts > 0) {
                if (!refreshing && Date.now() - lastRefreshAt >= 15_000) {
                    lastRefreshAt = Date.now();
                    refreshing = Promise.resolve().then(refreshToken).finally(() => { refreshing = null; });
                }
                if (refreshing) await refreshing;
            }
            const token = await getToken(snapshot);
            if (timedOut) return { cancel: true };
            if (!token) return failure('proxy_auth_failed');
            const current = normalizeConnectionSnapshot(await readSnapshot());
            if (timedOut || !sameRoute(current, details) || current.configurationId !== snapshot.configurationId ||
                current.failureReason || current.blockingState === 'active') return { cancel: true };
            return { authCredentials: { username: 'midorivpn', password: token } };
        };
        const deadline = new Promise((resolve) => {
            timer = setTimeout(() => { timedOut = true; resolve(failure('proxy_auth_timeout')); }, timeoutMs);
        });
        return Promise.race([respond().catch((error) => failure(error?.shouldClear ? 'auth_required' : 'proxy_auth_failed')), deadline])
            .finally(() => clearTimeout(timer));
    };
    handler.completed = ({ requestId }) => {
        for (const key of requests.keys()) {
            if (key.startsWith(`${requestId}:`)) requests.delete(key);
        }
    };
    return handler;
}

const callbackListeners = new WeakMap();

export function registerProxyAuthentication(webRequest, firefox, handler) {
    if (!webRequest?.onAuthRequired?.addListener) return false;
    let listener = firefox ? handler : callbackListeners.get(handler);
    if (!listener) {
        listener = (details, callback) => {
            Promise.resolve().then(() => handler(details)).then(callback, () => callback({ cancel: true }));
        };
        callbackListeners.set(handler, listener);
    }
    if (!webRequest.onAuthRequired.hasListener?.(listener)) {
        webRequest.onAuthRequired.addListener(listener, { urls: ['<all_urls>'] }, [firefox ? 'blocking' : 'asyncBlocking']);
    }
    for (const event of [webRequest.onCompleted, webRequest.onErrorOccurred]) {
        if (!event.hasListener?.(handler.completed)) event.addListener(handler.completed, { urls: ['<all_urls>'] });
    }
    return true;
}
