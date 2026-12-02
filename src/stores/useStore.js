import { defineStore } from 'pinia';
import { createConnectionSnapshot, normalizeConnectionSnapshot } from '../utils/connection-state';

function sendCommand(type) {
    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type }, (response) => {
            if (chrome.runtime.lastError || !response?.success) {
                reject(new Error(chrome.runtime.lastError?.message || response?.error || 'Connection status unavailable'));
                return;
            }
            resolve(response.data);
        });
    });
}

const useStore = defineStore('store', {
    state: () => ({ snapshot: createConnectionSnapshot(), loaded: false }),
    actions: {
        applySnapshot(value) {
            this.snapshot = normalizeConnectionSnapshot(value);
            this.loaded = true;
        },
        async refresh() {
            this.applySnapshot(await sendCommand('getConnectionSnapshot'));
        },
        async setDesiredState(desiredState) {
            this.applySnapshot(await sendCommand(desiredState === 'on' ? 'connectBrowser' : 'disconnectBrowser'));
        },
    },
    getters: {
        persistFields: () => [],
    },
});

export default useStore;
