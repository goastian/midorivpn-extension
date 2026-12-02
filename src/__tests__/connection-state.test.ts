import { describe, expect, it } from 'vitest';
import {
    createConnectionSnapshot, getConnectionPresentation, getConnectionStatus,
    normalizeConnectionSnapshot, type ConnectionSnapshot,
} from '../utils/connection-state';

function verifiedSnapshot(): ConnectionSnapshot {
    return {
        ...createConnectionSnapshot(100),
        desiredState: 'on', configurationState: 'applied',
        effectiveServerId: 'server-1', appliedProxy: { host: 'proxy.example', port: 443, scheme: 'https' },
        configurationId: 'application-1', appliedAt: 100,
        verification: { status: 'verified', configurationId: 'application-1', checkedAt: 200, expiresAt: 1_000 },
    };
}

describe('connection evidence', () => {
    it('migrates a legacy toggle as intent without inventing configuration or proof', () => {
        const snapshot = normalizeConnectionSnapshot({ state: true }, 100);
        expect(snapshot).toMatchObject({ desiredState: 'on', configurationState: 'unknown', appliedProxy: null });
        expect(snapshot).not.toHaveProperty('state');
        expect(getConnectionStatus(snapshot, 300)).toBe('unverified');
        expect(getConnectionStatus({ state: false }, 300)).toBe('off');
    });

    it('does not equate applying a configuration with verifying its exit', () => {
        const snapshot = verifiedSnapshot();
        snapshot.verification.status = 'unverified';
        expect(getConnectionStatus(snapshot, 300)).toBe('unverified');
        expect(getConnectionPresentation(snapshot, 300)).toMatchObject({ verified: false, badgeText: '?', label: 'Not verified' });
    });

    it('reserves the successful presentation for a recent proof of this configuration', () => {
        const status = getConnectionPresentation(verifiedSnapshot(), 300);
        expect(status).toMatchObject({ state: 'connected', verified: true, badgeText: 'ON' });
    });

    it.each([
        ['expired', { checkedAt: 200, expiresAt: 300 }],
        ['future', { checkedAt: 400, expiresAt: 1_000 }],
        ['before application', { checkedAt: 50, expiresAt: 1_000 }],
        ['another configuration', { configurationId: 'old-application' }],
        ['unbounded lifetime', { expiresAt: 1_000_000 }],
        ['invalid timestamp', { expiresAt: Number.NaN }],
        ['failed probe', { status: 'failed' }],
    ])('rejects %s evidence', (_label, patch) => {
        const snapshot = verifiedSnapshot();
        Object.assign(snapshot.verification, patch);
        expect(getConnectionPresentation(snapshot, 300).verified).toBe(false);
    });

    it.each(['unknown', 'applying', 'removing', 'error'])('rejects proof when configuration is %s', (state) => {
        const snapshot = { ...verifiedSnapshot(), configurationState: state };
        expect(getConnectionPresentation(snapshot, 300).verified).toBe(false);
    });

    it.each(['auth_required', 'missing_permissions', 'proxy_conflict', 'proxy_error', 'server_changed'])('removes success on %s', (failureReason) => {
        const snapshot = { ...verifiedSnapshot(), failureReason };
        expect(getConnectionPresentation(snapshot, 300)).toMatchObject({ verified: false, badgeText: '?' });
    });

    it('does not trust unknown schemas or incomplete applied configurations', () => {
        expect(getConnectionStatus({ ...verifiedSnapshot(), schemaVersion: 999 }, 300)).toBe('unverified');
        expect(getConnectionStatus({ ...verifiedSnapshot(), appliedProxy: null }, 300)).toBe('unverified');
        expect(getConnectionStatus({ ...verifiedSnapshot(), effectiveServerId: null }, 300)).toBe('unverified');
    });

    it('does not show off when releasing the previous proxy failed', () => {
        const snapshot = { ...verifiedSnapshot(), desiredState: 'off', failureReason: 'release_failed' };
        expect(getConnectionStatus(snapshot, 300)).toBe('error');
    });
});
