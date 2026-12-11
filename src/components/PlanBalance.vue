<template>
    <section class="data-plan" :aria-label="balance">
        <progress v-if="!unlimited" :value="remaining" :max="plan.limit_bytes" :aria-label="balance"></progress>
        <div class="balance-row">
            <div>
                <strong :class="{ exhausted: !unlimited && remaining === 0 }">{{ balance }}</strong>
                <small>{{ deadline }}</small>
            </div>
            <button v-if="plan.upgrade_url" type="button" :disabled="busy" @click="$emit('upgrade')">{{ t.upgrade }}</button>
        </div>
        <p v-if="!unlimited && remaining === 0 && connected && plan.upgrade_url">{{ t.upgradeDisconnect }}</p>
        <p v-if="error" role="alert">{{ error }}</p>
    </section>
</template>

<script>
import { popupLocale } from '../i18n/popup';
import { formatPlanData, planMessages } from '../i18n/plans';

export default {
    props: {
        plan: { type: Object, required: true },
        busy: Boolean,
        connected: Boolean,
        error: { type: String, default: '' },
    },
    emits: ['upgrade'],
    data() {
        return { t: planMessages };
    },
    computed: {
        unlimited() {
            return Boolean(this.plan.unlimited_until);
        },
        remaining() {
            return Math.max(0, this.plan.limit_bytes - this.plan.used_bytes);
        },
        balance() {
            if (this.unlimited) return this.t.unlimited;
            return this.remaining ? this.t.remaining.replace('{data}', formatPlanData(this.remaining)) : this.t.exhausted;
        },
        deadline() {
            if (this.unlimited) {
                const until = new Intl.DateTimeFormat(popupLocale, { dateStyle: 'medium', timeStyle: 'short' })
                    .format(new Date(this.plan.unlimited_until));
                return this.t.unlimitedUntil.replace('{date}', until);
            }
            const date = new Intl.DateTimeFormat(popupLocale, {
                day: 'numeric', month: 'short', timeZone: 'UTC',
            }).format(new Date(this.plan.resets_at));
            return this.t.renew.replace('{date}', date);
        },
    },
};
</script>

<style scoped>
.data-plan { overflow: hidden; border-radius: .6rem; background: #14283f; color: #f8fafc; }
progress { display: block; width: 100%; height: .24rem; border: 0; appearance: none; background: #334c64; }
progress::-webkit-progress-bar { background: #334c64; }
progress::-webkit-progress-value { background: #6ee7b7; }
progress::-moz-progress-bar { background: #6ee7b7; }
.balance-row { display: flex; justify-content: space-between; align-items: center; gap: .5rem; padding: .4rem .6rem; }
strong { display: block; font-size: .76rem; color: #6ee7b7; }
strong.exhausted { color: #fda4af; }
small { font-size: .65rem; }
button { flex: none; min-height: 2rem; border: 1px solid #68829c; border-radius: .35rem; background: transparent; color: #fff; font-size: .72rem; font-weight: 650; }
button:disabled { opacity: .65; }
p { margin: 0; padding: 0 .6rem .4rem; font-size: .68rem; }
</style>
