import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { allowedEdgeProbeURL, edgeProbeConnectSources } from '../utils/edge-probe';
const { parseProbeOrigins } = createRequire(import.meta.url)('../../config/probe-origins.js');

it('allows explicit regional HTTPS origins without broadening connect-src', () => {
    expect(parseProbeOrigins('https://de.example.test, https://de.example.test/,https://regional.example.test:8443')).toEqual(['https://de.example.test', 'https://regional.example.test:8443']);
    expect(parseProbeOrigins()).toEqual([]);
    for (const invalid of ['http://edge.test', 'https://*.test', 'https://user:password@edge.test', 'https://edge.test/path', 'https://edge.test/?x=1', 'https://edge.test/#fragment', 'https:']) {
        expect(() => parseProbeOrigins(invalid)).toThrow();
    }
});

it('scopes new regional hosts and legacy origins to the exact health path in CSP', () => {
    expect(edgeProbeConnectSources('https://vpn.astian.org', [
        'https://de.vpn.astian.org', 'https://legacy.example.net:8443',
    ])).toEqual([
        'https://legacy.example.net:8443/.well-known/midorivpn/edge-health',
        'https://vpn.astian.org:*/.well-known/midorivpn/edge-health',
        'https://*.vpn.astian.org:*/.well-known/midorivpn/edge-health',
    ]);
    for (const baseURL of ['http://vpn.astian.org', 'https://co.uk', 'https://192.0.2.1', 'https://[::1]']) {
        expect(edgeProbeConnectSources(baseURL, [])).toEqual([]);
    }
});

it('accepts previously unknown nodes within the managed DNS namespace', () => {
    const path = '/.well-known/midorivpn/edge-health';
    for (const origin of ['https://vpn.example.test', 'https://us.vpn.example.test', 'https://new.us.vpn.example.test:8443']) {
        expect(allowedEdgeProbeURL(origin + path)?.origin).toBe(origin);
    }
    for (const origin of ['https://vpn.example.test.other.test', 'https://othervpn.example.test', 'http://us.vpn.example.test', 'https://name@us.vpn.example.test']) {
        expect(allowedEdgeProbeURL(origin + path)).toBeNull();
    }
    for (const suffix of ['/', '?', '?mode=1', '#']) {
        expect(allowedEdgeProbeURL(`https://us.vpn.example.test${path}${suffix}`)).toBeNull();
    }
});
