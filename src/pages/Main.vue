<template>
    <main class="main-container column" :class="{ 'is-picking': pickingLocation }">
        <div class="header row items-center justify-between">
            <div class="brand-row row items-center ga-xs">
                <img src="/icons/logo.png" class="header-logo" alt="Midori VPN" />
            </div>
            <Options />
        </div>

        <div class="center-switch-box">
            <VSwitch :data-exhausted="dataExhausted" />
        </div>

        <div class="content-card column justify-between">
            <PlanChoice
                v-if="plan?.onboarding_required"
                :plan="plan"
                :busy="planAction"
                @free="chooseFree"
                @upgrade="openCheckout"
            />
            <PlanBalance
                :plan="plan"
                :loading="planLoading"
                :busy="planAction"
                :connected="vpn.failoverPhase === 'connected'"
                :enabled="vpn.enabled"
                :show-upgrade="!plan?.onboarding_required"
                :rate="trafficRate"
                :error="planError"
                @upgrade="openCheckout"
                @checkout="openCheckout(true)"
            />

            <div class="server-picker column ga-xs">
                <h2 class="section-subtitle">{{ t.location }}</h2>
                <VSelect @picker-change="pickingLocation = $event" />
            </div>

            <SiteRules v-if="site" :site="site" />

            <div v-if="!isMobile" class="desktop-card column ga-xs">
                <div class="row items-center ga-sm">
                    <div class="desktop-icon-box row items-center justify-center">
                        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                            <line x1="8" y1="21" x2="16" y2="21" />
                            <line x1="12" y1="17" x2="12" y2="21" />
                        </svg>
                    </div>
                    <div class="column">
                        <h3 class="desktop-title">{{ t.desktop }}</h3>
                        <span class="desktop-desc">{{ t.desktopHelp }}</span>
                    </div>
                </div>
                <button type="button" class="btn-desktop-download row items-center justify-center ga-xs" @click="openDesktop">
                    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    <span>{{ t.download }}</span>
                </button>
            </div>
        </div>
    </main>
</template>

<script>
import { defineAsyncComponent } from 'vue';
import VSelect from '../components/Select.vue';
import VSwitch from '../components/Switch.vue';
import Options from '../components/Options.vue';
import useVpnStore from '../stores/useVpnStore';
import { getLatestDownloadUrl } from '../utils/download.js';
import { detectDesktopEnvironment } from '../utils/platform.js';
import { normalizeDomain } from '../utils/domain-policy';
import { popupMessages } from '../i18n/popup';
import { planMessages } from '../i18n/plans';
import { sendBackgroundMessage } from '../utils/background-message';
import { hasProxyUsage, proxyTrafficRate, proxyTrafficSample } from '../utils/proxy-plan';

export default {
    components: {
        SiteRules: defineAsyncComponent(() => import('../components/SiteRules.vue')),
        PlanChoice: defineAsyncComponent(() => import('../components/PlanChoice.vue')),
        PlanBalance: defineAsyncComponent(() => import('../components/PlanBalance.vue')),
        VSelect, VSwitch, Options,
    },

    data() {
        return {
            vpn: useVpnStore(), t: popupMessages, isMobile: false, pickingLocation: false, site: '',
            plan: null, planLoading: true, planAction: false, planError: '', trafficSample: null, trafficRate: null,
        };
    },

    computed: {
        dataExhausted() {
            return hasProxyUsage(this.plan) && !this.plan.unlimited_until && this.plan.used_bytes >= this.plan.limit_bytes;
        },
    },

    watch: {
        'vpn.failoverPhase'() {
            if (this._planTimer) this.startPlanPolling();
        },
    },

    async created() {
        this.isMobile = (await detectDesktopEnvironment()).confidence === 'mobile';
    },

    mounted() {
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
            this.startPlanPolling();
            document.addEventListener('visibilitychange', this.planVisibilityChanged);
        }
        if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
        this.updateActiveTab();
        chrome.tabs.onActivated?.addListener(this.updateActiveTab);
        chrome.tabs.onUpdated?.addListener(this.updateTabUrl);
    },

    beforeUnmount() {
        clearInterval(this._planTimer);
        document.removeEventListener('visibilitychange', this.planVisibilityChanged);
        this._activeTabRequest = null;
        if (typeof chrome === 'undefined') return;
        chrome.tabs?.onActivated?.removeListener(this.updateActiveTab);
        chrome.tabs?.onUpdated?.removeListener(this.updateTabUrl);
    },

    methods: {
        resetTrafficSample() {
            this.trafficSample = null;
            this.trafficRate = null;
        },

        planVisibilityChanged() {
            this.resetTrafficSample();
            if (!document.hidden) void this.refreshPlan();
        },

        startPlanPolling() {
            clearInterval(this._planTimer);
            this.resetTrafficSample();
            void this.refreshPlan();
            this._planTimer = setInterval(this.refreshPlan, this.vpn.failoverPhase === 'connected' ? 5_000 : 15_000);
        },

        async refreshPlan() {
            if (document.hidden || this.planAction || this._loadingPlan) return;
            this._loadingPlan = true;
            try {
                const plan = await sendBackgroundMessage({ type: 'getProxyPlan' });
                if (this.planAction) return;
                const sample = this.vpn.failoverPhase === 'connected' && !document.hidden
                    ? proxyTrafficSample(plan, performance.now()) : null;
                this.trafficRate = proxyTrafficRate(this.trafficSample, sample);
                this.trafficSample = sample;
                this.plan = plan;
                this.planError = '';
            } catch {
                this.resetTrafficSample();
                this.planError = planMessages.unavailable;
            } finally {
                this._loadingPlan = false;
                this.planLoading = false;
            }
        },

        async chooseFree() {
            this.planAction = true;
            this.planError = '';
            try {
                const plan = await sendBackgroundMessage({ type: 'chooseFreeProxyPlan' });
                if (!plan) throw new Error('Free plan unavailable');
                this.plan = plan;
            } catch {
                this.planError = this.t.saveError;
            } finally {
                this.planAction = false;
            }
        },

        async openCheckout(directCheckout = false) {
            this.planAction = true;
            this.planError = '';
            try {
                await sendBackgroundMessage({ type: 'openProxyCheckout', disconnectForCheckout: this.dataExhausted, directCheckout });
            } catch {
                this.planError = planMessages.checkoutUnavailable;
            } finally {
                this.planAction = false;
            }
        },

        updateActiveTab() {
            const request = {};
            this._activeTabRequest = request;
            this.vpn.privateWindow = true;
            this.site = '';
            chrome.tabs.query({ active: true, currentWindow: true }, ([tab] = []) => {
                if (this._activeTabRequest !== request) return;
                this._activeTabId = tab?.id;
                this.vpn.privateWindow = !!chrome.extension?.inIncognitoContext || tab?.incognito !== false;
                this.setSite(tab?.url);
            });
        },

        updateTabUrl(tabId, { url }) {
            if (url && tabId === this._activeTabId) this.setSite(url);
        },

        setSite(url) {
            this.site = '';
            try {
                const parsed = new URL(url);
                if (parsed.protocol === 'https:' || parsed.protocol === 'http:') this.site = normalizeDomain(parsed.hostname) || parsed.hostname;
            } catch {
                // The active tab can be an internal browser page.
            }
        },

        async openDesktop() {
            const url = await getLatestDownloadUrl();
            chrome.tabs.create({ url }, () => window.close());
        },
    },
};
</script>

<style scoped>
.main-container {
  width: 100%;
  min-height: var(--popup-height);
  background-color: #F8FAFC;
  background-image: radial-gradient(circle, #E2E8F0 1px, transparent 1px);
  background-size: 16px 16px;
  padding: .7rem;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  position: relative;
  gap: .65rem;
}

.header {
  background-color: #FFFFFF;
  padding: .35rem .75rem;
  border-radius: .6rem;
  height: 46px;
  flex: 0 0 46px;
  border: 1px solid #E2E8F0;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.03);
  position: relative;
  z-index: 100;
}

.brand-row { min-width: 0; }

.header-logo {
  height: 24px;
  width: auto;
  max-width: min(120px, 100%);
  object-fit: contain;
  display: block;
}

.center-switch-box {
  width: 100%;
  margin: .65rem 0 -2.4rem;
  position: relative;
  z-index: 2;
}

.center-switch-box:has(:deep(.permission-error:not(:empty))) {
  margin-bottom: 0;
}

.center-switch-box:has(:deep(.permission-error:not(:empty))) + .content-card {
  padding-top: .65rem;
}

.content-card {
  background-color: #FFFFFF;
  flex: 1;
  min-height: 0;
  border-radius: .85rem;
  border: 1px solid #E2E8F0;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.03);
  padding: 2.8rem .85rem .8rem;
  gap: .65rem;
  position: relative;
  z-index: 1;
}

.section-subtitle {
  font-size: .74rem;
  color: #475569;
  font-weight: 700;
  letter-spacing: .03em;
  text-transform: uppercase;
}

.server-picker {
  position: relative;
  z-index: 2;
  margin-top: .15rem;
}

.main-container.is-picking {
  height: max(16rem, min(var(--location-height, var(--popup-height)), 100dvh));
  min-height: 0;
}

.is-picking > .header,
.is-picking > .center-switch-box,
.is-picking .content-card > :not(.server-picker),
.is-picking .section-subtitle {
  display: none;
}

.is-picking .content-card { padding: .85rem; }

.is-picking .server-picker {
  flex: 1;
  min-height: 0;
  margin: 0;
}

/* Desktop card banner */
.desktop-card {
  background: linear-gradient(135deg, #0F172A 0%, #1E293B 100%);
  border-radius: .65rem;
  padding: .65rem .75rem;
  border: 1px solid #334155;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
}

.desktop-icon-box {
  width: 30px;
  height: 30px;
  border-radius: .4rem;
  background: rgba(14, 165, 233, 0.15);
  color: #38BDF8;
  flex-shrink: 0;
}

.desktop-title {
  color: #FFFFFF;
  font-size: .8rem;
  font-weight: 600;
  line-height: 1.2;
  margin: 0;
}

.desktop-desc {
  color: #94A3B8;
  font-size: .68rem;
  line-height: 1.2;
}

.btn-desktop-download {
  background: linear-gradient(135deg, #0EA5E9 0%, #0284C7 100%);
  color: #FFFFFF;
  border: none;
  min-height: 34px;
  padding: .4rem .25rem;
  border-radius: .45rem;
  font-size: .78rem;
  font-weight: 600;
  cursor: pointer;
  width: 100%;
  margin-top: .25rem;
  box-shadow: 0 2px 6px rgba(14, 165, 233, 0.3);
  transition: all .15s ease;
}

.btn-desktop-download:hover {
  background: linear-gradient(135deg, #0284C7 0%, #0369A1 100%);
  box-shadow: 0 3px 8px rgba(14, 165, 233, 0.4);
}

@media screen and (min-width: 360px) and (pointer: coarse) {
  .main-container {
    width: 100%;
    min-width: 0;
    min-height: min(var(--popup-height), 100dvh);
  }
}
@media (max-width: 240px), (max-height: 350px) {
  .main-container.is-picking { height: auto; }
}

@media (max-width: 230px) {
  .desktop-icon-box { display: none; }
  .desktop-card { overflow-wrap: anywhere; }
}
</style>
