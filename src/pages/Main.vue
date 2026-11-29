<template>
    <div class="main-container column">
        <Brand><Options /></Brand>
        <main class="main-content column">
            <section class="connection-section" aria-label="Browser connection">
                <v-switch />
            </section>
            <section class="location-section" aria-labelledby="location-title">
                <div class="section-heading row items-center justify-between">
                    <h2 id="location-title">Virtual location</h2>
                    <span class="scope-note row items-center ga-xs">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z" /></svg>
                        Browser only
                    </span>
                </div>
                <v-select />
            </section>
            <aside v-if="!isMobile" class="desktop-card row items-center">
                <div class="desktop-icon row items-center justify-center" aria-hidden="true">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 21h8m-4-5v5" /></svg>
                </div>
                <div class="desktop-copy">
                    <h2>Take it beyond your browser.</h2>
                    <button class="desktop-link row items-center ga-xs" :disabled="downloadLoading" @click="openDesktop">
                        {{ downloadLoading ? 'Opening download…' : 'Explore MidoriVPN Desktop' }}
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>
                    </button>
                </div>
            </aside>
            <footer class="main-footer row items-center justify-between">
                <span>A little more privacy. By Astian.</span>
                <a href="https://vpn.astian.org/privacy" target="_blank" rel="noopener noreferrer">Privacy</a>
            </footer>
        </main>
    </div>
</template>

<script>
import VSelectComp from '../components/Select.vue';
import VSwitchComp from '../components/Switch.vue';
import OptionsComp from '../components/Options.vue';
import Brand from '../components/Brand.vue';
import useNotificationStore from '../stores/useNotificationStore.js';
import { getLatestDownloadUrl } from '../utils/download.js';
import { detectDesktopEnvironment } from '../utils/platform.js';

export default {
    components: { VSelect: VSelectComp, VSwitch: VSwitchComp, Options: OptionsComp, Brand },
    data() {
        return { isMobile: false, downloadLoading: false };
    },
    async created() {
        const env = await detectDesktopEnvironment();
        this.isMobile = env.confidence === 'mobile';
    },
    methods: {
        async openDesktop() {
            if (this.downloadLoading) return;
            this.downloadLoading = true;
            try {
                const url = await getLatestDownloadUrl();
                chrome.tabs.create({ url }, () => window.close());
            } catch {
                useNotificationStore().add({ type: 'error', title: 'Download unavailable', description: 'Please try again in a moment.' });
            } finally {
                this.downloadLoading = false;
            }
        },
    },
};
</script>

<style scoped>
.main-container { height: 100%; background: var(--paper); }
.main-content { flex: 1; min-height: 0; overflow-y: auto; }
.connection-section { background: linear-gradient(180deg, var(--mint), var(--mint-soft) 80%, var(--paper)); }
.location-section { position: relative; z-index: var(--layer-content); padding: 4px 20px 16px; animation: rise-in 450ms 60ms var(--ease-out) both; }
.section-heading { margin-bottom: 9px; gap: 8px; }
.section-heading h2 { font-size: 12px; font-weight: 600; }
.scope-note { font-size: 10px; color: var(--muted); }
.desktop-card {
    margin: auto 20px 0; padding: 14px 13px; gap: 11px; border-radius: 14px;
    background: var(--paper-soft); animation: rise-in 450ms 110ms var(--ease-out) both;
}
.desktop-icon { flex-shrink: 0; width: 38px; height: 38px; border-radius: 11px; background: var(--paper); color: var(--link); }
.desktop-copy { min-width: 0; }
.desktop-copy h2 { font-size: 12px; font-weight: 600; margin-bottom: 3px; }
.desktop-link { border: 0; background: transparent; color: var(--link); font-size: 11px; text-align: left; }
.desktop-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.desktop-link svg { transition: transform var(--duration-medium) var(--ease-out); }
.desktop-link:hover svg { transform: translateX(3px); }
.main-footer { flex-shrink: 0; gap: 8px; min-height: 45px; padding: 12px 20px; color: var(--muted); font-size: 10px; }
.main-footer a { color: var(--link); text-underline-offset: 3px; }
@media screen and (pointer: coarse) {
    .main-content { padding-bottom: env(safe-area-inset-bottom, 0px); }
    .connection-section { flex: 1; min-height: 275px; display: grid; align-items: center; }
}
</style>
