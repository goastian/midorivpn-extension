<template>
    <section class="site-row" :aria-label="t.siteRoute">
        <div class="site-summary" role="status">
            <span class="site-domain" :title="site">{{ site }}</span>
            <span class="site-route">{{ t[route] }}</span>
        </div>
        <button
            v-if="canChange"
            type="button"
            class="text-action"
            :aria-label="`${ownRule ? t.protect : t.exclude} · ${site}`"
            :aria-disabled="pending"
            @click="changeRule()"
        >
            {{ ownRule ? t.useProxy : t.excludeQuick }}
        </button>
        <p class="error" role="alert">{{ error }}</p>
    </section>
</template>

<script>
import useVpnStore from '../stores/useVpnStore';
import { sendBackgroundMessage } from '../utils/background-message';
import { normalizeDomain } from '../utils/domain-policy';
import { popupMessages } from '../i18n/popup';

export default {
    props: { site: { type: String, required: true } },

    data() {
        return { vpn: useVpnStore(), t: popupMessages, pending: false, error: '' };
    },

    computed: {
        route() { return this.vpn.domainRoute(this.site); },
        ownRule() { return this.vpn.policy.exclusions.find(({ domain }) => domain === this.site); },
        canChange() {
            return !!normalizeDomain(this.site) && this.route !== 'requiredBypass' &&
                (this.route !== 'excluded' || !!this.ownRule);
        },
    },

    watch: {
        site() { this.error = ''; },
    },

    methods: {
        async changeRule() {
            if (this.pending) return;
            this.pending = true;
            this.error = '';
            try {
                this.vpn.applyPolicy(await sendBackgroundMessage({
                    type: this.ownRule ? 'removeDomainExclusion' : 'saveDomainExclusion', domain: this.site,
                }));
            } catch (error) {
                this.error = error.message === 'domain_rule_limit' ? this.t.ruleLimit : this.t.ruleError;
            } finally {
                this.pending = false;
            }
        },
    },
};
</script>

<style scoped>
.site-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: .25rem .6rem;
    padding: .25rem .25rem .125rem;
    font-size: .75rem;
    line-height: 1.35;
}
.site-summary { min-width: 0; flex: 1; color: var(--text-muted); }
.site-domain {
    display: block;
    color: var(--text-main);
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.site-route { display: block; overflow-wrap: anywhere; }
.site-row .error { flex: 1 0 100%; }
.site-row .error:empty { display: none; }

@media (pointer: coarse) {
    .site-row button { min-height: 36px; }
}
</style>
