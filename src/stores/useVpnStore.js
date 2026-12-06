import { defineStore } from "pinia";
import log from '../utils/logger.js';
import { resolveProxyServer } from '../utils/proxy-routing';
import useConnectionStore from './useStore.js';

function sendBackgroundMessage(message) {
    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(message, (response) => {
            if (chrome.runtime?.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }
            if (!response?.success) {
                reject(new Error(response?.error || 'Background request failed'));
                return;
            }
            resolve(response.data);
        });
    });
}

const pendingLoads = new WeakMap();

const useServerStore = defineStore('server', {
    state: () => ({
        servers: [],
        serversLoading: false,
        serversMeta: null,
        active: null,
        connectionId: null,
    }),

    actions: {
        loadServers() {
            if (pendingLoads.has(this)) return pendingLoads.get(this);
            this.serversLoading = true;
            const load = sendBackgroundMessage({ type: 'loadServers' })
                .then(({ servers, meta }) => {
                    this.servers = servers;
                    this.serversMeta = meta;
                })
                .catch((error) => {
                    this.servers = [];
                    this.serversMeta = { source: 'error' };
                    log.error('vpn-store', 'Error loading servers:', error);
                })
                .then(async () => {
                    const { server } = await chrome.storage.local.get('server');
                    const saved = server?.active;
                    const matching = this.servers.find((entry) => entry.id === saved?.id);
                    const next = matching || this.servers[0];
                    this.active = matching || null;
                    if (!next) return;

                    const previousProxy = resolveProxyServer(saved);
                    const nextProxy = resolveProxyServer(next);
                    if (!matching || previousProxy?.host !== nextProxy.host || previousProxy?.port !== nextProxy.port ||
                        previousProxy?.scheme !== nextProxy.scheme) {
                        await this.setActive(next);
                    }
                })
                .catch((error) => log.error('vpn-store', 'Error restoring selected location:', error))
                .finally(() => {
                    pendingLoads.delete(this);
                    this.serversLoading = false;
                });
            pendingLoads.set(this, load);
            return load;
        },

        async setActive(server) {
            // Deep-clone to strip Vue reactive Proxy wrappers; otherwise the
            // object cannot be passed to chrome.storage / chrome.runtime
            // (DataCloneError: Proxy object could not be cloned).
            const result = await sendBackgroundMessage({ type: 'selectServer', server: JSON.parse(JSON.stringify(server)) });
            this.active = result.active;
            useConnectionStore().applySnapshot(result.snapshot);
            if (result.snapshot.failureReason) throw new Error('Could not apply this location. Browsing remains blocked.');
            log.diag('vpn-store', 'setActive', {
                activeId: this.active?.id || null,
                name: this.active?.name || null,
                proxyPort: this.active?.proxy_port || null,
                supportsProxy: this.active?.supports_proxy,
            });
        },

        async provisionConnection() {
            log.diag('vpn-store', 'provisionConnection:start', {
                activeId: this.active?.id || null,
                proxyPort: this.active?.proxy_port || null,
                supportsProxy: this.active?.supports_proxy,
            });
            if (!this.active) return 'No server selected';
            if (this.active.supports_proxy === false || !this.active.proxy_port) {
                return 'Selected server does not support browser proxy mode';
            }

            try {
                await sendBackgroundMessage({
                    type: 'provisionConnection',
                    serverId: this.active.id,
                    activeServer: JSON.parse(JSON.stringify(this.active)),
                });

                this.connectionId = null;
                log.diag('vpn-store', 'provisionConnection:ok', { activeId: this.active.id });
                return null; // success
            } catch (error) {
                log.error('vpn-store', 'Error provisioning connection:', error);
                return error.message || 'Failed to create connection';
            }
        },
    },

    getters: {
        persistFields() {
            return [];
        },
    },
});

export default useServerStore;
