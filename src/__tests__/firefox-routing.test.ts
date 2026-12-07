import { describe, expect, it, vi } from 'vitest';
import { createFirefoxProxyRouter, type ProxyDecision } from '../utils/proxy';

const activeServer = {
  id: 'edge',
  transports: [{ protocol: 'proxy', host: 'edge.example', port: 443, enabled: true, health_status: 'healthy' }],
};
const route = { url: 'https://origin.example/resource' };
const blocked = { type: 'https', host: '127.0.0.1', port: 1 };

function setup() {
  const dependencies = {
    readState: vi.fn(async () => ({ enabled: true, phase: 'connected', activeServer })),
    hasPermissions: vi.fn(async () => true),
    getCredential: vi.fn(async () => ({ token: 'scoped', expiresAt: 600 })),
    now: vi.fn(() => 500),
  };
  return { dependencies, router: createFirefoxProxyRouter(dependencies) };
}

describe('Firefox background routing snapshot', () => {
  it('shares a cold read across 100 requests and routes a warm page synchronously', async () => {
    const { dependencies, router } = setup();
    const resources = Array.from({ length: 100 }, (_, index) => ({ url: route.url + index }));
    const results = await Promise.all(resources.map(router.handleProxy));
    expect(results).toHaveLength(100);
    expect(results.every(({ password }) => password === 'scoped')).toBe(true);
    for (const resource of resources) {
      expect(router.handleProxy(resource)).toMatchObject({ host: 'edge.example', password: 'scoped' });
    }
    expect(dependencies.readState).toHaveBeenCalledOnce();
    expect(dependencies.hasPermissions).toHaveBeenCalledOnce();
    expect(dependencies.getCredential).toHaveBeenCalledExactlyOnceWith('edge');
  });

  it('blocks a stale in-flight credential after invalidation and follows the new permissions', async () => {
    const { dependencies, router } = setup();
    let release!: (value: { token: string; expiresAt: number }) => void;
    dependencies.getCredential.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const pending = router.handleProxy(route) as Promise<ProxyDecision>;
    await vi.waitFor(() => expect(dependencies.getCredential).toHaveBeenCalledOnce());
    router.invalidate();
    dependencies.hasPermissions.mockResolvedValue(false);
    await expect(router.handleProxy(route)).resolves.toMatchObject(blocked);
    release({ token: 'stale', expiresAt: 600 });
    await expect(pending).resolves.toMatchObject(blocked);
  });

  it('renews at expiry once for concurrent requests and blocks during selection', async () => {
    const { dependencies, router } = setup();
    await router.handleProxy(route);
    dependencies.now.mockReturnValue(600);
    dependencies.getCredential.mockResolvedValue({ token: 'renewed', expiresAt: 900 });
    const updated = await Promise.all(Array.from({ length: 20 }, () => router.handleProxy(route)));
    expect(updated.every(({ password }) => password === 'renewed')).toBe(true);
    expect(dependencies.getCredential).toHaveBeenCalledTimes(2);
    router.block();
    expect(router.handleProxy(route)).toMatchObject(blocked);
    expect(router.handleProxy({ url: 'http://localhost/fixture' })).toEqual({ type: 'direct' });
  });
});
