import browser from 'webextension-polyfill';
import { disableProxy, enableProxy, isProxyConfigurationApplied, validateProxyReady } from '../utils/proxy';
import { resolveProxyServer } from '../utils/proxy-routing';
import { hasRequiredVpnPermissions } from '../utils/permissions';
import { normalizeConnectionSnapshot, unverifiedExit } from '../utils/connection-state';
import { setTrafficBlocked } from './traffic-guard';

let pending = Promise.resolve();

function serialize(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
}

const read = async () => {
    const { store } = await browser.storage.local.get('store');
    return normalizeConnectionSnapshot(store);
};

const save = async (snapshot, patch) => {
    const next = { ...snapshot, ...patch, updatedAt: Date.now() };
    await browser.storage.local.set({ store: next });
    return next;
};

const sameProxy = (left, right) => left && right && left.host === right.host &&
    left.port === right.port && left.scheme === right.scheme;

async function inspectConfiguration(proxy) {
    try {
        return Boolean(proxy) && await isProxyConfigurationApplied(proxy);
    } catch {
        return false;
    }
}

async function holdTraffic(snapshot, failureReason = snapshot.failureReason) {
    let blockingState;
    try {
        blockingState = await setTrafficBlocked(true);
    } catch {
        blockingState = 'unknown';
        failureReason = 'blocking_unavailable';
    }
    return save(snapshot, { blockingState, failureReason, verification: unverifiedExit() });
}

async function applyConnection() {
    let snapshot = await read();
    const { server } = await browser.storage.local.get('server');
    const selected = server?.active;
    const proxy = resolveProxyServer(selected);
    if (snapshot.desiredState === 'on' && snapshot.configurationState === 'applied' &&
        !snapshot.failureReason && snapshot.blockingState === 'inactive' && snapshot.effectiveServerId === selected?.id &&
        sameProxy(snapshot.appliedProxy, proxy) && await hasRequiredVpnPermissions() &&
        await inspectConfiguration(proxy)) return snapshot;

    snapshot = await save(snapshot, {
        desiredState: 'on', configurationState: 'applying',
        verification: unverifiedExit(), failureReason: null,
    });
    try {
        snapshot = await holdTraffic(snapshot, null);
        if (snapshot.blockingState !== 'active') throw new Error('blocking_unavailable');
        const ready = await validateProxyReady();
        if (!ready.ok) {
            const reason = ready.error === 'Login session expired' ? 'auth_required' :
                ready.error === 'Missing browser permissions' ? 'missing_permissions' : 'proxy_unavailable';
            throw new Error(reason);
        }
        if (!sameProxy(proxy, ready.proxy)) throw new Error('server_changed');
        if (!await enableProxy(proxy)) throw new Error('proxy_conflict');
        const { server: latest } = await browser.storage.local.get('server');
        const changed = latest?.active?.id !== selected?.id || !sameProxy(resolveProxyServer(latest?.active), proxy);
        snapshot = await save(snapshot, {
            configurationState: 'applied', effectiveServerId: selected.id, appliedProxy: proxy,
            configurationId: crypto.randomUUID(), appliedAt: Date.now(),
            verification: unverifiedExit(), failureReason: changed ? 'server_changed' : null,
        });
        if (changed) return snapshot;
        const blockingState = await setTrafficBlocked(false);
        return save(snapshot, { blockingState });
    } catch (error) {
        const reason = ['auth_required', 'missing_permissions', 'server_changed', 'proxy_conflict', 'proxy_unavailable', 'blocking_unavailable'].includes(error.message)
            ? error.message : 'configuration_failed';
        snapshot = await save(snapshot, { configurationState: 'error', failureReason: reason, verification: unverifiedExit() });
        return holdTraffic(snapshot, reason);
    }
}

async function releaseConnection() {
    let snapshot = await read();
    snapshot = await save(snapshot, {
        desiredState: 'off', configurationState: 'removing',
        verification: unverifiedExit(), failureReason: null,
    });
    try {
        if (!await disableProxy()) throw new Error('Proxy configuration was not released');
        const blockingState = await setTrafficBlocked(false);
        return save(snapshot, {
            configurationState: 'not_applied', effectiveServerId: null, appliedProxy: null,
            configurationId: null, appliedAt: null, blockingState,
        });
    } catch {
        return save(snapshot, { configurationState: 'error', failureReason: 'release_failed' });
    }
}

export const connectBrowser = () => serialize(applyConnection);
export const disconnectBrowser = () => serialize(releaseConnection);

export const selectServer = (active) => serialize(async () => {
    if (!active?.id || !resolveProxyServer(active)) throw new Error('Invalid proxy server');
    let snapshot = await read();
    if (snapshot.desiredState === 'on') {
        snapshot = await holdTraffic(snapshot, 'server_changed');
        if (snapshot.blockingState !== 'active') throw new Error('Could not protect server transition');
    }
    const { server } = await browser.storage.local.get('server');
    await browser.storage.local.set({ server: { ...server, active } });
    if (snapshot.desiredState === 'on') snapshot = await applyConnection();
    return { active, snapshot };
});

export const reconcileServerSelection = () => serialize(async () => {
    const snapshot = await read();
    if (snapshot.desiredState !== 'on') return snapshot;
    const { server } = await browser.storage.local.get('server');
    if (snapshot.effectiveServerId === server?.active?.id &&
        sameProxy(snapshot.appliedProxy, resolveProxyServer(server?.active))) return snapshot;
    await holdTraffic(snapshot, 'server_changed');
    return applyConnection();
});

export const initializeConnection = () => serialize(async () => {
    const snapshot = await read();
    if (snapshot.desiredState === 'on') {
        await holdTraffic(snapshot, null);
        return applyConnection();
    }
    if (snapshot.configurationState !== 'not_applied') return releaseConnection();
    try {
        return save(snapshot, { blockingState: await setTrafficBlocked(false), verification: unverifiedExit() });
    } catch {
        return save(snapshot, { blockingState: 'unknown', failureReason: 'blocking_unavailable', verification: unverifiedExit() });
    }
});

export const invalidateConnection = (failureReason) => serialize(async () => {
    const snapshot = await read();
    if (snapshot.desiredState === 'off' && snapshot.configurationState === 'not_applied') return snapshot;
    if (failureReason === undefined) return save(snapshot, { verification: unverifiedExit() });
    return holdTraffic(snapshot, failureReason);
});

export const checkAppliedConnection = () => serialize(async () => {
    const snapshot = await read();
    if (snapshot.desiredState !== 'on' || snapshot.configurationState !== 'applied') return snapshot;
    const { server } = await browser.storage.local.get('server');
    let failureReason = snapshot.failureReason;
    if (snapshot.effectiveServerId !== server?.active?.id || !sameProxy(snapshot.appliedProxy, resolveProxyServer(server?.active))) {
        failureReason = 'server_changed';
    } else if (!await hasRequiredVpnPermissions()) {
        failureReason = 'missing_permissions';
    } else if (!await inspectConfiguration(snapshot.appliedProxy)) {
        failureReason = 'proxy_conflict';
    }
    if (failureReason === snapshot.failureReason) return snapshot;
    return holdTraffic(snapshot, failureReason);
});
