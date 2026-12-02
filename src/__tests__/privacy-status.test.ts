import { describe, expect, it } from 'vitest';
import {
  getMidoriPrivacyStatus,
  isTrustedMidoriPrivacyRequest,
} from '../utils/privacy-status';
import { createConnectionSnapshot } from '../utils/connection-state';

const request = {
  action: 'get-midori-vpn-status',
  source: 'midori-protection',
};

describe('Midori Privacy status bridge', () => {
  it('accepts the Firefox Midori Privacy identity', () => {
    expect(isTrustedMidoriPrivacyRequest(request, {
      id: 'midori-protection@astian.org',
    })).toBe(true);
  });

  it('rejects unknown senders and malformed requests', () => {
    expect(isTrustedMidoriPrivacyRequest(request, {
      id: 'unknown@example.org',
    })).toBe(false);
    expect(isTrustedMidoriPrivacyRequest({ ...request, source: 'other' }, {
      id: 'midori-protection@astian.org',
    })).toBe(false);
  });

  it('reports legacy intent without claiming a verified exit', () => {
    expect(getMidoriPrivacyStatus({ store: { state: true } }, 42)).toMatchObject({
      schemaVersion: 1, state: 'unverified', desiredState: 'on',
      configurationState: 'unknown', exitVerified: false, lastVerifiedAt: null,
    });
    expect(getMidoriPrivacyStatus({ store: { state: false } }, 42).state).toBe('off');
  });

  it('exposes only the minimal versioned status, without endpoints or secrets', () => {
    const store = {
      ...createConnectionSnapshot(42), desiredState: 'on', configurationState: 'applied',
      effectiveServerId: 'private-server', appliedProxy: { host: 'proxy.example', port: 443, scheme: 'https' },
      configurationId: 'current', appliedAt: 100,
      verification: { status: 'verified', configurationId: 'current', checkedAt: 200, expiresAt: 1_000 },
    };
    expect(getMidoriPrivacyStatus({ store }, 300)).toEqual({
      schemaVersion: 1, state: 'connected', desiredState: 'on', configurationState: 'applied',
      exitVerified: true, lastVerifiedAt: 200, verificationExpiresAt: 1_000, updatedAt: 42,
    });
    expect(getMidoriPrivacyStatus({ store }, 1_000)).toMatchObject({
      state: 'unverified', exitVerified: false, lastVerifiedAt: null, verificationExpiresAt: null,
    });
  });

  it('does not pretend that the integrated desktop blocker is an extension sender', () => {
    expect(isTrustedMidoriPrivacyRequest(request, {})).toBe(false);
    expect(isTrustedMidoriPrivacyRequest(request, { id: 'midori-desktop' })).toBe(false);
  });
});
