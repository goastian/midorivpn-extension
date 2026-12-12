<template>
    <div ref="root" class="container-options" @keydown.esc.stop="closeMenu">
        <button
            ref="trigger"
            type="button"
            class="menu-btn"
            :class="{ active: show }"
            :aria-label="t.accountMenu"
            :aria-expanded="show"
            @click="show = !show"
        >
            <div v-if="userInitial" class="avatar-circle">
                <span>{{ userInitial }}</span>
            </div>
            <!-- Lucide more-vertical or user icon (MIT) -->
            <svg v-else aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
            </svg>
        </button>

        <div v-if="show" class="dialog">
            <OptionsMenu :user="user" />
        </div>
    </div>
</template>

<script>
import { defineAsyncComponent } from 'vue';
import { popupMessages } from '../i18n/popup';
import { sendBackgroundMessage } from '../utils/background-message';
import log from '../utils/logger';

export default {
    components: { OptionsMenu: defineAsyncComponent(() => import('./OptionsMenu.vue')) },

    data() {
        return { show: false, t: popupMessages, user: {}, userLoaded: false };
    },

    computed: {
        userInitial() {
            return (this.user.name || this.user.email || '').slice(0, 1).toUpperCase();
        },
    },

    watch: {
        show(open) {
            if (open && !this.userLoaded) void this.loadUser();
        },
    },

    mounted() {
        document.addEventListener('pointerdown', this.closeOutside);
    },

    beforeUnmount() {
        document.removeEventListener('pointerdown', this.closeOutside);
    },

    methods: {
        closeMenu() {
            if (!this.show) return;
            this.show = false;
            this.$refs.trigger.focus();
        },

        closeOutside(event) {
            if (!this.$refs.root.contains(event.target)) this.show = false;
        },

        async loadUser() {
            try {
                this.user = await sendBackgroundMessage({ type: 'loadUser' }) || {};
                this.userLoaded = true;
            } catch (error) {
                log.error('options', 'Error loading user:', error);
            }
        },

    },
};
</script>

<style scoped>
.container-options {
    height: 100%;
    position: relative;
    display: flex;
    align-items: center;
}

.menu-btn {
    width: 32px;
    height: 32px;
    border: 1px solid var(--border-color);
    background-color: var(--bg-main);
    color: var(--accent-ink);
    border-radius: 50%;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all .2s ease;
}

.menu-btn:hover,
.menu-btn.active {
    background-color: var(--accent-tint);
    border-color: var(--border-strong);
}

.avatar-circle {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: var(--primary);
    color: var(--primary-ink);
    font-size: .78rem;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
}

.dialog {
    position: absolute;
    inset-block-start: calc(100% + .35rem);
    inset-inline-end: 0;
    width: min(250px, calc(100vw - 1.25rem));
    max-height: max(4rem, calc(100dvh - 3.25rem));
    overflow: auto;
    background: white;
    border: 1px solid var(--border-color);
    border-radius: .75rem;
    box-shadow: 0 16px 36px rgb(5 41 29 / .18);
    z-index: 2;
}

@media (pointer: coarse) {
    .menu-btn { width: 44px; height: 44px; }
    .dialog { max-height: max(4rem, calc(100dvh - 4rem)); }
}
</style>
