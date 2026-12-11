<template>
    <section class="data-plan" :aria-label="title">
        <div class="balance-row">
            <strong>{{ title }}</strong>
            <button v-if="showUpgrade" type="button" :disabled="busy" @click="$emit('upgrade')">{{ t.upgrade }}</button>
        </div>
        <progress v-if="hasUsage && !unlimited" :value="plan.used_bytes" :max="plan.limit_bytes" :aria-label="t.used"></progress>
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
        <p v-if="loading" role="status">{{ t.loading }}</p>
        <p v-else-if="!hasUsage && !error">{{ t.usageUnavailable }}</p>
        <p v-else-if="deadline">{{ deadline }}</p>
        <p v-if="exhausted" class="exhausted">{{ t.exhausted }}</p>
        <p v-if="exhausted && enabled">{{ t.upgradeDisconnect }}</p>
        <p v-if="error" role="alert">{{ error }}</p>
        <button class="checkout-link" type="button" :disabled="busy" @click="$emit('checkout')">{{ t.goToCheckout }}</button>
    </section>
</template>

<script>
import { popupLocale } from '../i18n/popup';
import { formatPlanData, formatPlanSpeed, planMessages } from '../i18n/plans';
import { hasProxyUsage } from '../utils/proxy-plan';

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
    emits: ['upgrade', 'checkout'],
    data() {
        return { t: planMessages, formatData: formatPlanData };
    },
    computed: {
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
.data-plan { overflow: hidden; padding: .6rem .7rem; border-radius: .65rem; background: #14283f; color: #f8fafc; }
.balance-row { display: flex; justify-content: space-between; align-items: center; gap: .5rem; }
strong { display: block; font-size: .82rem; }
.plan-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .4rem; margin: .55rem 0 .15rem; }
.plan-metrics dt { color: #cbd5e1; font-size: .64rem; }
.plan-metrics dd { margin: .09rem 0 0; font-size: .78rem; font-weight: 650; overflow-wrap: anywhere; }
.exhausted { color: #fda4af; }
progress { display: block; width: 100%; height: .22rem; margin: .45rem 0 0; border: 0; appearance: none; background: #334c64; }
progress::-webkit-progress-bar { background: #334c64; }
progress::-webkit-progress-value { background: #6ee7b7; }
progress::-moz-progress-bar { background: #6ee7b7; }
button { flex: none; min-height: 1.8rem; padding: .18rem .5rem; border: 1px solid #68829c; border-radius: .35rem; background: transparent; color: #fff; font-size: .7rem; font-weight: 650; }
button:disabled { opacity: .65; }
.checkout-link { padding: .2rem 0; margin-top: .2rem; border: 0; color: #bfdbfe; text-decoration: underline; }
p { margin: .25rem 0 0; color: #cbd5e1; font-size: .67rem; }
p.exhausted { color: #fda4af; }
</style>
