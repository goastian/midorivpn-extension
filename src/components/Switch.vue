<template>
    <div class="container-control" :class="{ connected: storage.state, busy: connecting }">
        <div class="connection-copy" role="status" aria-live="polite" aria-atomic="true">
            <div class="status-pill row items-center justify-center ga-xs">
                <span class="status-dot" aria-hidden="true"></span>
                <span>{{ statusLabel }}</span>
            </div>
            <h1>{{ statusHeading }}</h1>
            <p>{{ statusDescription }}</p>
        </div>
        <div class="control-wrapper">
            <div class="connection-ring ring-outer" aria-hidden="true"></div>
            <div class="connection-ring ring-inner" aria-hidden="true"></div>
            <div class="control-socket">
                <button
                    class="btn-control row items-center justify-center"
                    :disabled="connecting"
                    :aria-busy="connecting"
                    :aria-label="storage.state ? 'Disconnect' : 'Connect'"
                    :aria-pressed="storage.state"
                    @click="enableproxy"
                >
                    <svg v-if="connecting" class="spinner" width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".25" stroke-width="1.8" />
                        <path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                    </svg>
                    <svg v-else class="power-icon" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                        <path d="M12 3v9M6.5 5.5a8 8 0 1 0 11 0" />
                    </svg>
                </button>
            </div>
        </div>
        <span class="control-hint">{{ connecting ? 'Please wait' : (storage.state ? 'Click to disconnect' : 'Click to connect') }}</span>
        <Transition name="popover">
            <p v-if="permissionError" class="permission-error" role="alert">{{ permissionError }}</p>
        </Transition>
    </div>
</template>

<script>
import useStore from '../stores/useStore';
import { enableBadge, disableBadge } from '../utils/badge';
import { disableProxy, enableProxy, validateProxyReady } from '../utils/proxy';
import { requestRequiredVpnPermissions } from '../utils/permissions';

export default {
    data() {
        return {
            storage: useStore(),
            permissionError: '',
            connecting: false,
        }
    },

    computed: {
        statusLabel() {
            if (this.connecting) return this.storage.state ? 'Disconnecting…' : 'Connecting…';
            return this.storage.state ? 'Connected' : 'Not connected';
        },
        statusHeading() {
            if (this.connecting) return 'One moment…';
            return this.storage.state ? "You're connected." : 'Ready when you are.';
        },
        statusDescription() {
            if (this.connecting) return 'Updating your browser connection.';
            return this.storage.state ? 'Browser traffic uses your selected location.' : 'Choose a location and connect your browser.';
        },
    },

    methods: {
        async enableproxy() {
            if (this.connecting) return;
            this.permissionError = '';
            this.connecting = true;
            try {
                if (!this.storage.state) {
                    let ready = await validateProxyReady();
                    if (!ready.ok && ready.error === 'Missing browser permissions') {
                        const granted = await requestRequiredVpnPermissions();
                        if (granted) {
                            ready = await validateProxyReady();
                        }
                    }
                    if (!ready.ok) {
                        this.permissionError = ready.error || 'VPN proxy is not ready';
                        return;
                    }
                    const result = await enableProxy();
                    if (result) {
                        await this.storage.changeState();
                        enableBadge();
                    } else {
                        this.permissionError = 'Could not connect. Please try again.';
                    }
                } else {
                    const result = await disableProxy();
                    if (result) {
                        await this.storage.changeState();
                        disableBadge();
                    } else {
                        this.permissionError = 'Could not disconnect. Please try again.';
                    }
                }
            } catch (err) {
                this.permissionError = err?.message || 'Connection error';
            } finally {
                this.connecting = false;
            }
        },
    }
}
</script>

<style scoped>
.container-control { display: flex; flex-direction: column; align-items: center; padding: 16px 20px 14px; }
.connection-copy { width: 100%; text-align: center; }
.status-pill { width: fit-content; margin: 0 auto 7px; min-height: 22px; font-size: 11px; color: var(--muted); gap: 6px; }
.status-dot { width: 6px; height: 6px; border-radius: 50%; background: #81958a; transition: background-color var(--duration-medium) ease; }
.connected .status-pill { color: var(--link); }
.connected .status-dot { background: var(--accent); box-shadow: 0 0 0 3px rgb(0 133 88 / 9%); }
.busy .status-dot { background: var(--warning); animation: status-breathe 1.4s ease-in-out infinite; }
h1 { font-size: 27px; font-weight: 300; letter-spacing: -.03em; }
.connection-copy p { font-size: 12px; color: var(--muted); margin-top: 6px; }
.control-wrapper { position: relative; display: grid; place-items: center; width: 134px; height: 134px; margin: 8px 0 2px; }
.connection-ring { position: absolute; border: 1px solid rgb(0 133 88 / 12%); border-radius: 50%; pointer-events: none; transition: border-color 400ms ease; }
.ring-outer { inset: 0; }
.ring-inner { inset: 12px; }
.connected .ring-outer { border-color: rgb(0 133 88 / 22%); animation: connection-breathe 3.6s ease-in-out infinite; }
.connected .ring-inner { border-color: rgb(0 133 88 / 25%); }
.busy .ring-outer { border: 1px dashed var(--accent); animation: spin 12s linear infinite; }
.control-socket { width: 104px; height: 104px; padding: 5px; background: rgb(255 255 255 / 70%); border: 1px solid rgb(255 255 255 / 90%); border-radius: 50%; box-shadow: 0 6px 26px rgb(6 43 32 / 6%); }
.btn-control {
    width: 100%; height: 100%; border: 1px solid var(--line); border-radius: 50%;
    background: var(--paper); color: var(--button);
    box-shadow: 0 3px 8px rgb(6 43 32 / 4%);
    transition: background-color 350ms ease, color 350ms ease, box-shadow 350ms ease, transform var(--duration-medium) var(--ease-out);
}
.btn-control:hover:not(:disabled) { background: var(--button); color: var(--paper); transform: scale(1.045); box-shadow: 0 7px 20px rgb(6 43 32 / 16%); }
.btn-control:active:not(:disabled) { transform: scale(.96); }
.connected .btn-control { background: var(--button); color: var(--paper); border-color: var(--button); box-shadow: 0 6px 20px rgb(6 43 32 / 18%); }
.connected .btn-control:hover:not(:disabled) { background: var(--button-hover); }
.busy .btn-control { background: var(--mint-soft); color: var(--accent); }
.control-hint { font-size: 11px; color: var(--muted); }
.permission-error { margin-top: 12px; width: 100%; padding: 9px 12px; color: var(--danger); background: var(--danger-soft); border: 1px solid #eed2d5; border-radius: 10px; font-size: 12px; line-height: 1.4; text-align: center; overflow-wrap: anywhere; }
@keyframes connection-breathe { 0%, 100% { transform: scale(1); opacity: .75; } 50% { transform: scale(1.055); opacity: .35; } }
@keyframes status-breathe { 50% { opacity: .4; } }
</style>
