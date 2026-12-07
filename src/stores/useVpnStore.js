import { defineStore } from 'pinia';
import { sendBackgroundMessage } from '../utils/background-message.js';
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
        failoverPhase: 'off',
        failoverError: '',
    }),

    actions: {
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

        async setActive(server) {
            const status = await sendBackgroundMessage({
                type: 'setProxySelection',
                selectionMode: 'manual',
                serverId: server?.id,
            });
            this.applyFailoverStatus(status);
        },

        async setAutomatic() {
            const status = await sendBackgroundMessage({ type: 'setProxySelection', selectionMode: 'automatic' });
            this.applyFailoverStatus(status);
        },

        applyFailoverStatus(status) {
            if (!status) return;
            this.enabled = status.enabled === true;
            this.selectionMode = status.selectionMode === 'manual' ? 'manual' : 'automatic';
            this.manualServerId = status.manualServerId || '';
            this.failoverPhase = status.phase || 'off';
            this.failoverError = status.lastError || '';
            if (Object.hasOwn(status, 'activeServer')) this.active = status.activeServer;
        },

    },

});

export default useServerStore;
