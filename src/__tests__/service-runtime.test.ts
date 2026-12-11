import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api', () => ({
    api: { get: vi.fn() },
    getAuthSessionKey: vi.fn(),
}));

import { api, getAuthSessionKey } from '../lib/api';
import { ServerManager } from '../service/servers';
import { UserManager } from '../service/user';

const apiGet = vi.mocked(api.get);

function proxyCandidate(id: string) {
    return {
        id,
        name: id,
        protocol: 'proxy',
        probe_url: 'https://vpn.example.test/.well-known/midorivpn/edge-health',
        endpoint: 'proxy.example',
        port: 443,
        priority: 10,
    };
}

describe('background service adapters', () => {
    beforeEach(() => {
        apiGet.mockReset();
        vi.mocked(getAuthSessionKey).mockResolvedValue('account-1');
    });

    it('lists every eligible proxy candidate and refreshes the catalog on demand', async () => {
        const initial = [proxyCandidate('falkenstein'), proxyCandidate('nuremberg')];
        apiGet.mockResolvedValueOnce(initial).mockResolvedValueOnce([...initial, proxyCandidate('boston')]);
        const manager = new ServerManager();

        const first = await manager.loadServers();
        const second = await manager.loadServers();

        expect(first.servers?.map((server) => server.id)).toEqual(['falkenstein', 'nuremberg']);
        expect(second.meta.source).toBe('cache');
        expect(apiGet).toHaveBeenCalledTimes(1);
        expect(apiGet).toHaveBeenCalledWith('/api/v1/control/servers/candidates?protocol=proxy');

        const refreshed = await manager.loadServers(true);
        expect(refreshed.servers?.map((server) => server.id)).toEqual(['falkenstein', 'nuremberg', 'boston']);
    });

    it('does not retain an empty server response for the full cache TTL', async () => {
        apiGet.mockResolvedValue([]);
        const manager = new ServerManager();

        await manager.loadServers();
        await manager.loadServers();

        expect(apiGet).toHaveBeenCalledTimes(2);
    });

    it('shares the cold and explicit catalog loads, then revalidates missing servers only once', async () => {
        const server = proxyCandidate('available');
        apiGet.mockResolvedValue([server]);
        const manager = new ServerManager();
        await Promise.all([manager.loadServers(), manager.loadServers()]);
        expect(apiGet).toHaveBeenCalledTimes(1);
        await manager.loadServers();
        expect(apiGet).toHaveBeenCalledTimes(1);
        await Promise.all([manager.loadServers(true), manager.loadServers(true)]);
        expect(apiGet).toHaveBeenCalledTimes(2);
        await Promise.all([manager.loadServers(false, 'retired'), manager.loadServers(false, 'retired')]);
        expect(apiGet).toHaveBeenCalledTimes(3);
        await manager.loadServers(false, 'retired');
        expect(apiGet).toHaveBeenCalledTimes(3);
    });

    it('discards a previous account catalog response even if it finishes last', async () => {
        let release!: (value: unknown) => void;
        const pending = new Promise((resolve) => { release = resolve; });
        apiGet.mockReturnValueOnce(pending).mockResolvedValueOnce([]);
        const manager = new ServerManager();
        const previous = expect(manager.loadServers()).rejects.toThrow('Login session changed');
        await vi.waitFor(() => expect(apiGet).toHaveBeenCalledOnce());
        vi.mocked(getAuthSessionKey).mockResolvedValue('account-2');
        await expect(manager.loadServers()).resolves.toMatchObject({ servers: [] });
        release([proxyCandidate('previous-account')]);
        await previous;
    });

    it('validates the dedicated failover candidate contract', async () => {
        apiGet.mockResolvedValue([{
            id: 'server-1',
            name: 'Principal',
            location: 'Santo Domingo',
            country_code: 'DO',
            protocol: 'proxy',
            probe_url: 'https://vpn.example.test/.well-known/midorivpn/edge-health',
            endpoint: 'proxy.example',
            port: 443,
            priority: 10,
        }]);
        const manager = new ServerManager();

        await expect(manager.loadProxyCandidates()).resolves.toEqual([
            expect.objectContaining({ id: 'server-1', endpoint: 'proxy.example', port: 443 }),
        ]);
        expect(apiGet).toHaveBeenCalledWith('/api/v1/control/servers/candidates?protocol=proxy');
    });

    it('lists and selects only candidates with approved regional probes', async () => {
        const boston = {
            ...proxyCandidate('boston'), country_code: 'US',
            probe_url: 'https://us.vpn.example.test/.well-known/midorivpn/edge-health',
        };
        const outside = {
            ...proxyCandidate('outside'),
            probe_url: 'https://edge.outside.test/.well-known/midorivpn/edge-health',
        };
        apiGet.mockResolvedValue([outside, boston]);
        const manager = new ServerManager();

        await expect(manager.loadServers()).resolves.toMatchObject({ servers: [expect.objectContaining({ id: 'boston' })] });
        await expect(manager.loadProxyCandidates()).resolves.toMatchObject([expect.objectContaining({ id: 'boston' })]);
        await expect(manager.getManualCandidate('outside')).resolves.toBeNull();
    });

    it('rejects malformed or non-HTTPS failover probes fail-closed', async () => {
        apiGet.mockResolvedValue([{
            id: 'server-1', name: 'Principal', protocol: 'proxy',
            probe_url: 'http://vpn.example.test/.well-known/midorivpn/edge-health',
            endpoint: 'proxy.example', port: 443, priority: 10,
        }]);
        const manager = new ServerManager();
        await expect(manager.loadProxyCandidates()).rejects.toThrow('Invalid proxy candidate');
    });

    it('rejects a candidate endpoint that is a URL instead of a host', async () => {
        apiGet.mockResolvedValue([{
            id: 'server-1', name: 'Principal', protocol: 'proxy',
            probe_url: 'https://vpn.example.test/.well-known/midorivpn/edge-health',
            endpoint: 'https://proxy.example/path', port: 443, priority: 10,
        }]);
        await expect(new ServerManager().loadProxyCandidates()).rejects.toThrow('Invalid proxy candidate');
    });

    it('keeps a manual server pinned while it remains eligible', async () => {
        apiGet.mockResolvedValue([proxyCandidate('other'), proxyCandidate('manual')]);
        const manager = new ServerManager();
        await expect(manager.getManualCandidate('manual')).resolves.toMatchObject({
            id: 'manual', endpoint: 'proxy.example', port: 443,
        });
        apiGet.mockResolvedValueOnce([proxyCandidate('other')]);
        await expect(manager.getManualCandidate('manual')).resolves.toBeNull();
        expect(apiGet).toHaveBeenCalledTimes(2);
    });

    it('normalizes and caches the current user payload', async () => {
        apiGet.mockResolvedValue({ data: { id: 'user-1', email: 'user@example.test' } });
        const manager = new UserManager();

        const first = await manager.loadUser();
        const second = await manager.loadUser();

        expect(first).toEqual({ id: 'user-1', email: 'user@example.test' });
        expect(second).toEqual(first);
        expect(apiGet).toHaveBeenCalledTimes(1);
    });
});
