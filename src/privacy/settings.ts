export const PRIVACY_SETTINGS_KEY = 'midori_privacy_settings_v1';

export const privacyFeatures = ['cookies', 'notifications', 'webRTC', 'location', 'timeZone', 'language', 'userAgent', 'workers'] as const;
export type PrivacyFeature = typeof privacyFeatures[number];
export type PrivacySettings = Record<PrivacyFeature, boolean>;
export type PrivacyState = 'off' | 'active' | 'permission' | 'disconnected' | 'unknownRegion' | 'conflict' | 'error';

export function readPrivacySettings(value: unknown): PrivacySettings {
    const stored = value as Partial<PrivacySettings> | null;
    return Object.fromEntries(privacyFeatures.map(feature => [feature, stored?.[feature] === true])) as PrivacySettings;
}

export function isPrivacyFeature(value: unknown): value is PrivacyFeature {
    return privacyFeatures.includes(value as PrivacyFeature);
}

export function optionalPrivacyPermission(feature: PrivacyFeature, firefox: boolean): string | undefined {
    if (feature === 'webRTC') return 'privacy';
    if (feature === 'cookies') return 'cookies';
    if (feature === 'notifications') return firefox ? 'browserSettings' : 'contentSettings';
    if (!firefox && ['location', 'timeZone', 'language', 'workers', 'userAgent'].includes(feature)) {
        return 'scripting';
    }
    return undefined;
}
