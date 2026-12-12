<template>
    <div>
        <p class="muted">{{ t.exclusionHelp }}</p>
        <form aria-labelledby="exclusion-form-label" @submit.prevent="saveForm">
            <div class="field">
                <label id="exclusion-form-label" for="domain-rule">{{ t.domain }}</label>
                <input
                    id="domain-rule"
                    ref="domain"
                    v-model="domainInput"
                    type="text"
                    required
                    maxlength="253"
                    placeholder="example.com"
                    autocomplete="off"
                    autocapitalize="none"
                    spellcheck="false"
                    :aria-invalid="invalid || undefined"
                    :aria-describedby="invalid ? 'domain-rule-error' : undefined"
                    @input="invalid = false; ruleError = ''"
                >
            </div>
            <p v-if="inputDomain" class="muted">{{ t.siteRoute }} · {{ routeFor(inputDomain) }}</p>
            <label class="option-label">
                <input v-model="includeSubdomains" type="checkbox">
                {{ t.subdomains }}
            </label>
            <button class="secondary" type="submit" :aria-disabled="pending">{{ t.add }}</button>
            <p id="domain-rule-error" class="error" role="alert">{{ ruleError }}</p>
        </form>
        <ul v-if="vpn.policy.exclusions.length" class="rule-list">
            <li v-for="rule in vpn.policy.exclusions" :key="rule.domain">
                <div>
                    <strong>{{ rule.domain }}</strong>
                    <p class="muted">{{ rule.includeSubdomains ? t.subdomains : t.exact }}</p>
                </div>
                <button
                    type="button"
                    class="secondary"
                    :aria-label="`${t.remove} ${rule.domain}`"
                    :aria-disabled="pending"
                    @click="removeRule(rule.domain)"
                >
                    {{ t.remove }}
                </button>
            </li>
        </ul>
        <p v-else class="muted">{{ t.noRules }}</p>
    </div>
</template>

<script>
import useVpnStore from '../stores/useVpnStore';
import { sendBackgroundMessage } from '../utils/background-message';
import { normalizeDomain } from '../utils/domain-policy';
import { popupMessages } from '../i18n/popup';

export default {
    props: { routeFor: { type: Function, required: true } },

    data() {
        return {
            vpn: useVpnStore(), t: popupMessages, domainInput: '', includeSubdomains: false,
            pending: false, invalid: false, ruleError: '',
        };
    },

    computed: {
        inputDomain() { return normalizeDomain(this.domainInput); },
    },

    methods: {
        async changeRule(domain, remove, includeSubdomains = false) {
            if (this.pending) return false;
            this.pending = true;
            this.ruleError = '';
            try {
                this.vpn.applyPolicy(await sendBackgroundMessage({
                    type: remove ? 'removeDomainExclusion' : 'saveDomainExclusion', domain, includeSubdomains,
                }));
                return true;
            } catch (error) {
                this.ruleError = error.message === 'domain_rule_limit' ? this.t.ruleLimit : this.t.ruleError;
                return false;
            } finally {
                this.pending = false;
            }
        },


        async removeRule(domain) {
            if (await this.changeRule(domain, true)) this.$refs.domain.focus();
        },

        async saveForm() {
            this.invalid = !this.inputDomain;
            if (this.invalid) {
                this.ruleError = this.t.invalidDomain;
                this.$refs.domain.focus();
                return;
            }
            if (await this.changeRule(this.inputDomain, false, this.includeSubdomains)) {
                this.domainInput = '';
                this.includeSubdomains = false;
            }
        },
    },
};
</script>

<style scoped>
form, .option-label { margin-bottom: .35rem; }
.rule-list { list-style: none; }
.rule-list li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .25rem; border-top: 1px solid var(--border-color); padding: .3rem 0; }
.rule-list p { margin: 0; }
</style>
