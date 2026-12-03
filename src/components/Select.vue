<template>
    <div ref="root" class="selector" @keydown.esc.stop.prevent="closeDropdown" @focusout="onFocusOut">
        <button
            ref="trigger"
            type="button"
            class="selector-btn"
            :class="{ 'is-open': open }"
            :aria-expanded="open"
            :disabled="selecting"
            :aria-busy="selecting"
            aria-haspopup="listbox"
            aria-controls="location-list"
            :aria-label="selected ? `Virtual location: ${selected.label}` : 'Choose a virtual location'"
            @click="toggleDropdown"
            @keydown.down.prevent="openWithKeyboard"
            @keydown.up.prevent="openWithKeyboard"
        >
            <span class="server-flag-box" aria-hidden="true">{{ selected ? getCountryFlag(selected.country_code) : '◎' }}</span>
            <span class="selector-info">
                <span class="selector-label" :title="selected?.label">{{ selected ? selected.label : (showTriggerLoading ? 'Loading locations…' : 'Choose a location') }}</span>
                <span v-if="selected && selected.ip" class="selector-ip">{{ selected.ip }}</span>
                <span v-else class="selector-sub">{{ showTriggerLoading ? 'Finding available servers' : 'Choose where you browse from' }}</span>
            </span>
            <svg v-if="showTriggerLoading" class="spinner trigger-spinner" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".2" stroke-width="2" /><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
            <svg v-else class="chevron" :class="{ open }" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 9 6 6 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <Transition name="popover">
            <div v-if="open" id="location-list" ref="menu" class="selector-menu" role="listbox" aria-label="Virtual locations" :aria-busy="isLoading">
                <div class="menu-caption">Choose your location</div>
                <div v-if="isLoading" class="selector-loading" role="status">
                    <span class="loading-line"></span><span class="loading-line short"></span>
                    <span>Refreshing available locations…</span>
                </div>
                <template v-else-if="allOptions.length">
                    <button
                        v-for="(opt, index) in allOptions"
                        :key="opt.id"
                        type="button"
                        class="selector-item row items-center justify-between"
                        :class="{ active: selectedId === opt.id }"
                        role="option"
                        :tabindex="selectedId === opt.id || (!selected && index === 0) ? 0 : -1"
                        :aria-selected="selectedId === opt.id"
                        @click="pick(opt)"
                        @keydown="onOptionKeydown($event, index)"
                    >
                        <span class="row items-center ga-sm item-content">
                            <span class="item-flag" aria-hidden="true">{{ getCountryFlag(opt.country_code) }}</span>
                            <span class="item-main column">
                                <span class="item-label" :title="opt.label">{{ opt.label }}</span>
                                <span v-if="opt.ip" class="item-ip">{{ opt.ip }}</span>
                            </span>
                        </span>
                        <svg v-if="selectedId === opt.id" class="item-check" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12 4 4L19 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                    </button>
                </template>
                <p v-else class="selector-empty" role="status">{{ emptyMessage }}</p>
            </div>
        </Transition>
    </div>
</template>

<script>
import useVpnStore from '../stores/useVpnStore.js';
import log from '../utils/logger.js';
import { parseEndpointHost } from '../utils/proxy-routing';
import useNotificationStore from '../stores/useNotificationStore.js';

function countryCodeToFlag(countryCode) {
    if (!countryCode || countryCode.length !== 2) return '🌐';
    const codePoints = countryCode
        .toUpperCase()
        .split('')
        .map(char => 127397 + char.charCodeAt(0));
    return String.fromCodePoint(...codePoints);
}

export default {
    data() {
        return {
            vpn: useVpnStore(),
            open: false,
            loading: false,
            selecting: false,
        };
    },

    computed: {
        selectedId() {
            return this.vpn.active?.id ?? '';
        },

        allOptions() {
            return this.vpn.servers.map(s => ({
                id: s.id,
                label: s.name || s.country_code || 'Global Server',
                country_code: s.country_code || (s.name && s.name.length === 2 ? s.name : ''),
                ip: parseEndpointHost(s.endpoint || s.host) || '',
                _ref: s,
            }));
        },

        selected() {
            return this.allOptions.find(o => o.id === this.selectedId) ?? null;
        },

        isLoading() {
            return this.loading || this.vpn.serversLoading;
        },

        showTriggerLoading() {
            return this.vpn.serversLoading && !this.selected;
        },

        emptyMessage() {
            const m = this.vpn.serversMeta;
            if (m?.source === 'error') {
                return `Could not load servers: ${m.error || 'network error'}`;
            }
            if ((m?.total || 0) > 0 && (m?.eligibleProxy || 0) === 0) {
                return 'No proxy-enabled servers available.';
            }
            return 'No servers available';
        },
    },

    mounted() {
        this._clickOutside = (e) => {
            if (!this.$refs.root?.contains(e.target)) this.open = false;
        };
        document.addEventListener('click', this._clickOutside, true);
    },

    beforeUnmount() {
        document.removeEventListener('click', this._clickOutside, true);
    },

    methods: {
        getCountryFlag(code) {
            return countryCodeToFlag(code);
        },

        onFocusOut(event) {
            if (!this.$refs.root?.contains(event.relatedTarget)) this.open = false;
        },

        closeDropdown() {
            this.open = false;
            this.$refs.trigger?.focus();
        },

        async openWithKeyboard() {
            if (!this.open) await this.toggleDropdown();
            await this.$nextTick();
            if (!this.open) return;
            const options = this.$refs.menu?.querySelectorAll('[role="option"]');
            const index = this.allOptions.findIndex(option => option.id === this.selectedId);
            options?.[Math.max(0, index)]?.focus();
        },

        onOptionKeydown(event, index) {
            const options = this.$refs.menu?.querySelectorAll('[role="option"]');
            if (!options?.length) return;
            let next;
            if (event.key === 'ArrowDown') next = (index + 1) % options.length;
            if (event.key === 'ArrowUp') next = (index - 1 + options.length) % options.length;
            if (event.key === 'Home') next = 0;
            if (event.key === 'End') next = options.length - 1;
            if (next !== undefined) {
                event.preventDefault();
                options[next].focus();
            }
        },

        async toggleDropdown() {
            if (this.open) {
                this.open = false;
                log.diag('selector', 'dropdown:close');
                return;
            }
            this.open = true;
            this.loading = true;
            try {
                await this.vpn.loadServers();
            } finally {
                this.loading = false;
            }
        },

        async pick(opt) {
            if (this.selecting) return;
            this.selecting = true;
            log.diag('selector', 'pick', {
                id: opt?.id || null,
                label: opt?.label || null,
                ip: opt?.ip || null,
            });
            this.closeDropdown();
            try {
                await this.vpn.setActive(opt._ref);
            } catch (error) {
                useNotificationStore().add({ type: 'error', title: 'Location change failed', description: error.message });
            } finally {
                this.selecting = false;
            }
        },
    },
};
</script>

<style scoped>
.selector { position: relative; width: 100%; }
.selector-btn { display: flex; align-items: center; width: 100%; min-height: 64px; padding: 10px 13px; border: 1px solid var(--line); border-radius: 13px; background: var(--paper); gap: 11px; text-align: left; }
.selector-btn:hover, .selector-btn.is-open { border-color: #88b69e; background: #fcfefc; box-shadow: 0 3px 12px rgb(6 43 32 / 5%); }
.server-flag-box { width: 36px; height: 36px; border-radius: 11px; background: var(--paper-soft); display: grid; place-items: center; flex-shrink: 0; font-size: 22px; }
.selector-info { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.selector-label { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.selector-ip, .item-ip { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.selector-sub { font-size: 11px; color: var(--muted); }
.chevron { color: var(--muted); transition: transform var(--duration-medium) var(--ease-out); }
.chevron.open { transform: rotate(180deg); }
.trigger-spinner { color: var(--accent); }
.selector-menu { position: absolute; bottom: calc(100% + 8px); left: 0; right: 0; background: var(--paper); border: 1px solid var(--line); border-radius: 15px; box-shadow: var(--shadow-menu); padding: 6px; max-height: 220px; overflow-y: auto; z-index: var(--layer-menu); transform-origin: bottom center; }
.menu-caption { font-size: 10px; color: var(--muted); padding: 5px 9px 8px; }
.selector-item { width: 100%; border: 0; border-radius: 9px; background: transparent; padding: 9px; gap: 8px; text-align: left; }
.selector-item:hover { background: var(--paper-soft); }
.selector-item.active { background: var(--mint-soft); color: var(--link); }
.selector-item:focus-visible { outline-offset: -3px; }
.item-content { min-width: 0; flex: 1; gap: 11px; }
.item-flag { font-size: 21px; width: 29px; text-align: center; }
.item-main { min-width: 0; flex: 1; }
.item-label { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.item-check { color: var(--accent); }
.selector-empty { padding: 16px 12px; color: var(--muted); font-size: 12px; text-align: center; overflow-wrap: anywhere; }
.selector-loading { display: flex; flex-direction: column; gap: 7px; padding: 9px; color: var(--muted); font-size: 11px; }
.loading-line { display: block; width: 85%; height: 10px; border-radius: 5px; background: var(--line-soft); animation: loading-breathe 1.2s ease-in-out infinite; }
.loading-line.short { width: 55%; animation-delay: 100ms; }
@keyframes loading-breathe { 50% { opacity: .4; } }
</style>
