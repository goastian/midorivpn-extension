<template>
    <div class="picker-content">
        <div role="search" class="field">
            <label class="visually-hidden" for="location-search">{{ t.search }}</label>
            <input id="location-search" ref="search" v-model="query" type="search" :placeholder="t.search" autocomplete="off">
        </div>
        <div class="picker-toolbar">
            <button class="text-action" type="button" @click="showServers = !showServers">
                {{ showServers ? t.countryList : t.serverList }}
            </button>
            <button class="text-action" type="button" :disabled="vpn.serversLoading" @click="vpn.loadServers(true)">
                {{ t.refresh }}
            </button>
        </div>
        <p role="status" class="muted">{{ catalogMessage }}</p>
        <ul class="location-list" :aria-label="t.location">
            <li v-for="location in visibleLocations" :key="location.key">
                <button
                    type="button"
                    class="location-choice"
                    :aria-current="location.key === selectedKey ? 'true' : undefined"
                    :aria-disabled="busy"
                    @click="$emit('pick', location)"
                >
                    {{ location.name }}
                    <small v-if="location.hint">{{ location.hint }}</small>
                </button>
                <button
                    v-if="location.key"
                    type="button"
                    class="location-favorite secondary"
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
import { sendBackgroundMessage } from '../utils/background-message';

const searchable = (value) => value.normalize('NFD').replace(/\p{Mark}/gu, '').toLowerCase();

export default {
    props: {
        selectedKey: { type: String, required: true },
        busy: { type: Boolean, required: true },
    },
    emits: ['pick'],

    data() {
        return {
            vpn: useVpnStore(), t: popupMessages, query: '', showServers: this.selectedKey.startsWith('server:'),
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
                let country = countries.get(code)?.name;
                if (code && !country) {
                    country = regionName(code);
                    countries.set(code, { key: `country:${code}`, name: country, country: code });
                }
                return { key: `server:${server.id}`, name: server.name || server.id, hint: country || server.location, serverId: server.id };
            });
            return [...countries.values(), ...servers].map((location) => ({
                ...location,
                search: searchable([location.name, location.hint, location.country].filter(Boolean).join(' ')),
            }));
        },

        visibleLocations() {
            const search = searchable(this.query.trim());
            const recents = this.vpn.privateWindow ? [] : this.vpn.preferences.recents;
            const matches = (location) => (this.showServers ? !!location.serverId : (!location.serverId || !!search)) &&
                (!search || location.search.includes(search));
            const rank = (location) => this.favorites.has(location.key) ? 0 : recents.includes(location.key) ? 1 : 2;
            const sort = (left, right) => rank(left) - rank(right) ||
                Number(!left.country) - Number(!right.country) || left.name.localeCompare(right.name);
            const sorted = this.catalogLocations.filter(matches).sort(sort);
            if (!this.showServers && !search) sorted.unshift({ key: '', name: this.t.anyCountry });
            return sorted.map((location) => recents.includes(location.key) && !this.favorites.has(location.key)
                ? { ...location, hint: [location.hint, this.t.recent].filter(Boolean).join(' · ') } : location);
        },

        catalogMessage() {
            if (this.vpn.serversLoading) return this.t.loading;
            if (this.vpn.serversMeta?.source === 'error') return this.t.catalogError;
            if (!this.visibleLocations.some(({ key }) => key)) return this.t.noLocations;
            return '';
        },
    },

    mounted() {
        this.$refs.search.focus();
    },

    methods: {
        favoriteLabel(location) {
            return `${this.favorites.has(location.key) ? this.t.unfavorite : this.t.favorite} · ${location.name}`;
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
.picker-toolbar { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .3rem; }
small { color: #475569; }
.picker-content { font-size: .78rem; }
.picker-toolbar { margin: .2rem .15rem; }
.location-list { list-style: none; padding: .15rem; }
.location-list li { display: flex; align-items: stretch; gap: .3rem; padding: .1rem 0; }
.location-choice {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: 0;
    border-radius: .4rem;
    padding: .35rem .5rem;
    text-align: start;
    font-size: .83rem;
    overflow-wrap: anywhere;
}
.location-choice:hover { background: #f8fafc; }
.location-choice[aria-current="true"] { background: #f0f9ff; color: #075985; font-weight: 700; }
.location-choice small { display: block; }
.location-favorite { width: 2rem; padding: 0; font-size: 1.1rem; background: transparent; border-color: transparent; }
.location-favorite:hover { background: #f0f9ff; }
</style>
