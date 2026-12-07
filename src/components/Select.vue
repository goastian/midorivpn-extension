<template>
    <div ref="root" class="selector" @keydown.esc.stop="closePicker(true)">
        <button
            ref="trigger"
            type="button"
            class="selector-btn"
            :class="{ 'is-open': open }"
            :aria-expanded="open"
            aria-controls="location-picker"
            :aria-label="`${t.chooseLocation} · ${effectiveName ? t.effective : t.preference} · ${effectiveName || preferredName}`"
            @click="togglePicker"
        >
            <span class="server-flag-box" aria-hidden="true">
                <span v-if="flag" class="flag-icon">{{ flag }}</span>
                <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#475569" stroke-width="1.7">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z" />
                </svg>
            </span>
            <span class="selector-info">
                <span class="selector-label">{{ effectiveName || preferredName }}</span>
                <small v-if="effectiveName && selectionLabel" class="selection-hint">{{ selectionLabel }}</small>
            </span>
            <svg class="chevron" :class="{ open }" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
        </button>

        <div v-show="open" id="location-picker" class="selector-menu">
            <LocationPicker v-if="open" :selected-key="selectedKey" :busy="busy" @pick="pick" />
        </div>
        <span class="visually-hidden" role="status">{{ effectiveName && `${t.effective} · ${effectiveName}` }}</span>

        <div v-if="vpn.failoverError === 'preferred_country_unavailable'" class="location-warning">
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
import { countryCode } from '../utils/location-preferences';
import { regionName, popupMessages } from '../i18n/popup';

export default {
    components: { LocationPicker: defineAsyncComponent(() => import('./LocationPicker.vue')) },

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

        preferredName() {
            if (this.vpn.selectionMode === 'automatic') {
                return regionName(this.vpn.preferredCountry) || this.t.anyCountry;
            }
            const server = this.vpn.servers.find(({ id }) => id === this.vpn.manualServerId);
            return server?.name || (this.vpn.active?.id === this.vpn.manualServerId && this.vpn.active.name) ||
                this.t.unavailable;
        },

        flag() {
            const code = this.effectiveName ? this.vpn.active?.country_code : this.vpn.preferredCountry;
            const country = countryCode(code);
            if (!country) return '';
            return String.fromCodePoint(...Array.from(country, (letter) => letter.charCodeAt(0) + 127397));
        },

        selectionLabel() {
            if (this.vpn.selectionMode === 'manual') return '';
            return this.vpn.preferredCountry ? this.t.automatic : this.t.anyCountry;
        },

        effectiveName() {
            if (this.vpn.failoverPhase !== 'connected' || !this.vpn.active) return '';
            const { country_code, name } = this.vpn.active;
            const country = regionName(country_code);
            return country && country !== name ? [country, name].filter(Boolean).join(' · ') : (name || country || this.t.unavailable);
        },
    },

    mounted() {
        document.addEventListener('pointerdown', this.closeOutside);
    },

    beforeUnmount() {
        document.removeEventListener('pointerdown', this.closeOutside);
    },

    methods: {
        regionName,

        togglePicker() {
            if (this.open) {
                this.closePicker(true);
                return;
            }
            this.open = true;
            void this.vpn.loadServers();
        },

        closeOutside(event) {
            if (!this.$refs.root.contains(event.target)) this.closePicker();
        },

        closePicker(restoreFocus = false) {
            if (!this.open) return;
            this.open = false;
            if (restoreFocus) this.$refs.trigger.focus();
        },

        async pick(location) {
            if (this.busy) return;
            if (location.key === this.selectedKey) {
                this.closePicker(true);
                return;
            }
            this.busy = true;
            this.error = '';
            this.closePicker(true);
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
    position: relative;
    width: 100%;
}

.selector-btn {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 52px;
    padding: .5rem .75rem;
    border: 1px solid #E2E8F0;
    border-radius: .7rem;
    background-color: #FFFFFF;
    cursor: pointer;
    gap: .65rem;
    text-align: left;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
    transition: all .2s ease;
}

.selector-btn:hover {
    border-color: #0EA5E9;
    box-shadow: 0 3px 8px rgba(14, 165, 233, 0.12);
}

.selector-btn.is-open {
    border-color: #0EA5E9;
    box-shadow: 0 0 0 3px rgba(14, 165, 233, 0.15);
}

.server-flag-box {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: #F1F5F9;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
}

.flag-icon {
    font-size: 1.15rem;
    line-height: 1;
}

.selector-info {
    display: flex;
    flex-direction: column;
    gap: .1rem;
    flex: 1;
    min-width: 0;
}

.selector-label {
    font-size: .88rem;
    color: #0F172A;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.chevron {
    flex-shrink: 0;
    color: #94A3B8;
    transition: transform .2s ease, color .2s ease;
}

.selector-btn:hover .chevron {
    color: #0EA5E9;
}

.chevron.open {
    transform: rotate(180deg);
    color: #0EA5E9;
}

.selector-menu {
    position: absolute;
    top: calc(100% + .4rem);
    left: 0;
    right: 0;
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: .7rem;
    box-shadow: 0 12px 28px rgba(15, 23, 42, 0.15);
    padding: .35rem;
    margin: 0;
    max-height: 140px;
    overflow-y: auto;
    z-index: 150;
}


.selection-hint {
    color: #475569;
    font-size: .7rem;
    overflow-wrap: anywhere;
}

.location-warning { margin-top: .35rem; font-size: .75rem; color: #854d0e; }

@media (min-height: 540px) {
    .selector-menu { max-height: 12rem; }
}

@media (max-width: 230px), (max-height: 375px) {
    .selector-menu { position: static; margin-top: .25rem; max-height: 16rem; }
    .selector-label { white-space: normal; overflow-wrap: anywhere; }
}
</style>
