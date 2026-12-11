import { beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import Auth from '../utils/authentification';
import { loadPkceTransaction } from '../lib/pkce';
import { callbackStorage } from './storage-mock';

vi.hoisted(() => {
    vi.stubEnv('AUTHENTIK_ISSUER', 'https://accounts.example.com/application/o/midori/');
    vi.stubEnv('AUTHENTIK_AUTHORIZATION_URL', 'https://accounts.example.com/application/o/authorize/');
    vi.stubEnv('AUTHENTIK_CLIENT_ID', 'test-extension');
    vi.stubEnv('AUTHENTIK_REDIRECT_URI', 'https://app.example.com/extension/callback');
});

const local: Record<string, unknown> = {};
const session: Record<string, unknown> = {};
const createTab = vi.fn((_tab: { url: string }, callback: () => void) => callback());

beforeEach(() => {
    Object.keys(local).forEach(key => delete local[key]);
    Object.keys(session).forEach(key => delete session[key]);
    createTab.mockClear();
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('chrome', {
        storage: { local: { ...callbackStorage(local), clear: vi.fn() }, session: callbackStorage(session) },
        runtime: { sendMessage: vi.fn((_message, callback) => callback()), lastError: undefined },
        action: { setBadgeText: vi.fn() },
        tabs: { create: createTab },
    });
    vi.spyOn(window, 'close').mockImplementation(() => undefined);
});

it('removes account state and pending OAuth flows without rotating installation identity', async () => {
    const identity = { client_instance_id: '11111111-1111-4111-8111-111111111111', device_type: 'extension' };
    Object.assign(local, { midori_proxy_device_identity_v1: identity, access_token_enc: 'secret', refresh_token_enc: 'secret', store: { state: true }, server: { active: {} }, auth_error: {} });
    session['midori_pkce_transaction_v1:pending'] = { verifier: 'pending-secret' };
    await new Auth().logout();
    expect(local).toEqual({ midori_proxy_device_identity_v1: identity });
    expect(session['midori_pkce_transaction_v1:pending']).toBeUndefined();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'disconnectProxy' }, expect.any(Function));
    expect(chrome.storage.local.clear).not.toHaveBeenCalled();
});

it('opens a new PKCE authorization after signing out with callback-only storage', async () => {
    const auth = new Auth();
    await auth.signIn();
    const first = new URL(createTab.mock.calls[0][0].url);
    const firstState = first.searchParams.get('state')!;
    await expect(loadPkceTransaction(firstState)).resolves.toHaveLength(128);

    await auth.logout();
    await expect(loadPkceTransaction(firstState)).resolves.toBeNull();

    await auth.signIn();
    const second = new URL(createTab.mock.calls[1][0].url);
    const secondState = second.searchParams.get('state')!;
    expect(second.origin + second.pathname).toBe('https://accounts.example.com/application/o/authorize/');
    expect(secondState).not.toBe(firstState);
    const verifier = await loadPkceTransaction(secondState);
    expect(verifier).toHaveLength(128);
    const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier!));
    expect(second.searchParams.get('code_challenge')).toBe(Buffer.from(digest).toString('base64url'));
});
