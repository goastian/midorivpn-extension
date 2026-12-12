<template>
    <div class="container-control">
        <div class="connection-status row items-center ga-sm" :class="{ active: vpn.failoverPhase === 'connected' && !dataExhausted }" role="status">
            <span class="status-dot" aria-hidden="true"></span>
            <span>{{ status }}</span>
        </div>

        <button
            type="button"
            class="btn-control row items-center justify-center ga-xs"
            :class="{ active: vpn.enabled }"
            :aria-disabled="(connecting || dataExhausted) && !vpn.enabled"
            :disabled="dataExhausted && !vpn.enabled"
            @click="enableproxy"
        >
            <svg v-if="connecting" class="spinner" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="10" stroke="currentColor" opacity=".35" stroke-width="2.5" />
                <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
            </svg>
            <!-- Lucide power icon (MIT) -->
            <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 3v9" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
                <path d="M6.5 5.5a8 8 0 1 0 11 0" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
            {{ vpn.enabled ? t.disconnect : t.connect }}
        </button>

        <p class="permission-error" role="alert">{{ error }}</p>
    </div>
</template>

<script>
import useVpnStore from '../stores/useVpnStore';
import { sendBackgroundMessage } from '../utils/background-message';
import { hasRequiredVpnPermissions } from '../utils/permissions';
import { popupMessages } from '../i18n/popup';
import { planMessages } from '../i18n/plans';

export default {
    props: { dataExhausted: Boolean },
    data() {
        return { vpn: useVpnStore(), t: popupMessages, error: '', connecting: false, intent: 0 };
    },

    computed: {
        status() {
            if (this.dataExhausted) return planMessages.exhausted;
            if (this.vpn.failoverPhase === 'connected') return this.t.connected;
            if (this.vpn.failoverPhase === 'retrying') return this.t.retrying;
            if (this.connecting || this.vpn.failoverPhase === 'connecting') return this.t.connecting;
            return this.vpn.failoverError ? this.t.interrupted : this.t.disconnected;
        },
    },

    methods: {
        async enableproxy() {
            if ((this.connecting || this.dataExhausted) && !this.vpn.enabled) return;
            const intent = ++this.intent;
            const disconnecting = this.vpn.enabled;
            this.error = '';
            this.connecting = true;
            try {
                if (!disconnecting && !(await hasRequiredVpnPermissions())) {
                    this.error = this.t.permissions;
                    return;
                }
                const status = await sendBackgroundMessage({
                    type: disconnecting ? 'disconnectProxy' : 'connectProxy',
                    privateWindow: this.vpn.privateWindow,
                });
                if (this.intent === intent) this.vpn.applyFailoverStatus(status);
            } catch {
                if (this.intent === intent) this.error = this.t.connectionError;
            } finally {
                if (this.intent === intent) this.connecting = false;
            }
        },
    },
};
</script>

<style scoped>
.container-control {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: .375rem;
    padding: var(--section-padding) .5rem var(--section-padding) .75rem;
    border: 1px solid var(--border-color);
    border-radius: .625rem;
    background: var(--card-bg);
}

.connection-status {
    flex: 1 1 6rem;
    min-width: 0;
    color: var(--text-muted);
    font-size: .8125rem;
    font-weight: 650;
    overflow-wrap: anywhere;
}

.connection-status.active {
    color: var(--accent-ink);
}

.status-dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--border-strong);
}

.connection-status.active .status-dot {
    background: var(--accent-ink);
}

.btn-control {
    min-height: 40px;
    max-width: 100%;
    margin-inline-start: auto;
    padding: .25rem .625rem;
    border: 1px solid transparent;
    border-radius: .45rem;
    background: var(--primary);
    color: var(--primary-ink);
    font-size: .8125rem;
    font-weight: 650;
}

.btn-control svg { flex: none; }
.btn-control:hover:not([aria-disabled="true"]) { background: var(--primary-hover); }

.btn-control.active {
    border-color: var(--border-strong);
    background: var(--bg-main);
    color: var(--accent-ink);
}

.btn-control.active:hover { background: var(--accent-tint); }
.btn-control:active:not([aria-disabled="true"]) { transform: translateY(1px); }

.spinner {
    @media (prefers-reduced-motion: no-preference) {
        animation: spin .75s linear infinite;
    }
}

@keyframes spin {
    to { transform: rotate(360deg); }
}

.permission-error:empty {
    display: none;
}

.permission-error:not(:empty) {
    flex: 1 0 100%;
    color: #9f1239;
    background: #FFF1F2;
    border: 1px solid #FECDD3;
    border-radius: .4rem;
    padding: .3rem .5rem;
    font-size: .7rem;
    font-weight: 600;
    line-height: 1.25;
}

@media (pointer: coarse) {
    .btn-control { min-height: 44px; }
}
</style>
