<template>
    <div :aria-busy="loading">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p class="privacy-help">{{ t.refresh }}</p>
        <ul v-if="snapshot" class="privacy-list">
            <li v-for="feature in features" :key="feature" class="privacy-card">
                <label class="privacy-switch">
                    <span>{{ t[feature][0] }}</span>
                    <input
                        type="checkbox"
                        role="switch"
                        :checked="snapshot.settings[feature]"
                        :disabled="saving"
                        :aria-describedby="`privacy-info-${feature}`"
                        @change="update(feature, $event.target)"
                    >
                </label>
                <div :id="`privacy-info-${feature}`" class="privacy-description">
                    <p>{{ t[feature][1] }}</p>
                    <p v-if="firefox && feature === 'notifications'">{{ t.notificationsFirefox }}</p>
                    <p v-if="snapshot.states[feature] !== 'off'" role="status">
                        {{ t[snapshot.states[feature]] }}
                        <button
                            v-if="snapshot.states[feature] === 'permission'"
                            type="button"
                            class="text-action"
                            :disabled="saving"
                            @click="requestPermission(feature)"
                        >
                            {{ grantLabel }}
                        </button>
                    </p>
                </div>
            </li>
        </ul>
    </div>
</template>

<script>
import browser from 'webextension-polyfill';
import { popupMessages, popupLocale } from '../i18n/popup';
import { privacyMessages } from '../i18n/privacy';
import { optionalPrivacyPermission, privacyFeatures, PRIVACY_SETTINGS_KEY } from '../privacy/settings';
import { sendBackgroundMessage } from '../utils/background-message';

export default {
    data() {
        return {
            t: privacyMessages, features: privacyFeatures, firefox: process.env.BROWSER === 'firefox',
            grantLabel: { en: 'Allow', es: 'Permitir', pt: 'Permitir' }[popupLocale],
            snapshot: null, loading: true, saving: false, error: '',
        };
    },
    mounted() {
        chrome.storage.onChanged.addListener(this.changed);
        void this.load();
    },
    beforeUnmount() {
        chrome.storage.onChanged.removeListener(this.changed);
    },
    methods: {
        changed(changes, area) {
            if (area === 'local' && (changes[PRIVACY_SETTINGS_KEY] || changes.midori_proxy_failover_v1)) {
                void this.load();
            }
        },
        async load() {
            try { this.snapshot = await sendBackgroundMessage({ type: 'getPrivacySettings' }); }
            catch { this.error = popupMessages.saveError; }
            finally { this.loading = false; }
        },
        allow(feature) {
            const permission = optionalPrivacyPermission(feature, this.firefox);
            return permission ? browser.permissions.request({ permissions: [permission] }) : Promise.resolve(true);
        },
        async requestPermission(feature) {
            this.saving = true;
            this.error = '';
            try { await this.allow(feature); await this.load(); }
            catch { this.error = this.t.permission; }
            finally { this.saving = false; }
        },
        async update(feature, input) {
            this.saving = true;
            this.error = '';
            const enabled = input.checked;
            try {
                if (enabled && !(await this.allow(feature))) {
                    input.checked = this.snapshot.settings[feature];
                    this.error = this.t.permission;
                    return;
                }
                this.snapshot = await sendBackgroundMessage({ type: 'updatePrivacySetting', feature, enabled });
            } catch {
                input.checked = this.snapshot.settings[feature];
                this.error = popupMessages.saveError;
            } finally {
                this.saving = false;
            }
        },
    },
};
</script>

<style scoped>
.privacy-help { margin: .3rem 0 .65rem; color: var(--text-muted); }
.privacy-list { display: grid; gap: .5rem; list-style: none; padding: 0; margin: 0; }
.privacy-card { border: 1px solid var(--border-color); border-radius: .55rem; overflow: hidden; }
.privacy-switch {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .5rem;
    min-height: 2.4rem;
    padding: .35rem .55rem;
    background: var(--accent-tint);
    color: var(--text-main);
    font-weight: 650;
    cursor: pointer;
}
.privacy-switch input {
    appearance: none;
    display: grid;
    align-items: center;
    flex: 0 0 2rem;
    height: 1.15rem;
    margin: 0;
    border: 1px solid var(--border-strong);
    border-radius: 1rem;
    background: #fff;
    cursor: inherit;
}
.privacy-switch input::before {
    content: '';
    display: block;
    width: .75rem;
    height: .75rem;
    margin: 0 .15rem;
    border-radius: 50%;
    background: var(--text-muted);
}
.privacy-switch input:checked { background: var(--accent-ink); border-color: var(--accent-ink); justify-content: end; }
.privacy-switch input:checked::before { background: #fff; }
.privacy-switch input:disabled { opacity: .6; }
.privacy-description { padding: .4rem .55rem; color: var(--text-muted); line-height: 1.35; }
.privacy-description p { margin: 0; }
.privacy-description p + p { margin-top: .3rem; }
.privacy-description [role="status"] { font-weight: 600; }
</style>
