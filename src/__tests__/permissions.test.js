import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasRequiredVpnPermissions } from '../utils/permissions';

vi.mock('../utils/vars.js', () => ({ isFirefox: false }));
vi.mock('../utils/logger.js', () => ({ default: { warn: vi.fn() } }));
let granted;
beforeEach(() => {
    granted = { permissions: ['proxy', 'tabs', 'webRequest', 'webNavigation', 'declarativeNetRequest', 'webRequestAuthProvider'], origins: ['<all_urls>'] };
    vi.stubGlobal('chrome', {
        runtime: {}, proxy: {}, webRequest: {},
        permissions: { contains: (_required, callback) => callback(false), getAll: (callback) => callback(granted) },
    });
});

describe('required VPN capabilities', () => {
    it('accepts complete host and API grants', async () => {
        expect(await hasRequiredVpnPermissions()).toBe(true);
    });
    it('does not mistake API availability for revoked host access', async () => {
        granted.origins = [];
        expect(await hasRequiredVpnPermissions()).toBe(false);
    });
    it.each(['proxy', 'declarativeNetRequest', 'webRequestAuthProvider'])('rejects missing %s even with all hosts', async (permission) => {
        granted.permissions = granted.permissions.filter((entry) => entry !== permission);
        expect(await hasRequiredVpnPermissions()).toBe(false);
    });
});
