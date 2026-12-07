import { defineStore } from 'pinia';
import { sendBackgroundMessage } from '../utils/background-message.js';
import { readLocationPreferences } from '../utils/location-preferences';
import { compileDomainPolicy, readDomainPolicy } from '../utils/domain-policy';
import { isRequiredProxyBypass } from '../utils/proxy';
import log from '../utils/logger';

const pendingCatalogs = new WeakMap();

const useServerStore = defineStore('server', {
    state: () => ({
        servers: [],
        serversLoading: false,
        serversMeta: null,
        active: null,
        enabled: false,
        selectionMode: 'automatic',
        manualServerId: '',
        preferredCountry: '',
        alternativeCountry: '',
        privateWindow: true,
        preferences: readLocationPreferences(),
        policy: readDomainPolicy(),
        failoverPhase: 'off',
        failoverError: '',
    }),

    getters: {
        matchesPolicy: (state) => compileDomainPolicy(state.policy),
    },

    actions: {
        domainRoute(domain) {
            if (isRequiredProxyBypass(domain)) return 'requiredBypass';
            if (this.matchesPolicy(domain)) return 'excluded';
            if (!this.enabled) return 'offRoute';
            return this.failoverPhase === 'connected' ? 'proxyRoute' : 'waitingRoute';
        },

        clearCatalog() {
            pendingCatalogs.delete(this);
            this.servers = [];
            this.serversMeta = null;
            this.serversLoading = false;
        },

        async loadServers(forceRefresh = false) {
            if (pendingCatalogs.has(this)) return pendingCatalogs.get(this);
            this.serversLoading = true;
            const request = sendBackgroundMessage({
                type: 'loadServers',
                forceRefresh,
                serverId: this.manualServerId || this.active?.id,
            }).then((result) => {
                if (pendingCatalogs.get(this) !== request) return;
                this.servers = result.servers || [];
                this.serversMeta = result.meta;
            }).catch((error) => {
                if (pendingCatalogs.get(this) !== request) return;
                log.error('vpn-store', 'Error loading servers:', error);
                this.serversMeta = { source: 'error', error: error.message };
            }).finally(() => {
                if (pendingCatalogs.get(this) !== request) return;
                pendingCatalogs.delete(this);
                this.serversLoading = false;
            });
            pendingCatalogs.set(this, request);
            return request;
        },

        async selectLocation({ selectionMode = 'automatic', serverId, preferredCountry } = {}) {
            const status = await sendBackgroundMessage({
                type: 'setProxySelection', selectionMode, serverId, preferredCountry,
                privateWindow: this.privateWindow,
            });
            this.applyFailoverStatus(status);
        },

        applyPreferences(preferences) {
            this.preferences = readLocationPreferences(preferences);
        },

        applyPolicy(policy) {
            this.policy = readDomainPolicy(policy);
        },

        applyFailoverStatus(status) {
            if (!status) return;
            this.enabled = status.enabled === true;
            this.selectionMode = status.selectionMode === 'manual' ? 'manual' : 'automatic';
            this.manualServerId = status.manualServerId || '';
            this.preferredCountry = status.preferredCountry || '';
            this.alternativeCountry = status.alternativeCountry || '';
            this.failoverPhase = status.phase || 'off';
            this.failoverError = status.lastError || '';
            if (Object.hasOwn(status, 'activeServer')) this.active = status.activeServer;
        },

    },

});

export default useServerStore;
