import { describe, expect, it } from 'vitest';
import { currentBypassDomains, setProbeBypassURLs } from '../utils/proxy';

describe('dynamic probe bypass', () => {
  it('allows only approved HTTPS edge-health hosts outside the proxy', () => {
    setProbeBypassURLs([
      'https://edge-a.vpn.example.test/.well-known/midorivpn/edge-health',
      'https://edge-a.vpn.example.test/.well-known/midorivpn/edge-health',
      'https://edge-b.vpn.example.test/.well-known/midorivpn/edge-health',
      'http://insecure.vpn.example.test/.well-known/midorivpn/edge-health',
      'https://wrong.vpn.example.test/health',
      'https://edge.outside.test/.well-known/midorivpn/edge-health',
      'not-a-url',
    ]);
    const bypass = currentBypassDomains();
    expect(bypass).toContain('edge-a.vpn.example.test');
    expect(bypass).toContain('edge-b.vpn.example.test');
    expect(bypass.filter((entry) => entry === 'edge-a.vpn.example.test')).toHaveLength(1);
    expect(bypass).not.toContain('insecure.vpn.example.test');
    expect(bypass).not.toContain('wrong.vpn.example.test');
    expect(bypass).not.toContain('edge.outside.test');
  });
});
