import type { ProxyServer } from './proxy-routing';

export const CONNECTION_SCHEMA_VERSION = 1;
export const MAX_VERIFICATION_AGE_MS = 60_000;

export type ConnectionSnapshot = {
    schemaVersion: number;
    desiredState: 'on' | 'off';
    blockingState: 'active' | 'inactive' | 'unknown';
    configurationState: 'unknown' | 'not_applied' | 'applying' | 'applied' | 'removing' | 'error';
    effectiveServerId: string | null;
    appliedProxy: ProxyServer | null;
    configurationId: string | null;
    appliedAt: number | null;
    verification: {
        status: 'unverified' | 'verified' | 'failed';
        configurationId: string | null;
        checkedAt: number | null;
        expiresAt: number | null;
    };
    failureReason: string | null;
    updatedAt: number;
};

export function unverifiedExit(): ConnectionSnapshot['verification'] {
    return { status: 'unverified', configurationId: null, checkedAt: null, expiresAt: null };
}

export function createConnectionSnapshot(now = Date.now()): ConnectionSnapshot {
    return {
        schemaVersion: CONNECTION_SCHEMA_VERSION,
        desiredState: 'off',
        blockingState: 'inactive',
        configurationState: 'not_applied',
        effectiveServerId: null,
        appliedProxy: null,
        configurationId: null,
        appliedAt: null,
        verification: unverifiedExit(),
        failureReason: null,
        updatedAt: now,
    };
}

export function normalizeConnectionSnapshot(value: unknown, now = Date.now()): ConnectionSnapshot {
    const initial = createConnectionSnapshot(now);
    if (!value || typeof value !== 'object') return initial;
    const raw = value as Record<string, unknown>;
    if (raw.schemaVersion !== CONNECTION_SCHEMA_VERSION) {
        return {
            ...initial,
            desiredState: raw.state === true || raw.desiredState === 'on' ? 'on' : 'off',
            configurationState: raw.state === true || raw.desiredState === 'on' ? 'unknown' : 'not_applied',
        };
    }

    const configStates = ['unknown', 'not_applied', 'applying', 'applied', 'removing', 'error'];
    const proxy = raw.appliedProxy as Partial<ProxyServer> | null;
    const proof = raw.verification as Partial<ConnectionSnapshot['verification']> | null;
    const timestamp = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
    return {
        ...initial,
        desiredState: raw.desiredState === 'on' ? 'on' : 'off',
        blockingState: raw.blockingState === 'active' || raw.blockingState === 'inactive' ? raw.blockingState : 'unknown',
        configurationState: configStates.includes(String(raw.configurationState))
            ? raw.configurationState as ConnectionSnapshot['configurationState'] : 'unknown',
        effectiveServerId: typeof raw.effectiveServerId === 'string' ? raw.effectiveServerId : null,
        appliedProxy: proxy && typeof proxy.host === 'string' && proxy.host.length > 0 &&
            Number.isInteger(proxy.port) && Number(proxy.port) > 0 && Number(proxy.port) <= 65535 &&
            (proxy.scheme === 'http' || proxy.scheme === 'https') ? proxy as ProxyServer : null,
        configurationId: typeof raw.configurationId === 'string' ? raw.configurationId : null,
        appliedAt: timestamp(raw.appliedAt),
        verification: {
            status: proof?.status === 'verified' || proof?.status === 'failed' ? proof.status : 'unverified',
            configurationId: typeof proof?.configurationId === 'string' ? proof.configurationId : null,
            checkedAt: timestamp(proof?.checkedAt),
            expiresAt: timestamp(proof?.expiresAt),
        },
        failureReason: typeof raw.failureReason === 'string' ? raw.failureReason : null,
        updatedAt: timestamp(raw.updatedAt) ?? now,
    };
}

export function getConnectionStatus(value: unknown, now = Date.now()) {
    const snapshot = normalizeConnectionSnapshot(value, now);
    if (snapshot.failureReason === 'auth_required') return 'auth_required';
    if (snapshot.failureReason === 'missing_permissions' || snapshot.failureReason === 'proxy_conflict') return 'conflict';
    if (snapshot.failureReason || snapshot.configurationState === 'error') return 'error';
    if (snapshot.configurationState === 'applying') return 'connecting';
    if (snapshot.configurationState === 'removing') return 'disconnecting';
    if (snapshot.blockingState === 'active') return 'blocked';
    if (snapshot.desiredState === 'off' && snapshot.configurationState === 'not_applied') return 'off';

    const proof = snapshot.verification;
    if (snapshot.desiredState === 'on' && snapshot.configurationState === 'applied' &&
        snapshot.appliedProxy && snapshot.effectiveServerId && snapshot.configurationId &&
        snapshot.appliedAt !== null && snapshot.appliedAt <= now &&
        proof.status === 'verified' && proof.configurationId === snapshot.configurationId &&
        proof.checkedAt !== null && proof.expiresAt !== null &&
        proof.checkedAt >= snapshot.appliedAt && proof.checkedAt <= now &&
        proof.expiresAt > now && proof.expiresAt > proof.checkedAt &&
        proof.expiresAt - proof.checkedAt <= MAX_VERIFICATION_AGE_MS) {
        return 'connected';
    }
    return 'unverified';
}

export function getConnectionPresentation(value: unknown, now = Date.now()) {
    const state = getConnectionStatus(value, now);
    const descriptions = {
        off: ['Not connected', 'Ready when you are.', 'Choose a location and connect your browser.'],
        connecting: ['Connecting…', 'One moment…', 'Applying your browser proxy settings.'],
        disconnecting: ['Disconnecting…', 'One moment…', 'Removing your browser proxy settings.'],
        unverified: ['Not verified', 'Connection not verified.', 'Your browser exit has not been verified.'],
        connected: ['Exit verified', 'Browser exit verified.', 'A recent exit check matched the applied browser route.'],
        auth_required: ['Sign in required', 'Session expired.', 'Sign in again to restore your browser connection.'],
        conflict: ['Connection unavailable', 'Check browser settings.', 'Proxy control or required permissions are unavailable.'],
        error: ['Connection error', 'Connection needs attention.', 'Your browser connection could not be confirmed.'],
        blocked: ['Web requests blocked', 'Connection paused safely.', 'Reconnect or disconnect to resume browser requests.'],
    };
    const [label, heading, defaultDescription] = descriptions[state];
    const snapshot = normalizeConnectionSnapshot(value, now);
    let description = state === 'unverified' && snapshot.configurationState === 'applied'
        ? 'Proxy configured. Your browser exit has not been verified.' : defaultDescription;
    if (snapshot.failureReason === 'server_changed') description = 'Reconnect to apply your selected location. Your browser exit is not verified.';
    if (snapshot.failureReason === 'release_failed') description = 'Your browser proxy settings could not be released.';
    if (snapshot.blockingState === 'active' && !['connecting', 'disconnecting'].includes(state)) {
        description = `Web requests are blocked. ${description}`;
    }
    if (snapshot.failureReason === 'blocking_unavailable') description = 'Browser request blocking is unavailable. Check extension permissions.';
    return {
        state, label, heading, description,
        verified: state === 'connected',
        busy: state === 'connecting' || state === 'disconnecting',
        badgeText: state === 'connected' ? 'ON' : state === 'off' ? '' : state === 'connecting' || state === 'disconnecting' ? '…' : '?',
        badgeColor: state === 'connected' ? '#008558' : state === 'off' ? '#81958a' : '#9B6700',
    };
}
