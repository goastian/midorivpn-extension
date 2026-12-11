<template>
    <section class="plan-choice" :aria-busy="busy">
        <h2>{{ t.choose }}</h2>
        <p>{{ plan.limit_bytes > 0 ? t.allowance.replace('{data}', format(plan.limit_bytes)) : t.freeHelp }}</p>
        <div class="choice-actions">
            <button class="choose-free" type="button" :disabled="busy" @click="$emit('free')">{{ t.free }}</button>
            <button type="button" :disabled="busy" :title="t.paidHelp" @click="$emit('upgrade')">{{ t.paid }}</button>
        </div>
    </section>
</template>

<script>
import { formatPlanData, planMessages } from '../i18n/plans';

export default {
    props: {
        plan: { type: Object, required: true },
        busy: Boolean,
    },
    emits: ['free', 'upgrade'],
    data() {
        return { t: planMessages, format: formatPlanData };
    },
};
</script>

<style scoped>
.plan-choice { display: grid; gap: .4rem; padding: .6rem .7rem; border: 1px solid #d8e2ed; border-radius: .65rem; }
h2 { margin: 0; font-size: .95rem; color: #14283f; }
.choice-actions { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem; }
p { margin: 0; color: #475569; font-size: .77rem; }
button { min-height: 2rem; padding: .25rem; border: 1px solid #075985; border-radius: .4rem; background: #fff; color: #075985; font-size: .74rem; font-weight: 650; }
.choose-free { color: #fff; background: #075985; }
button:disabled { opacity: .6; }
</style>
