<template>
    <div class="selector" :class="{ 'is-picking': open }">
        <button
            v-show="!open"
            ref="trigger"
            type="button"
            class="selector-btn"
            :aria-expanded="open"
            aria-controls="location-picker"
            :aria-label="`${t.chooseLocation} · ${effective ? t.effective : t.preference} · ${shownName}`"
            @click="togglePicker"
        >
            <span class="country-flag" aria-hidden="true">
                <template v-if="flag">{{ flag }}</template>
                <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z" />
                </svg>
            </span>
            <span class="selector-info">
                <small class="selector-caption">{{ t.location }}</small>
                <span class="selector-value">
                    <span class="selector-label">{{ shown.name }}</span><small v-if="shown.hint" class="selection-hint">{{ shown.hint }}</small>
                </span>
            </span>
            <svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="m9 6 6 6-6 6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
        </button>

        <section v-show="open" id="location-picker" class="selector-menu" aria-labelledby="location-picker-title" @keydown.esc.stop.prevent="closePicker">
            <div class="picker-heading">
                <button type="button" class="text-action" @click="closePicker">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                        <path d="m15 18-6-6 6-6" />
                    </svg>
                    {{ t.back }}
                </button>
                <h2 id="location-picker-title">{{ t.location }}</h2>
            </div>
            <LocationPicker v-if="open" :selected-key="selectedKey" :busy="busy" @pick="pick" />
        </section>
        <span class="visually-hidden" role="status">{{ effective && `${t.effective} · ${shownName}` }}</span>

        <div v-if="!open && vpn.failoverError === 'preferred_country_unavailable'" class="location-warning">
            <p role="status">{{ t.countryUnavailable }} {{ regionName(vpn.preferredCountry) }}.</p>
            <button
                v-if="vpn.alternativeCountry"
                type="button"
                class="text-action"
                :aria-disabled="busy"
                @click="pick({ country: vpn.alternativeCountry })"
            >
                {{ t.countrySuggestion }} {{ regionName(vpn.alternativeCountry) }}
            </button>
        </div>
        <p class="error" role="alert">{{ error }}</p>
    </div>
</template>

<script>
import { defineAsyncComponent } from 'vue';
import useVpnStore from '../stores/useVpnStore';
import { countryFlag, serverDisplay } from '../utils/server-display';
import { regionName, popupMessages } from '../i18n/popup';

export default {
    components: { LocationPicker: defineAsyncComponent(() => import('./LocationPicker.vue')) },

    emits: ['picker-change'],

    data() {
        return {
            vpn: useVpnStore(), t: popupMessages, open: false, busy: false, error: '',
        };
    },

    computed: {
        selectedKey() {
            if (this.vpn.selectionMode === 'manual') return `server:${this.vpn.manualServerId}`;
            return this.vpn.preferredCountry ? `country:${this.vpn.preferredCountry}` : '';
        },

        effective() {
            return this.vpn.failoverPhase === 'connected' ? this.vpn.active : null;
        },

        preferredServer() {
            if (this.vpn.selectionMode !== 'manual') return null;
            return this.vpn.servers.find(({ id }) => id === this.vpn.manualServerId) ||
                (this.vpn.active?.id === this.vpn.manualServerId ? this.vpn.active : null);
        },

        shown() {
            const server = this.effective || this.preferredServer;
            if (server) return serverDisplay(server);
            if (this.vpn.selectionMode === 'manual') return { name: this.t.unavailable };
            const country = regionName(this.vpn.preferredCountry);
            return country ? { name: country, hint: this.t.automatic } : { name: this.t.anyCountry };
        },

        shownName() {
            return [this.shown.name, this.shown.hint].filter(Boolean).join(' · ');
        },

        flag() {
            const code = (this.effective || this.preferredServer)?.country_code || this.vpn.preferredCountry;
            return countryFlag(code);
        },
    },

    methods: {
        regionName,

        togglePicker() {
            this.open = true;
            this.$emit('picker-change', true);
            void this.vpn.loadServers(true);
        },

        async closePicker() {
            if (!this.open) return;
            this.open = false;
            this.$emit('picker-change', false);
            await this.$nextTick();
            this.$refs.trigger?.focus();
        },

        async pick(location) {
            if (this.busy) return;
            if (location.key === this.selectedKey) {
                void this.closePicker();
                return;
            }
            this.busy = true;
            this.error = '';
            void this.closePicker();
            try {
                await this.vpn.selectLocation(location.serverId
                    ? { selectionMode: 'manual', serverId: location.serverId }
                    : { preferredCountry: location.country });
                if (location.key === undefined) this.$refs.trigger?.focus();
            } catch {
                this.error = this.t.saveError;
            } finally {
                this.busy = false;
            }
        },
    },
};
</script>

<style scoped>
.selector {
    width: 100%;
}

.selector-btn {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 48px;
    padding: var(--section-padding) .75rem;
    border: 1px solid var(--border-color);
    border-radius: .625rem;
    background: var(--card-bg);
    color: var(--text-main);
    gap: .625rem;
    text-align: start;
}

.selector-btn:hover {
    border-color: var(--border-strong);
    background: var(--accent-tint);
}

.selector-info {
    display: flex;
    flex-direction: column;
    gap: .1rem;
    flex: 1;
    min-width: 0;
}

.selector-value {
    font-size: .8125rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
}

.selector-label { font-weight: 650; }

.chevron {
    flex-shrink: 0;
    color: var(--accent-ink);
}

.selector.is-picking, .selector-menu {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
}

.picker-heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .25rem .625rem;
    padding-bottom: .375rem;
}

.picker-heading button {
    display: inline-flex;
    align-items: center;
    gap: .2rem;
    min-height: 34px;
    font-size: .84rem;
}

.picker-heading h2 { font-size: .9375rem; line-height: 1.25; }

.selector-caption, .selection-hint {
    color: var(--text-muted);
    font-size: .75rem;
}

.selection-hint::before { content: ' · '; }

.location-warning { margin-top: .4rem; font-size: .8rem; color: #854d0e; }

@media (pointer: coarse) {
    .picker-heading button { min-height: 44px; }
}
</style>
