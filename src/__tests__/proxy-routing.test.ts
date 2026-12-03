import { describe, it, expect } from 'vitest';
import { resolveProxyServer, buildBypassDomains } from '../utils/proxy-routing';

describe('resolveProxyServer', () => {
    it('returns null when active server is missing', () => {
        expect(resolveProxyServer(null)).toBeNull();
        expect(resolveProxyServer(undefined)).toBeNull();
    });

    it('returns null when supports_proxy is false', () => {
        expect(resolveProxyServer({ endpoint: '1.2.3.4', supports_proxy: false })).toBeNull();
    });

    it('strips port suffix from endpoint and uses proxy_port', () => {
        expect(resolveProxyServer({ endpoint: '1.2.3.4:51820', proxy_port: 443 }))
            .toEqual({ host: '1.2.3.4', port: 443, scheme: 'https' });
    });

    it('falls back to host when endpoint is missing', () => {
        expect(resolveProxyServer({ host: 'vpn.example.com' }))
            .toEqual({ host: 'vpn.example.com', port: 443, scheme: 'https' });
    });

    it('returns https scheme for port 443 or explicit https proxy_scheme', () => {
        expect(resolveProxyServer({ host: 'vpn.example.com', proxy_port: 443 }))
            .toEqual({ host: 'vpn.example.com', port: 443, scheme: 'https' });
        expect(resolveProxyServer({ host: 'vpn.example.com', proxy_port: 8443, proxy_scheme: 'https' }))
            .toEqual({ host: 'vpn.example.com', port: 8443, scheme: 'https' });
    });

    it('returns null for invalid port', () => {
        expect(resolveProxyServer({ endpoint: '1.2.3.4', proxy_port: 'NaN' as any })).toBeNull();
        expect(resolveProxyServer({ endpoint: '1.2.3.4', proxy_port: -1 })).toBeNull();
    });

    it('returns null when both endpoint and host are empty', () => {
        expect(resolveProxyServer({ endpoint: '', host: '' })).toBeNull();
    });

    it('coerces string ports to numbers', () => {
        expect(resolveProxyServer({ endpoint: 'h.example', proxy_port: '3128' }))
            .toEqual({ host: 'h.example', port: 3128, scheme: 'https' });
    });

    it.each(['2001:db8::1', '[2001:db8::1]', '[2001:db8::1]:51820'])(
        'preserves the IPv6 address in %s', (endpoint) => {
            expect(resolveProxyServer({ endpoint, proxy_port: 65535 }))
                .toEqual({ host: '2001:db8::1', port: 65535, scheme: 'https' });
        });

    it.each([0, 65536, 443.5, Infinity, NaN, '', ' ', '1e3', '0x1bb', '443.0', true])(
        'rejects invalid proxy port %s', (proxy_port) => {
            expect(resolveProxyServer({ host: 'proxy.example', proxy_port: proxy_port as any })).toBeNull();
        });

    it.each(['https://proxy.example', 'user:pass@proxy.example', 'proxy.example/path', 'proxy.example#x',
        'proxy.example?', 'proxy.example:', 'proxy.example:65536', '[::1]:0', '[::1', '::bad::',
        'bad host', 'proxy\\example', 'proxy.example\n', 'bad_host', '-bad.example', '256.1.2.3', '[example.com]']) (
        'rejects malformed endpoint %s', (endpoint) => {
            expect(resolveProxyServer({ endpoint })).toBeNull();
        });

    it('rejects unrecognized schemes and plaintext remote proxies', () => {
        expect(resolveProxyServer({ host: 'proxy.example', proxy_scheme: 'socks5' })).toBeNull();
        expect(resolveProxyServer({ host: 'proxy.example', proxy_scheme: 'http' })).toBeNull();
        expect(resolveProxyServer({ host: '[::1]', proxy_scheme: 'http' }))
            .toEqual({ host: '::1', port: 443, scheme: 'http' });
    });
});

describe('buildBypassDomains', () => {
    it('always includes localhost and 127.0.0.1', () => {
        expect(buildBypassDomains()).toEqual(['localhost', '127.0.0.1']);
    });

    it('adds hostnames from valid URLs', () => {
        const out = buildBypassDomains({
            apiUrl: 'https://api.example.com/api',
            authentikIssuer: 'https://auth.example.com/application/o/x',
        });
        expect(out).toContain('api.example.com');
        expect(out).toContain('auth.example.com');
        expect(out).toContain('localhost');
    });

    it('ignores invalid URLs silently', () => {
        const out = buildBypassDomains({ apiUrl: 'not a url', authentikIssuer: '' });
        expect(out).toEqual(['localhost', '127.0.0.1']);
    });
});
