<template>
    <section class="data-plan" :aria-label="title">
        <div class="balance-row">
            <strong>{{ title }}</strong>
            <button v-if="showUpgrade" type="button" :disabled="busy" @click="$emit('upgrade')">{{ t.upgrade }}</button>
        </div>
        <progress v-if="hasUsage && !unlimited" :value="plan.used_bytes" :max="plan.limit_bytes" :aria-label="t.used"></progress>
        <div v-else-if="loading" class="balance-track" aria-hidden="true"></div>
        <dl class="plan-metrics">
            <div>
                <dt>{{ t.used }}</dt>
                <dd>{{ hasUsage ? formatData(plan.used_bytes) : '—' }}</dd>
            </div>
            <div>
                <dt>{{ t.left }}</dt>
                <dd :class="{ exhausted: hasUsage && !unlimited && remaining === 0 }">
                    {{ unlimited ? t.unlimited : hasUsage ? formatData(remaining) : '—' }}
                </dd>
            </div>
            <div>
                <dt>{{ t.speed }}</dt>
                <dd>{{ speed }}</dd>
            </div>
        </dl>
        <p v-if="!loading && !hasUsage && !error">{{ t.usageUnavailable }}</p>
        <p v-if="exhausted" class="exhausted">{{ t.exhausted }}</p>
        <p v-if="exhausted && enabled">{{ t.upgradeDisconnect }}</p>
        <p v-if="error" role="alert">{{ error }}</p>
        <div class="balance-footer">
            <p v-if="loading" role="status">{{ t.loading }}</p>
            <p v-else-if="deadline">{{ deadline }}</p>
            <button class="checkout-link" type="button" :disabled="busy" @click="$emit('checkout')">{{ t.goToCheckout }}</button>
        </div>
        <div v-if="offer && !loading && !error" class="reward-offer">
            <strong>{{ t.rewardTitle.replace('{data}', formatData(offer.extra_bytes)) }}</strong>
            <p>{{ t.rewardDetails.replace('{days}', offer.duration_days) }}</p>
            <p v-if="exhausted && enabled">{{ t.rewardOffline }}</p>
            <button type="button" :disabled="busy" @click="$emit('reward')">{{ t.rewardOpen }}</button>
        </div>
    </section>
</template>

<script>
import { popupLocale } from '../i18n/popup';
import { formatPlanData, formatPlanSpeed, planMessages } from '../i18n/plans';
import { availableProxyReward, hasProxyUsage } from '../utils/proxy-plan';

export default {
    props: {
        plan: { type: Object, default: null },
        loading: Boolean,
        busy: Boolean,
        connected: Boolean,
        enabled: Boolean,
        showUpgrade: Boolean,
        rate: { type: Number, default: null },
        error: { type: String, default: '' },
    },
    emits: ['upgrade', 'checkout', 'reward'],
    data() {
        return { t: planMessages, formatData: formatPlanData };
    },
    computed: {
        offer() {
            return availableProxyReward(this.plan);
        },
        hasUsage() {
            return hasProxyUsage(this.plan);
        },
        unlimited() {
            return Boolean(this.plan?.unlimited_until);
        },
        remaining() {
            return this.hasUsage ? Math.max(0, this.plan.limit_bytes - this.plan.used_bytes) : null;
        },
        exhausted() {
            return this.remaining === 0 && !this.unlimited;
        },
        title() {
            if (!this.plan?.plan_slug) return this.t.plan;
            if (this.plan.plan_slug === 'free') return this.t.freePlan;
            return this.plan.plan_name || this.t.paidPlan;
        },
        speed() {
            if (!this.connected || !this.hasUsage || this.unlimited || this.exhausted || this.error) return '—';
            return this.rate === null ? this.t.measuring : formatPlanSpeed(this.rate);
        },
        deadline() {
            const timestamp = this.plan?.unlimited_until || this.plan?.resets_at;
            if (!this.hasUsage || !timestamp || !Number.isFinite(Date.parse(timestamp))) return '';
            const options = this.unlimited
                ? { dateStyle: 'medium', timeStyle: 'short' }
                : { day: 'numeric', month: 'short', timeZone: 'UTC' };
            const date = new Intl.DateTimeFormat(popupLocale, options).format(new Date(timestamp));
            return (this.unlimited ? this.t.unlimitedUntil : this.t.renew).replace('{date}', date);
        },
    },
};
</script>

<style scoped>
.data-plan {
    display: grid;
    gap: var(--plan-gap);
    padding: var(--section-padding) .75rem;
    border-radius: .625rem;
    background: var(--primary);
    color: var(--primary-ink);
    line-height: 1.3;
}
.balance-row, .balance-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .125rem .5rem; }
.reward-offer { display: grid; justify-items: start; gap: .25rem; border-top: 1px solid currentColor; padding-top: .375rem; }
strong { flex: 1 1 5rem; min-width: 0; font-size: .8125rem; overflow-wrap: anywhere; }
.plan-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; }
.plan-metrics dt { font-size: .6875rem; overflow-wrap: anywhere; }
.plan-metrics dd { margin-top: .1rem; font-size: .8125rem; font-weight: 650; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.exhausted, p[role="alert"] { color: #48101d; }
progress, .balance-track {
    display: block;
    width: 100%;
    height: .22rem;
    border: 0;
    border-radius: 1rem;
    outline: 1px solid var(--primary-ink);
    overflow: hidden;
    appearance: none;
    background: var(--accent-tint-strong);
}
progress::-webkit-progress-bar { background: var(--accent-tint-strong); }
progress::-webkit-progress-value { background: var(--primary-ink); }
progress::-moz-progress-bar { background: var(--primary-ink); }
button { min-height: 26px; padding: .125rem .375rem; border: 1px solid currentColor; border-radius: .35rem; background: var(--accent-tint-strong); color: inherit; font-size: .75rem; font-weight: 650; }
button:hover:not(:disabled) { background: var(--bg-main); }
button:focus-visible { outline-color: currentColor; }
.checkout-link { padding-inline: .125rem; border-color: transparent; background: transparent; text-decoration: underline; text-align: start; }
p { font-size: .75rem; }

@media (pointer: coarse) {
    button { min-height: 36px; }
}
</style>
