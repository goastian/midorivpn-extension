<template>
    <main class="main-container column" :class="{ 'is-picking': pickingLocation }">
        <header v-show="!pickingLocation" class="header row items-center justify-between">
            <img src="/icons/logo.png" class="header-logo" alt="Midori VPN" />
            <Options />
        </header>

        <VSwitch v-show="!pickingLocation" :data-exhausted="dataExhausted" />
        <VSelect @picker-change="pickingLocation = $event" />

        <div v-show="!pickingLocation" class="details column">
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
                @reward="openReward"
            />

            <SiteRules v-if="site" :site="site" />
        </div>
    </main>
</template>

<script>
import VSelect from '../components/Select.vue';
import VSwitch from '../components/Switch.vue';
import Options from '../components/Options.vue';
import SiteRules from '../components/SiteRules.vue';
import PlanChoice from '../components/PlanChoice.vue';
import PlanBalance from '../components/PlanBalance.vue';
import useVpnStore from '../stores/useVpnStore';
import { normalizeDomain } from '../utils/domain-policy';
import { popupMessages } from '../i18n/popup';
import { planMessages } from '../i18n/plans';
import { sendBackgroundMessage } from '../utils/background-message';
import { hasProxyUsage, proxyTrafficRate, proxyTrafficSample } from '../utils/proxy-plan';

export default {
    components: { SiteRules, PlanChoice, PlanBalance, VSelect, VSwitch, Options },

    emits: ['ready'],

    data() {
        return {
            vpn: useVpnStore(), t: popupMessages, pickingLocation: false, site: '',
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

    mounted() {
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
            this.startPlanPolling();
            document.addEventListener('visibilitychange', this.planVisibilityChanged);
        }
        if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
            this.$emit('ready');
            return;
        }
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

        async openReward() {
            this.planAction = true;
            this.planError = '';
            try {
                await sendBackgroundMessage({ type: 'openProxyRewardOffer' });
            } catch {
                this.planError = planMessages.rewardUnavailable;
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
                this.$emit('ready');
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
    },
};
</script>

<style scoped>
.main-container {
    --section-gap: .75rem;
    --section-padding: .625rem;
    --plan-gap: .375rem;
    padding: .875rem;
    gap: var(--section-gap);
}

.header {
    gap: .5rem;
    position: relative;
    z-index: 2;
}

.header-logo {
    display: block;
    height: 22px;
    width: auto;
    max-width: 65%;
    object-fit: contain;
    object-position: left center;
}

.details { gap: var(--section-gap); }

.main-container.is-picking {
    height: min(var(--location-max-height, 22rem), 100dvh);
}

@media (pointer: coarse), (max-width: 290px) {
    .main-container {
        --section-gap: .5rem;
        --section-padding: .375rem;
        --plan-gap: .25rem;
        padding: .625rem;
    }
}

@media (max-height: 220px) {
    .main-container.is-picking { height: auto; }
}
</style>
