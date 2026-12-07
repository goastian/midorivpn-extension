import { describe, expect, it, vi } from 'vitest';
import { createFirefoxProxyRouter } from '../utils/proxy';
import { domainBypassList, normalizeDomain, readDomainPolicy } from '../utils/domain-policy';

const policy = readDomainPolicy({
  version: 1,
  exclusions: [
    { domain: 'bücher.example', includeSubdomains: true },
    { domain: 'login.example', includeSubdomains: false },
  ],
});
const cases = [
  ['https://BÜCHER.example/home', true],
  ['https://xn--bcher-kva.example./assets', true],
  ['https://img.private.bücher.example:8443/image.svg', true],
  ['https://notxn--bcher-kva.example/', false],
  ['https://bücher.example.other.test/', false],
  ['https://login.example/', true],
  ['https://login.example./', true],
  ['https://cdn.login.example/asset', false],
  ['https://redirect.example/to', false],
] as const;

describe('domain exclusion policy', () => {
  it.each(['', 'https://example.com', 'user@example.com', '*.example.com', 'example.com:443', '127.0.0.1',
    'example.com/path', 'example.com#anchor', 'example.com\\path', '[::1]', 'bad..example'])('rejects %j', (value) => {
    expect(normalizeDomain(value)).toBe('');
  });

  it('normalizes a DNS name once and rejects unknown policy versions', () => {
    expect(normalizeDomain(' BÜCHER.Example. ')).toBe('xn--bcher-kva.example');
    expect(readDomainPolicy({ ...policy, version: 0 }).exclusions).toEqual([]);
  });

  it('routes each request URL with the same host and label semantics as Chromium fixed bypass rules', async () => {
    const readPolicy = vi.fn(async () => policy);
    const readState = vi.fn(async () => ({ enabled: true, phase: 'retrying', activeServer: null }));
    const router = createFirefoxProxyRouter({
      readPolicy,
      readState,
      now: Date.now,
      hasPermissions: async () => true,
      getCredential: async () => null,
    });
    const patterns = domainBypassList(policy);
    const chromiumBypasses = (host: string) => patterns.some((pattern) =>
      pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern);

    const routes = await Promise.all(cases.map(([url]) => router.handleProxy({ url })));
    for (const [index, [url, direct]] of cases.entries()) {
      expect(routes[index].type === 'direct', url).toBe(direct);
      expect(chromiumBypasses(new URL(url).hostname), url).toBe(direct);
    }
    expect(readPolicy).toHaveBeenCalledOnce();
    expect(readState).toHaveBeenCalledOnce();

    router.applyPolicy(readDomainPolicy(undefined));
    expect(router.handleProxy({ url: cases[0][0] })).toMatchObject({ type: 'https', port: 1 });
    expect(readPolicy).toHaveBeenCalledOnce();
    expect(readState).toHaveBeenCalledOnce();
  });
});
