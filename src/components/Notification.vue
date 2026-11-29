<template>
    <Transition name="notice">
        <div v-if="notification.show" class="notice-layer" :class="{ full: notification.full }">
            <div class="notification" :class="notification.notification.type" :role="notification.notification.type === 'error' ? 'alert' : 'status'">
                <span class="notice-icon" aria-hidden="true">
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="9" />
                        <path v-if="notification.notification.type === 'success'" d="m8 12 3 3 5-6" />
                        <path v-else d="M12 7v6m0 4h.01" />
                    </svg>
                </span>
                <div class="notice-copy">
                    <h2>{{ notification.notification.title }}</h2>
                    <p>{{ notification.notification.description }}</p>
                </div>
                <button type="button" class="close-btn" aria-label="Dismiss notification" @click="$emit('close')">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
                </button>
            </div>
        </div>
    </Transition>
</template>

<script>
import useNotificationStore from '../stores/useNotificationStore.js';

export default {
    name: 'Notification',
    emits: ['close'],
    data() {
        return { notification: useNotificationStore() };
    },
};
</script>

<style scoped>
.notice-layer { position: absolute; inset: 0; z-index: var(--layer-notice); padding: 12px; pointer-events: none; }
.notice-layer.full { background: rgb(6 43 32 / 18%); pointer-events: auto; }
.notification { display: flex; align-items: flex-start; gap: 10px; padding: 15px 12px; border: 1px solid var(--line); border-radius: 14px; background: var(--paper); box-shadow: var(--shadow-menu); pointer-events: auto; }
.notice-icon { display: flex; color: var(--link); margin-top: 1px; }
.notice-copy { min-width: 0; flex: 1; overflow-wrap: anywhere; }
h2 { font-size: 13px; font-weight: 600; }
p { font-size: 12px; margin-top: 5px; color: var(--muted); line-height: 1.5; }
.notification.error { background: var(--danger-soft); border-color: #eed2d5; }
.error .notice-icon { color: var(--danger); }
.notification.success { background: var(--mint-soft); }
.close-btn { width: 24px; height: 24px; border: 0; border-radius: 7px; display: grid; place-items: center; background: transparent; color: var(--muted); }
.close-btn:hover { background: rgb(6 43 32 / 7%); color: var(--ink); }
.notice-enter-active, .notice-leave-active { transition: opacity 180ms ease, transform 280ms var(--ease-out); }
.notice-enter-from, .notice-leave-to { opacity: 0; transform: translateY(-10px); }
</style>
