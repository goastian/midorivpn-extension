import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnectionSnapshot, getConnectionStatus } from '../utils/connection-state';

const mocks = vi.hoisted(() => ({
    data: {},
    writes: [],
    enable: vi.fn(), disable: vi.fn(), inspect: vi.fn(), validate: vi.fn(), permissions: vi.fn(),
    guard: vi.fn(),
}));
vi.mock('webextension-polyfill', () => ({ default: { storage: { local: {
    get: async () => structuredClone(mocks.data),
    set: async (patch) => {
        mocks.writes.push(structuredClone(patch));
        Object.assign(mocks.data, structuredClone(patch));
    },
} } } }));
vi.mock('../utils/proxy', () => ({
    enableProxy: mocks.enable, disableProxy: mocks.disable,
    isProxyConfigurationApplied: mocks.inspect, validateProxyReady: mocks.validate,
}));
vi.mock('../utils/permissions', () => ({ hasRequiredVpnPermissions: mocks.permissions }));
vi.mock('../background/traffic-guard', () => ({ setTrafficBlocked: mocks.guard }));

const selected = { id: 'server-1', endpoint: 'proxy.example', proxy_port: 443 };
const proxy = { host: 'proxy.example', port: 443, scheme: 'https' };
let controller;

beforeEach(async () => {
    vi.resetModules();
    vi.resetAllMocks();
    mocks.data = { store: createConnectionSnapshot(), server: { active: selected } };
    mocks.writes = [];
    mocks.enable.mockResolvedValue(true);
    mocks.disable.mockResolvedValue(true);
    mocks.inspect.mockResolvedValue(true);
    mocks.validate.mockResolvedValue({ ok: true, proxy });
    mocks.permissions.mockResolvedValue(true);
    mocks.guard.mockImplementation(async (blocked) => blocked ? 'active' : 'inactive');
    controller = await import('../background/connection');
});

describe('background connection snapshot', () => {
    it('migrates an enabled toggle and rechecks configuration without certifying exit', async () => {
        mocks.data.store = { state: true };
        const snapshot = await controller.initializeConnection();
        expect(snapshot).toMatchObject({ desiredState: 'on', configurationState: 'applied', appliedProxy: proxy });
        expect(snapshot).not.toHaveProperty('state');
        expect(mocks.enable).toHaveBeenCalledWith(proxy);
        expect(getConnectionStatus(snapshot)).toBe('unverified');
    });

    it('clears persisted verification when the background restarts', async () => {
        const snapshot = await controller.connectBrowser();
        mocks.data.store.verification = {
            status: 'verified', configurationId: snapshot.configurationId,
            checkedAt: Date.now(), expiresAt: Date.now() + 30_000,
        };
        expect(getConnectionStatus(mocks.data.store)).toBe('connected');
        expect(getConnectionStatus(await controller.initializeConnection())).toBe('unverified');
    });

    it('publishes intent before configuration, and stops at unverified after applying it', async () => {
        mocks.enable.mockImplementation(async () => {
            expect(mocks.data.store).toMatchObject({ desiredState: 'on', configurationState: 'applying' });
            expect(getConnectionStatus(mocks.data.store)).toBe('connecting');
            return true;
        });
        const snapshot = await controller.connectBrowser();
        expect(snapshot).toMatchObject({ desiredState: 'on', configurationState: 'applied', effectiveServerId: selected.id });
        expect(getConnectionStatus(snapshot)).toBe('unverified');
    });

    it('serializes repeated connect requests without toggling intent or applying twice', async () => {
        const [first, second] = await Promise.all([controller.connectBrowser(), controller.connectBrowser()]);
        expect(first.configurationId).toBe(second.configurationId);
        expect(mocks.enable).toHaveBeenCalledTimes(1);
        expect(second.desiredState).toBe('on');
    });

    it('keeps intent when applying the proxy fails', async () => {
        mocks.enable.mockRejectedValue(new Error('Browser setting failed'));
        const snapshot = await controller.connectBrowser();
        expect(snapshot).toMatchObject({ desiredState: 'on', configurationState: 'error', failureReason: 'configuration_failed', blockingState: 'active' });
        expect(getConnectionStatus(snapshot)).toBe('error');
    });

    it('does not accept a callback success when the actual proxy is not controlled', async () => {
        mocks.enable.mockResolvedValue(false);
        expect(await controller.connectBrowser()).toMatchObject({ desiredState: 'on', failureReason: 'proxy_conflict' });
    });

    it.each([
        ['Login session expired', 'auth_required'], ['Missing browser permissions', 'missing_permissions'],
    ])('keeps intent after preflight fails: %s', async (error, failureReason) => {
        mocks.validate.mockResolvedValue({ ok: false, error });
        expect(await controller.connectBrowser()).toMatchObject({ desiredState: 'on', failureReason });
        expect(mocks.enable).not.toHaveBeenCalled();
    });

    it('preserves the effective server and invalidates verification when selection changes', async () => {
        await controller.connectBrowser();
        mocks.data.server.active = { ...selected, id: 'server-2', endpoint: 'other.example' };
        const snapshot = await controller.checkAppliedConnection();
        expect(snapshot).toMatchObject({ effectiveServerId: 'server-1', failureReason: 'server_changed', verification: { status: 'unverified' } });
        expect(getConnectionStatus(snapshot)).toBe('error');
    });

    it('invalidates success if server selection changes during configuration', async () => {
        mocks.enable.mockImplementation(async () => {
            mocks.data.server.active = { ...selected, id: 'server-2' };
            return true;
        });
        expect(await controller.connectBrowser()).toMatchObject({ effectiveServerId: 'server-1', failureReason: 'server_changed' });
    });

    it('keeps connection intent after session loss and control conflicts', async () => {
        await controller.connectBrowser();
        expect(await controller.invalidateConnection('auth_required')).toMatchObject({ desiredState: 'on', failureReason: 'auth_required', blockingState: 'active' });
        mocks.inspect.mockResolvedValue(false);
        expect(await controller.checkAppliedConnection()).toMatchObject({ desiredState: 'on', failureReason: 'proxy_conflict' });
    });

    it('invalidates evidence when reading browser settings throws', async () => {
        await controller.connectBrowser();
        mocks.inspect.mockRejectedValue(new Error('Setting read denied'));
        expect(await controller.checkAppliedConnection()).toMatchObject({ failureReason: 'proxy_conflict', verification: { status: 'unverified' } });
    });

    it('preserves failure reasons when verification expires', async () => {
        await controller.connectBrowser();
        await controller.invalidateConnection('auth_required');
        expect(await controller.invalidateConnection()).toMatchObject({ failureReason: 'auth_required' });
    });

    it('does not report off if configuration release fails', async () => {
        await controller.connectBrowser();
        mocks.disable.mockResolvedValue(false);
        const snapshot = await controller.disconnectBrowser();
        expect(snapshot).toMatchObject({ desiredState: 'off', configurationState: 'error', failureReason: 'release_failed' });
        expect(getConnectionStatus(snapshot)).toBe('error');
    });

    it('removes proof and effective configuration after an explicit disconnect', async () => {
        await controller.connectBrowser();
        const snapshot = await controller.disconnectBrowser();
        expect(snapshot).toMatchObject({ desiredState: 'off', configurationState: 'not_applied', appliedProxy: null, configurationId: null });
        expect(getConnectionStatus(snapshot)).toBe('off');
    });

    it('keeps traffic blocked throughout configuration and releases it only on success', async () => {
        mocks.enable.mockImplementation(async () => {
            expect(mocks.data.store.blockingState).toBe('active');
            expect(mocks.guard).not.toHaveBeenCalledWith(false);
            return true;
        });
        expect(await controller.connectBrowser()).toMatchObject({ blockingState: 'inactive' });
        expect(mocks.guard.mock.calls.map(([blocked]) => blocked)).toEqual([true, false]);
    });

    it('refuses to enable a proxy when the persistent guard cannot be installed', async () => {
        mocks.guard.mockRejectedValue(new Error('Permission denied'));
        expect(await controller.connectBrowser()).toMatchObject({ desiredState: 'on', blockingState: 'unknown', failureReason: 'blocking_unavailable' });
        expect(mocks.enable).not.toHaveBeenCalled();
    });

    it('restores on intent as blocked when the session is gone after a restart', async () => {
        await controller.connectBrowser();
        mocks.validate.mockResolvedValue({ ok: false, error: 'Login session expired' });
        expect(await controller.initializeConnection()).toMatchObject({ desiredState: 'on', blockingState: 'active', failureReason: 'auth_required' });
    });

    it('selects a server while off without enabling the proxy', async () => {
        const result = await controller.selectServer({ ...selected, id: 'server-2' });
        expect(result.active.id).toBe('server-2');
        expect(result.snapshot.desiredState).toBe('off');
        expect(mocks.enable).not.toHaveBeenCalled();
    });

    it('blocks before persisting a selection and applies its verified proxy before releasing traffic', async () => {
        await controller.connectBrowser();
        const second = { ...selected, id: 'server-2', endpoint: '[2001:db8::1]:51820', proxy_port: 8443 };
        const nextProxy = { host: '2001:db8::1', port: 8443, scheme: 'https' };
        mocks.validate.mockResolvedValue({ ok: true, proxy: nextProxy });
        mocks.enable.mockImplementation(async (applied) => {
            expect(mocks.data.store.blockingState).toBe('active');
            expect(mocks.data.server.active).toEqual(second);
            expect(applied).toEqual(nextProxy);
            return true;
        });
        const { snapshot } = await controller.selectServer(second);
        expect(snapshot).toMatchObject({ effectiveServerId: 'server-2', appliedProxy: nextProxy, blockingState: 'inactive', failureReason: null });
        expect(snapshot.verification.status).toBe('unverified');
    });

    it('reapplies external storage selection changes and ignores list-only updates', async () => {
        await controller.connectBrowser();
        mocks.data.server.active = { ...selected, id: 'server-2' };
        expect(await controller.reconcileServerSelection()).toMatchObject({ effectiveServerId: 'server-2', failureReason: null });
        await controller.reconcileServerSelection();
        expect(mocks.enable).toHaveBeenCalledTimes(2);
    });

    it('keeps the previous effective endpoint blocked when the new server fails', async () => {
        await controller.connectBrowser();
        mocks.enable.mockResolvedValue(false);
        const { snapshot } = await controller.selectServer({ ...selected, id: 'server-2' });
        expect(snapshot).toMatchObject({ effectiveServerId: 'server-1', desiredState: 'on', blockingState: 'active', failureReason: 'proxy_conflict' });
    });

    it('serializes selection with an explicit disconnect', async () => {
        await controller.connectBrowser();
        const [, snapshot] = await Promise.all([
            controller.selectServer({ ...selected, id: 'server-2' }), controller.disconnectBrowser(),
        ]);
        expect(snapshot).toMatchObject({ desiredState: 'off', appliedProxy: null, blockingState: 'inactive' });
    });

    it('rejects invalid selections without touching the current route', async () => {
        await controller.connectBrowser();
        await expect(controller.selectServer({ ...selected, proxy_port: 65536 })).rejects.toThrow('Invalid proxy server');
        expect(mocks.data.server.active).toEqual(selected);
        expect(mocks.enable).toHaveBeenCalledTimes(1);
    });
});
