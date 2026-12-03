import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createProxyAuthHandler, registerProxyAuthentication } from '../background/proxy-auth';
import { createConnectionSnapshot } from '../utils/connection-state';

const challenge = { isProxy: true, requestId: 'request-1', challenger: { host: 'proxy.example', port: 443 } };
let snapshot, readSnapshot, getToken, refreshToken, onFailure, handler;
beforeEach(() => {
    snapshot = { ...createConnectionSnapshot(), desiredState: 'on', configurationState: 'applied',
        appliedProxy: { host: 'proxy.example', port: 443, scheme: 'https' }, configurationId: 'current' };
    readSnapshot = vi.fn(async () => structuredClone(snapshot));
    getToken = vi.fn(async () => 'fixture-token');
    refreshToken = vi.fn(async () => {});
    onFailure = vi.fn(async () => {});
    handler = createProxyAuthHandler({ readSnapshot, getToken, refreshToken, onFailure, timeoutMs: 30 });
});

describe('proxy authentication', () => {
    it.each(['http', 'https', 'ws', 'wss'])('authenticates %s at the same authorized proxy endpoint', async (protocol) => {
        expect(await handler({ ...challenge, url: `${protocol}://destination.example/resource` })).toHaveProperty('authCredentials');
    });
    it('does not release proxy credentials for unsupported protocols', async () => {
        expect(await handler({ ...challenge, url: 'ftp://destination.example/' })).toEqual({ cancel: true });
        expect(getToken).not.toHaveBeenCalled();
    });
    it('responds to an authorized proxy with credentials', async () => {
        expect(await handler(challenge)).toEqual({ authCredentials: { username: 'midorivpn', password: 'fixture-token' } });
        expect(refreshToken).not.toHaveBeenCalled();
    });

    it('leaves web 401 challenges untouched', async () => {
        expect(await handler({ ...challenge, isProxy: false })).toEqual({});
        expect(getToken).not.toHaveBeenCalled();
    });

    it.each([{ host: 'other.example', port: 443 }, { host: 'proxy.example', port: 8443 }])('never sends credentials to another proxy: %o', async (challenger) => {
        expect(await handler({ ...challenge, challenger })).toEqual({ cancel: true });
        expect(getToken).not.toHaveBeenCalled();
    });

    it('cancels after two attempts, then forgets completed requests', async () => {
        await handler(challenge);
        await handler(challenge);
        expect(refreshToken).toHaveBeenCalledTimes(1);
        expect(await handler(challenge)).toEqual({ cancel: true });
        expect(getToken).toHaveBeenCalledTimes(2);
        handler.completed(challenge);
        expect(await handler(challenge)).toHaveProperty('authCredentials');
    });

    it('never sends credentials after off intent, failed session, or blocking', async () => {
        snapshot.desiredState = 'off';
        expect(await handler(challenge)).toEqual({ cancel: true });
        snapshot.desiredState = 'on';
        snapshot.failureReason = 'auth_required';
        expect(await handler(challenge)).toEqual({ cancel: true });
        snapshot.failureReason = null;
        snapshot.blockingState = 'active';
        expect(await handler(challenge)).toEqual({ cancel: true });
        expect(getToken).not.toHaveBeenCalled();
    });

    it('rechecks the route after awaiting credentials', async () => {
        getToken.mockImplementation(async () => { snapshot.configurationId = 'replacement'; return 'fixture-token'; });
        expect(await handler(challenge)).toEqual({ cancel: true });
    });

    it('times out without later returning credentials', async () => {
        let release;
        getToken.mockReturnValue(new Promise((resolve) => { release = resolve; }));
        expect(await handler(challenge)).toEqual({ cancel: true });
        await vi.waitFor(() => expect(onFailure).toHaveBeenCalledWith('proxy_auth_timeout'));
        release('too-late');
    });

    it('blocks instead of opening direct when there is no usable session', async () => {
        getToken.mockResolvedValue(null);
        expect(await handler(challenge)).toEqual({ cancel: true });
        await vi.waitFor(() => expect(onFailure).toHaveBeenCalledWith('proxy_auth_failed'));
    });
});

describe('browser authentication registration', () => {
    const api = () => ({ onAuthRequired: { addListener: vi.fn() }, onCompleted: { addListener: vi.fn() }, onErrorOccurred: { addListener: vi.fn() } });
    it('uses blocking and the Promise handler on Firefox', () => {
        const webRequest = api();
        registerProxyAuthentication(webRequest, true, handler);
        expect(webRequest.onAuthRequired.addListener).toHaveBeenCalledWith(handler, { urls: ['<all_urls>'] }, ['blocking']);
    });
    it('uses asyncBlocking and settles the Chrome callback once without returning a Promise', async () => {
        const webRequest = api();
        registerProxyAuthentication(webRequest, false, handler);
        const [listener, filter, options] = webRequest.onAuthRequired.addListener.mock.calls[0];
        expect(options).toEqual(['asyncBlocking']);
        expect(filter).toEqual({ urls: ['<all_urls>'] });
        const callback = vi.fn();
        expect(listener(challenge, callback)).toBeUndefined();
        await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
        expect(callback).toHaveBeenCalledWith({ authCredentials: { username: 'midorivpn', password: 'fixture-token' } });
    });
    it('cancels once if an async handler throws', async () => {
        const webRequest = api();
        const failing = Object.assign(vi.fn().mockRejectedValue(new Error('Failed')), { completed: vi.fn() });
        registerProxyAuthentication(webRequest, false, failing);
        const callback = vi.fn();
        webRequest.onAuthRequired.addListener.mock.calls[0][0](challenge, callback);
        await vi.waitFor(() => expect(callback).toHaveBeenCalledExactlyOnceWith({ cancel: true }));
    });

    it('restores removed listeners without duplicating the Chrome callback', () => {
        const event = () => {
            const listeners = new Set();
            return { listeners, hasListener: (listener) => listeners.has(listener), addListener: vi.fn((listener) => listeners.add(listener)) };
        };
        const webRequest = { onAuthRequired: event(), onCompleted: event(), onErrorOccurred: event() };
        registerProxyAuthentication(webRequest, false, handler);
        registerProxyAuthentication(webRequest, false, handler);
        expect(webRequest.onAuthRequired.addListener).toHaveBeenCalledTimes(1);
        webRequest.onAuthRequired.listeners.clear();
        registerProxyAuthentication(webRequest, false, handler);
        expect(webRequest.onAuthRequired.addListener).toHaveBeenCalledTimes(2);
        expect(webRequest.onCompleted.addListener).toHaveBeenCalledTimes(1);
    });
});
