import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import useStore from '../stores/useStore';
import { chromeStoragePlugin } from '../plugins/chromeStoragePlugin';
import { createConnectionSnapshot } from '../utils/connection-state';

let runtime;
let local;
beforeEach(() => {
    const pinia = createPinia();
    pinia.use(chromeStoragePlugin);
    createApp({}).use(pinia);
    setActivePinia(pinia);
    runtime = { sendMessage: vi.fn() };
    local = { get: vi.fn(), set: vi.fn() };
    vi.stubGlobal('chrome', { runtime, storage: { local } });
});

describe('popup connection store', () => {
    it('reads background snapshots without restoring or persisting its own toggle', async () => {
        const store = useStore();
        runtime.sendMessage.mockImplementation((_message, reply) => reply({ success: true, data: {
            ...createConnectionSnapshot(), desiredState: 'on', configurationState: 'applied',
        } }));
        await store.refresh();
        expect(store.snapshot).toMatchObject({ desiredState: 'on', configurationState: 'applied' });
        expect(store.loaded).toBe(true);
        expect(store.$state).not.toHaveProperty('state');
        expect(local.get).not.toHaveBeenCalled();
        expect(local.set).not.toHaveBeenCalled();
    });

    it('sends explicit intent commands and accepts the resulting snapshot', async () => {
        const store = useStore();
        runtime.sendMessage.mockImplementation((message, reply) => reply({ success: true, data: {
            ...createConnectionSnapshot(), desiredState: message.type === 'connectBrowser' ? 'on' : 'off',
        } }));
        await store.setDesiredState('on');
        await store.setDesiredState('on');
        expect(store.snapshot.desiredState).toBe('on');
        expect(runtime.sendMessage).toHaveBeenNthCalledWith(2, { type: 'connectBrowser' }, expect.any(Function));
        await store.setDesiredState('off');
        expect(store.snapshot.desiredState).toBe('off');
        expect(local.set).not.toHaveBeenCalled();
    });

    it('keeps status unavailable when the background cannot be reached', async () => {
        const store = useStore();
        runtime.lastError = { message: 'Background unavailable' };
        runtime.sendMessage.mockImplementation((_message, reply) => reply());
        await expect(store.refresh()).rejects.toThrow('Background unavailable');
        expect(store.loaded).toBe(false);
    });
});
