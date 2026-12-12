<template>
    <div class="picker-content">
        <div role="search" class="picker-search">
            <label class="visually-hidden" for="location-search">{{ t.search }}</label>
            <input id="location-search" ref="search" v-model="query" type="search" :placeholder="t.search" autocomplete="off">
        </div>
        <div class="picker-toolbar">
            <button class="text-action" type="button" @click="showCountries = !showCountries">
                {{ showCountries ? t.serverList : t.countryList }}
            </button>
            <button class="text-action" type="button" :disabled="vpn.serversLoading" @click="vpn.loadServers(true)">
                {{ t.refresh }}
            </button>
        </div>
        <p role="status" class="catalog-status muted">{{ catalogMessage }}</p>
        <ul ref="results" class="location-list" :aria-label="showCountries ? t.countryList : t.serverList">
            <li v-for="location in visibleLocations" :key="location.key">
                <button
                    type="button"
                    class="location-choice"
                    :aria-current="location.key === selectedKey ? 'true' : undefined"
                    :aria-disabled="busy"
                    @click="$emit('pick', location)"
                >
                    <span v-if="location.flag" class="country-flag" aria-hidden="true">{{ location.flag }}</span>
                    <span class="location-text">
                        <strong>{{ location.name }}</strong>
                        <small v-if="location.hint">{{ location.hint }}</small>
                    </span>
                </button>
                <button
                    v-if="location.key"
                    type="button"
                    class="location-favorite"
                    :aria-label="favoriteLabel(location)"
                    :aria-pressed="favorites.has(location.key)"
                    :aria-disabled="savingFavorite"
                    @click="toggleFavorite(location.key)"
                >
                    <span aria-hidden="true">{{ favorites.has(location.key) ? '★' : '☆' }}</span>
                </button>
            </li>
        </ul>
        <p class="error" role="alert">{{ error }}</p>
    </div>
</template>

<script>
import useVpnStore from '../stores/useVpnStore';
import { regionName, popupMessages } from '../i18n/popup';
import { countryCode } from '../utils/location-preferences';
import { countryFlag, serverDisplay } from '../utils/server-display';
import { sendBackgroundMessage } from '../utils/background-message';

const compareLocations = new Intl.Collator(undefined, { numeric: true }).compare;
const searchable = (value) => value.normalize('NFD').replace(/\p{Mark}/gu, '').toLowerCase();

export default {
    props: {
        selectedKey: { type: String, required: true },
        busy: { type: Boolean, required: true },
    },
    emits: ['pick'],

    data() {
        return {
            vpn: useVpnStore(), t: popupMessages, query: '', showCountries: false,
            savingFavorite: false, error: '',
        };
    },

    computed: {
        favorites() {
            return new Set(this.vpn.preferences.favorites);
        },

        catalogLocations() {
            const countries = new Map();
            const servers = this.vpn.servers.map((server) => {
                const code = countryCode(server.country_code);
                if (code && !countries.has(code)) {
                    countries.set(code, { key: `country:${code}`, name: regionName(code), country: code, flag: countryFlag(code) });
                }
                const region = countries.get(code);
                const display = serverDisplay(server, region?.name || '');
                return { ...display, key: `server:${server.id}`, serverId: server.id, country: code, flag: region?.flag };
            });
            return { countries: [...countries.values()], servers };
        },

        visibleLocations() {
            const query = searchable(this.query.trim());
            const terms = query ? query.split(/\s+/) : [];
            const source = this.showCountries ? this.catalogLocations.countries : this.catalogLocations.servers;
            const recents = this.vpn.privateWindow ? [] : this.vpn.preferences.recents;
            const rank = (key) => this.favorites.has(key) ? 0 : recents.includes(key) ? 1 : 2;
            const locations = source.filter(({ name, hint, country }) => {
                if (!terms.length) return true;
                const label = searchable([name, hint, country].filter(Boolean).join(' '));
                return terms.every((term) => label.includes(term));
            }).sort((left, right) =>
                rank(left.key) - rank(right.key) || compareLocations(left.name, right.name) ||
                compareLocations(left.hint || '', right.hint || ''));
            if (!query) locations.unshift({ key: '', name: this.t.anyCountry });
            return locations.map((location) => recents.includes(location.key) && !this.favorites.has(location.key)
                ? { ...location, hint: [location.hint, this.t.recent].filter(Boolean).join(' · ') } : location);
        },

        catalogMessage() {
            if (this.vpn.serversLoading) return this.t.loading;
            if (this.vpn.serversMeta?.source === 'error') return this.t.catalogError;
            return this.visibleLocations.some(({ key }) => key) ? '' : this.t.noLocations;
        },
    },

    watch: {
        query: 'resetScroll',
        showCountries: 'resetScroll',
    },

    async mounted() {
        await this.$nextTick();
        this.$refs.search?.focus();
    },

    methods: {
        resetScroll() {
            this.$refs.results.scrollTop = 0;
        },

        favoriteLabel(location) {
            const action = this.favorites.has(location.key) ? this.t.unfavorite : this.t.favorite;
            return [action, location.name, location.hint].filter(Boolean).join(' · ');
        },

        async toggleFavorite(locationKey) {
            if (this.savingFavorite) return;
            this.savingFavorite = true;
            this.error = '';
            try {
                await sendBackgroundMessage({ type: 'toggleLocationFavorite', locationKey });
            } catch {
                this.error = this.t.saveError;
            } finally {
                this.savingFavorite = false;
            }
        },
    },
};
</script>

<style scoped>
.picker-content {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    gap: .375rem;
    font-size: .86rem;
}

.picker-search input {
    width: 100%;
    min-width: 0;
    min-height: 38px;
    padding: .375rem .625rem;
    color: inherit;
    border: 1px solid var(--border-strong);
    border-radius: .55rem;
    background: #fff;
}

.picker-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: .25rem .6rem;
}

.picker-toolbar button { min-height: 28px; }
.catalog-status:empty, .picker-content .error:empty { display: none; }

.location-list {
    flex: 1;
    min-height: 3rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
    list-style: none;
    border-top: 1px solid var(--border-color);
}

.location-list li {
    display: flex;
    align-items: center;
    gap: .25rem;
    padding: .125rem .15rem;
    border-bottom: 1px solid var(--border-color);
}

.location-choice {
    display: flex;
    align-items: center;
    gap: .55rem;
    flex: 1;
    min-width: 0;
    min-height: 40px;
    padding: .25rem .5rem;
    border: 0;
    border-radius: .45rem;
    background: transparent;
    color: var(--text-main);
    text-align: start;
    font-size: .8125rem;
    overflow-wrap: anywhere;
}

.location-text { min-width: 0; }
.location-choice strong { font-weight: 650; }
.location-choice small { display: block; margin-top: .1rem; color: var(--text-muted); font-size: .75rem; }
.location-choice:hover, .location-favorite:hover { background: var(--accent-tint); }
.location-choice[aria-current="true"] { background: var(--accent-tint-strong); color: var(--accent-ink); }
.location-choice:focus-visible, .location-favorite:focus-visible { outline-offset: -2px; }

.location-favorite {
    flex: 0 0 36px;
    min-height: 36px;
    color: var(--accent-ink);
    border: 0;
    border-radius: .45rem;
    background: transparent;
    font-size: 1.22rem;
}

@media (max-height: 220px) {
    .location-list { max-height: 8rem; }
}
@media (max-width: 240px) {
    .location-choice { gap: .35rem; padding-inline: .4rem; }
    .location-choice .country-flag { width: 24px; height: 24px; font-size: .95rem; }
}

@media (pointer: coarse) {
    .picker-search input,
    .picker-toolbar button,
    .location-choice,
    .location-favorite { min-height: 44px; }
    .location-favorite { flex-basis: 44px; }
}
</style>
