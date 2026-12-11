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
                <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#475569" stroke-width="1.7">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z" />
                </svg>
            </span>
            <span class="selector-info">
                <span class="selector-label">{{ shown.name }}</span>
                <small v-if="shown.hint" class="selection-hint">{{ shown.hint }}</small>
            </span>
            <svg class="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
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
    min-height: 60px;
    padding: .65rem .85rem;
    border: 1px solid #E2E8F0;
    border-radius: .7rem;
    background-color: #FFFFFF;
    cursor: pointer;
    gap: .65rem;
    text-align: start;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
    transition: all .2s ease;
}

.selector-btn:hover {
    border-color: #0EA5E9;
    box-shadow: 0 3px 8px rgba(14, 165, 233, 0.12);
}

.selector-info {
    display: flex;
    flex-direction: column;
    gap: .18rem;
    flex: 1;
    min-width: 0;
}

.selector-label {
    font-size: .95rem;
    color: #0F172A;
    font-weight: 600;
    overflow-wrap: anywhere;
}

.chevron {
    flex-shrink: 0;
    color: #94A3B8;
    transition: transform .2s ease, color .2s ease;
}

.selector-btn:hover .chevron {
    color: #0EA5E9;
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
    gap: .35rem .85rem;
    padding: .1rem 0 .8rem;
}

.picker-heading button {
    display: inline-flex;
    align-items: center;
    gap: .2rem;
    min-height: 34px;
    font-size: .84rem;
}

.picker-heading h2 { font-size: 1rem; line-height: 1.25; }

.selection-hint {
    color: #475569;
    font-size: .78rem;
    overflow-wrap: anywhere;
}

.location-warning { margin-top: .4rem; font-size: .8rem; color: #854d0e; }
</style>
