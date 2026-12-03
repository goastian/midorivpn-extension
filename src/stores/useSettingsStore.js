import { defineStore } from 'pinia';

const useSettingsStore = defineStore('settings', {
    state: () => ({ preferences: { webRtcProtection: false, reducePrediction: false }, effective: {}, busy: false }),
    getters: {
        persistFields() {
            return [];
        },
    },
    actions: {
        async command(type, patch) {
            this.busy = true;
            try {
                const response = await new Promise((resolve, reject) => chrome.runtime.sendMessage({ type, patch }, result => {
                    if (chrome.runtime.lastError || !result?.success) reject(new Error(chrome.runtime.lastError?.message || result?.error));
                    else resolve(result.data);
                }));
                this.preferences = response.preferences;
                this.effective = response.effective;
            } finally { this.busy = false; }
        },
        load() { return this.command('getBrowserSettings'); },
        update(patch) { return this.command('updateBrowserSettings', patch); },
    },
});

export default useSettingsStore;
