import { getConnectionStatus, normalizeConnectionSnapshot } from './connection-state';

const LEGACY_MIDORI_PRIVACY_EXTENSION_IDS = new Set([
    'midori-protection@astian.org',
    'pimgloaejdgobcgjahbgippfilfdpcfa',
]);

const MIDORI_VPN_STATUS_ACTION = 'get-midori-vpn-status';

type PrivacyStatusMessage = {
    action?: string;
    source?: string;
};

type MessageSender = {
    id?: string;
};

type VpnStorage = {
    store?: {
        [key: string]: unknown;
    };
};

export function isTrustedMidoriPrivacyRequest(
    message: PrivacyStatusMessage | undefined,
    sender: MessageSender | undefined,
) {
    return message?.action === MIDORI_VPN_STATUS_ACTION &&
        message?.source === 'midori-protection' &&
        LEGACY_MIDORI_PRIVACY_EXTENSION_IDS.has(sender?.id || '');
}

export function getMidoriPrivacyStatus(
    storage: VpnStorage | undefined,
    now = Date.now(),
) {
    const snapshot = normalizeConnectionSnapshot(storage?.store, now);
    const state = getConnectionStatus(snapshot, now);
    const exitVerified = state === 'connected';
    return {
        schemaVersion: snapshot.schemaVersion,
        state,
        desiredState: snapshot.desiredState,
        configurationState: snapshot.configurationState,
        exitVerified,
        lastVerifiedAt: exitVerified ? snapshot.verification.checkedAt : null,
        verificationExpiresAt: exitVerified ? snapshot.verification.expiresAt : null,
        updatedAt: snapshot.updatedAt,
    };
}
