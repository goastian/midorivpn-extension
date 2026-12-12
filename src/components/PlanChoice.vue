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
.plan-choice { display: grid; gap: .4rem; padding: .6rem .7rem; border: 1px solid var(--border-color); border-radius: .65rem; }
h2 { margin: 0; font-size: .95rem; }
.choice-actions { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem; }
p { margin: 0; color: var(--text-muted); font-size: .77rem; }
button { min-height: 2rem; padding: .25rem; border: 1px solid var(--accent-ink); border-radius: .4rem; background: var(--card-bg); color: var(--accent-ink); font-size: .74rem; font-weight: 650; }
button:hover:not(:disabled) { background: var(--accent-tint); }
.choose-free { color: var(--primary-ink); background: var(--primary); }
.choose-free:hover:not(:disabled) { background: var(--primary-hover); }
button:disabled { opacity: .6; }
</style>
