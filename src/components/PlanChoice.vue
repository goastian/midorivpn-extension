<template>
    <section class="plan-choice" :aria-busy="busy">
        <h2>{{ t.choose }}</h2>
        <article>
            <p>{{ t.allowance.replace('{data}', format(plan.limit_bytes)) }}</p>
            <button class="choose-free" type="button" :disabled="busy" @click="$emit('free')">{{ t.free }}</button>
        </article>
        <article>
            <p>{{ plan.upgrade_url ? t.paidHelp : t.checkoutUnavailable }}</p>
            <button type="button" :disabled="busy || !plan.upgrade_url" @click="$emit('upgrade')">{{ t.paid }}</button>
        </article>
        <p v-if="error" role="alert">{{ error }}</p>
    </section>
</template>

<script>
import { formatPlanData, planMessages } from '../i18n/plans';

export default {
    props: {
        plan: { type: Object, required: true },
        busy: Boolean,
        error: { type: String, default: '' },
    },
    emits: ['free', 'upgrade'],
    data() {
        return { t: planMessages, format: formatPlanData };
    },
};
</script>

<style scoped>
.plan-choice { display: grid; gap: .55rem; padding: .2rem 0 .45rem; }
h2 { margin: .2rem 0; font-size: 1.1rem; text-align: center; color: #14283f; }
article { display: grid; gap: .55rem; padding: .65rem .75rem; border: 1px solid #d8e2ed; border-radius: .65rem; background: #fff; }
p { margin: 0; color: #475569; font-size: .77rem; }
button { min-height: 2rem; border: 1px solid #075985; border-radius: .4rem; background: #fff; color: #075985; font-weight: 650; }
.choose-free { color: #fff; background: #075985; }
button:disabled { opacity: .6; }
[role="alert"] { color: #991b1b; }
</style>
