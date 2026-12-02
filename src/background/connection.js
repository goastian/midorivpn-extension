import browser from 'webextension-polyfill';
import { disableProxy, enableProxy, isProxyConfigurationApplied, validateProxyReady } from '../utils/proxy';
import { resolveProxyServer } from '../utils/proxy-routing';
import { hasRequiredVpnPermissions } from '../utils/permissions';
import { normalizeConnectionSnapshot, unverifiedExit } from '../utils/connection-state';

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

export const initializeConnection = () => serialize(async () => {
    const snapshot = await read();
    const { server } = await browser.storage.local.get('server');
    const proxy = snapshot.appliedProxy || resolveProxyServer(server?.active);
    let configurationState = snapshot.configurationState;
    let failureReason = snapshot.failureReason;
    if (snapshot.desiredState === 'on') {
        const permitted = await hasRequiredVpnPermissions();
        const applied = permitted && await inspectConfiguration(proxy);
        configurationState = applied ? 'applied' : 'unknown';
        failureReason = applied ? null : permitted ? 'proxy_conflict' : 'missing_permissions';
    } else if (configurationState !== 'not_applied') {
        configurationState = 'unknown';
    }
    return save(snapshot, {
        configurationState,
        failureReason,
        appliedProxy: snapshot.desiredState === 'on' ? proxy : snapshot.appliedProxy,
        effectiveServerId: snapshot.effectiveServerId || (snapshot.desiredState === 'on' ? server?.active?.id ?? null : null),
        configurationId: configurationState === 'applied' ? crypto.randomUUID() : null,
        appliedAt: configurationState === 'applied' ? Date.now() : null,
        verification: unverifiedExit(),
    });
});

export const connectBrowser = () => serialize(async () => {
    let snapshot = await read();
    const { server } = await browser.storage.local.get('server');
    const selected = server?.active;
    const proxy = resolveProxyServer(selected);
    if (snapshot.desiredState === 'on' && snapshot.configurationState === 'applied' &&
        !snapshot.failureReason && snapshot.effectiveServerId === selected?.id &&
        sameProxy(snapshot.appliedProxy, proxy) && await hasRequiredVpnPermissions() &&
        await inspectConfiguration(proxy)) return snapshot;

    snapshot = await save(snapshot, {
        desiredState: 'on', configurationState: 'applying',
        verification: unverifiedExit(), failureReason: null,
    });
    try {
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
        return save(snapshot, {
            configurationState: 'applied', effectiveServerId: selected.id, appliedProxy: proxy,
            configurationId: crypto.randomUUID(), appliedAt: Date.now(),
            verification: unverifiedExit(), failureReason: changed ? 'server_changed' : null,
        });
    } catch (error) {
        const reason = ['auth_required', 'missing_permissions', 'server_changed', 'proxy_conflict', 'proxy_unavailable'].includes(error.message)
            ? error.message : 'configuration_failed';
        return save(snapshot, { configurationState: 'error', failureReason: reason, verification: unverifiedExit() });
    }
});

export const disconnectBrowser = () => serialize(async () => {
    let snapshot = await read();
    snapshot = await save(snapshot, {
        desiredState: 'off', configurationState: 'removing',
        verification: unverifiedExit(), failureReason: null,
    });
    try {
        if (!await disableProxy()) throw new Error('Proxy configuration was not released');
        return save(snapshot, {
            configurationState: 'not_applied', effectiveServerId: null, appliedProxy: null,
            configurationId: null, appliedAt: null,
        });
    } catch {
        return save(snapshot, { configurationState: 'error', failureReason: 'release_failed' });
    }
});

export const invalidateConnection = (failureReason) => serialize(async () => {
    const snapshot = await read();
    if (snapshot.desiredState === 'off' && snapshot.configurationState === 'not_applied') return snapshot;
    return save(snapshot, {
        failureReason: failureReason === undefined ? snapshot.failureReason : failureReason,
        verification: unverifiedExit(),
    });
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
    return save(snapshot, { failureReason, verification: unverifiedExit() });
});
