<template>
    <section v-if="section" class="menu-pane">
        <button ref="back" type="button" class="text-action" @click="showSection('')">{{ t.back }}</button>
        <h2>{{ section === 'rules' ? t.exclusions : section === 'privacy' ? privacy.section : t.settings }}</h2>
        <SiteRuleEditor v-if="section === 'rules'" :route-for="routeFor" />
        <PrivacySettings v-else-if="section === 'privacy'" />
        <div v-else>
            <div class="field">
                <label for="browser-startup">{{ t.startup }}</label>
                <select
                    id="browser-startup"
                    :value="vpn.preferences.startup"
                    :disabled="savingPreferences"
                    @change="savePreferences({ startup: $event.target.value }, $event.target)"
                >
                    <option value="resume">{{ t.startupResume }}</option>
                    <option value="connect">{{ t.startupConnect }}</option>
                    <option value="off">{{ t.startupOff }}</option>
                </select>
            </div>
            <div v-if="!vpn.privateWindow">
                <label class="option-label">
                    <input
                        type="checkbox"
                        :checked="vpn.preferences.rememberRecent"
                        :disabled="savingPreferences"
                        @change="savePreferences({ rememberRecent: $event.target.checked }, $event.target)"
                    >
                    {{ t.rememberRecent }}
                </label>
                <button
                    type="button"
                    class="secondary"
                    :disabled="!vpn.preferences.recents.length || savingPreferences"
                    @click="savePreferences({ type: 'clearRecentLocations' })"
                >
                    {{ t.clearRecent }}
                </button>
            </div>
            <p class="error" role="alert">{{ error }}</p>
        </div>
    </section>
    <div v-else>
        <div class="profile">
            <strong>{{ user.name || t.user }}</strong>
            <span v-if="user.email" class="muted">{{ user.email }}</span>
            <small>{{ t.account }}</small>
        </div>
        <div class="menu-pane column">
            <button ref="rules" type="button" class="menu-item" @click="showSection('rules')">{{ t.exclusions }}</button>
            <button ref="privacy" type="button" class="menu-item" @click="showSection('privacy')">{{ privacy.section }}</button>
            <button ref="settings" type="button" class="menu-item" @click="showSection('settings')">{{ t.settings }}</button>
            <button type="button" class="menu-item" @click="account">{{ t.manageAccount }}</button>
            <button v-if="showDesktopDownload" type="button" class="menu-item" @click="openDesktop">{{ t.downloadDesktop }}</button>
            <button type="button" class="menu-item logout" @click="logout">{{ t.logout }}</button>
            <p class="error" role="alert">{{ logoutError }}</p>
        </div>
    </div>
</template>

<script>
import { defineAsyncComponent } from 'vue';
import SiteRuleEditor from './SiteRuleEditor.vue';
import useVpnStore from '../stores/useVpnStore';
import { popupMessages } from '../i18n/popup';
import { privacyMessages } from '../i18n/privacy';
import { sendBackgroundMessage } from '../utils/background-message';
import { getLatestDownloadUrl } from '../utils/download';
import { detectMobile } from '../utils/platform';

export default {
    components: { SiteRuleEditor, PrivacySettings: defineAsyncComponent(() => import('./PrivacySettings.vue')) },
    props: { user: { type: Object, required: true } },

    data() {
        return { vpn: useVpnStore(), t: popupMessages, privacy: privacyMessages, section: '', savingPreferences: false, error: '', logoutError: '' };
    },

    computed: {
        showDesktopDownload() {
            return !detectMobile(navigator.userAgent, navigator.maxTouchPoints);
        },
    },

    methods: {
        async showSection(section) {
            const previous = this.section;
            this.section = section;
            await this.$nextTick();
            this.$refs[section ? 'back' : previous]?.focus();
        },

        routeFor(domain) {
            return this.t[this.vpn.domainRoute(domain)];
        },

        async savePreferences(change, field) {
            this.savingPreferences = true;
            this.error = '';
            try {
                await sendBackgroundMessage({ type: 'updateLocationPreferences', ...change });
            } catch {
                this.error = this.t.saveError;
                if (change.startup) field.value = this.vpn.preferences.startup;
                if (typeof change.rememberRecent === 'boolean') field.checked = this.vpn.preferences.rememberRecent;
            } finally {
                this.savingPreferences = false;
            }
        },

        account() {
            const url = process.env.ACCOUNT_URL;
            if (url) chrome.tabs.create({ url }, () => window.close());
        },

        async openDesktop() {
            const url = await getLatestDownloadUrl();
            chrome.tabs.create({ url }, () => window.close());
        },

        async logout() {
            this.logoutError = '';
            try {
                const { default: Auth } = await import('../utils/authentification.ts');
                await new Auth().logout();
            } catch {
                this.logoutError = this.t.saveError;
            }
        },
    },
};
</script>

<style scoped>
.profile, .menu-pane {
    padding: .55rem .7rem;
    font-size: .8rem;
    overflow-wrap: anywhere;
}
.profile {
    display: grid;
    gap: .15rem;
    background: var(--bg-main);
    border-bottom: 1px solid var(--border-color);
}
.menu-pane h2 { margin: .2rem 0; font-size: .9rem; }
.menu-item {
    min-height: 32px;
    padding: .25rem .35rem;
    border: 0;
    border-radius: .4rem;
    background: white;
    color: var(--text-main);
    font-weight: 600;
    text-align: start;
}
.menu-item:hover { background: var(--accent-tint); }
.logout { color: #9f1239; }
</style>
