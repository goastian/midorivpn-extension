<template>
    <div ref="root" class="container-options" @keydown.esc.stop.prevent="closeMenu" @focusout="onFocusOut">
        <button ref="trigger" type="button" class="menu-btn" :class="{ 'active': show }" aria-label="Account and Settings" :aria-expanded="show" aria-controls="account-panel" @click="show = !show">
            <div v-if="userInitial" class="avatar-circle">
                <span>{{ userInitial }}</span>
            </div>
            <!-- Lucide more-vertical or user icon (MIT) -->
            <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
            </svg>
        </button>

        <Transition name="popover">
            <div v-if="show" id="account-panel" class="dialog column" role="region" aria-label="Your Astian account">
                <div class="dialog-header column">
                    <div class="row items-center ga-sm">
                        <div class="avatar-large row items-center justify-center">
                            <span>{{ userInitial || 'U' }}</span>
                        </div>
                        <div class="user-meta column">
                            <h2 class="user-name">{{ user.name || 'Your account' }}</h2>
                            <span class="user-email text-muted">{{ user.email || 'Signed in with Astian' }}</span>
                        </div>
                    </div>
                    <div class="plan-badge-row row items-center ga-xs">
                        <span class="plan-pill">Astian Account</span>
                    </div>
                </div>

                <div class="divider"></div>

                <div class="dialog-main column ga-xs">
                    <button type="button" class="menu-item row items-center ga-sm" @click="account">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="12" cy="12" r="3" />
                            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                        </svg>
                        <span>Manage account</span>
                    </button>
                </div>

                <div class="divider"></div>

                <div class="dialog-main column ga-xs">
                    <label class="menu-item row items-center ga-sm">
                        <input type="checkbox" :checked="settings.preferences.webRtcProtection" :disabled="settings.busy" @change="changePrivacy('webRtcProtection', $event)">
                        <span>Restrict WebRTC UDP</span>
                    </label>
                    <small>May affect calls. Does not certify absence of IP leaks.</small>
                    <small v-if="settings.preferences.webRtcProtection" role="status">{{ settings.effective.webRtcProtection?.applied ? 'WebRTC policy applied' : 'WebRTC policy unavailable or controlled elsewhere' }}</small>
                    <label class="menu-item row items-center ga-sm">
                        <input type="checkbox" :checked="settings.preferences.reducePrediction" :disabled="settings.busy" @change="changePrivacy('reducePrediction', $event)">
                        <span>Reduce network prediction</span>
                    </label>
                    <small v-if="settings.preferences.reducePrediction" role="status">{{ settings.effective.reducePrediction?.applied ? 'Prediction disabled' : 'Prediction setting unavailable or controlled elsewhere' }}</small>
                </div>
                <div class="divider"></div>
                <div class="dialog-footer">
                    <button type="button" class="logout-btn row items-center ga-sm" @click="logout">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                            <polyline points="16 17 21 12 16 7" />
                            <line x1="21" y1="12" x2="9" y2="12" />
                        </svg>
                        <span>Log out</span>
                    </button>
                </div>
            </div>
        </Transition>
    </div>
</template>

<script>
import useSettingsStore from '../stores/useSettingsStore.js';
import Auth from '../utils/authentification.ts';
import log from '../utils/logger.js';
import useNotificationStore from '../stores/useNotificationStore.js';

export default {
    data() {
        return {
            settings: useSettingsStore(),
            show: false,
            user: {},
        }
    },

    computed: {
        userInitial() {
            if (this.user?.name && this.user.name.length > 0) {
                return this.user.name[0].toUpperCase();
            }
            if (this.user?.email && this.user.email.length > 0) {
                return this.user.email[0].toUpperCase();
            }
            return '';
        }
    },

    created() {
        this.loadUser();
    },

    mounted() {
        this.settings.load().catch(error => log.warn('settings', error.message));
        this._clickOutside = (e) => {
            if (!this.$refs.root?.contains(e.target)) {
                this.show = false;
            }
        };
        document.addEventListener('click', this._clickOutside, true);
    },

    beforeUnmount() {
        document.removeEventListener('click', this._clickOutside, true);
    },

    methods: {
        async changePrivacy(key, event) {
            try { await this.settings.update({ [key]: event.target.checked }); }
            catch (error) {
                useNotificationStore().add({ type: 'error', title: 'Privacy setting failed', description: error.message });
                await this.settings.load().catch(() => {});
            }
        },
        closeMenu() {
            this.show = false;
            this.$refs.trigger?.focus();
        },

        onFocusOut(event) {
            if (!this.$refs.root?.contains(event.relatedTarget)) this.show = false;
        },
        loadUser() {
            chrome.runtime.sendMessage({ type: 'loadUser' }, (response) => {
                if (response?.success) {
                    this.user = response.data || {};
                } else {
                    log.error('options', 'Error loading user:', response?.error);
                }
            });
        },

        account() {
            const url = process.env.ACCOUNT_URL || process.env.API_URL || 'https://accounts.astian.org';
            chrome.tabs.create({ url }, function () {
                window.close();
            });
        },

        async logout() {
            const auth = new Auth();
            try {
                await auth.logout();
            } catch (error) {
                log.error('options', 'Sign out failed:', error);
                useNotificationStore().add({ type: 'error', title: 'Could not sign out', description: error.message });
                this.show = false;
            }
        }
    }
}
</script>

<style scoped>
.container-options { position: relative; display: flex; align-items: center; }
.menu-btn { width: 34px; height: 34px; border: 1px solid var(--line); background: var(--paper); color: var(--link); border-radius: 50%; display: grid; place-items: center; }
.menu-btn:hover, .menu-btn.active { border-color: #93baa5; background: var(--mint-soft); }
.avatar-circle { width: 100%; height: 100%; border-radius: inherit; background: var(--mint); color: var(--button); font-size: 12px; font-weight: 600; display: grid; place-items: center; }
.dialog { position: absolute; width: 258px; max-width: calc(100vw - 40px); background: var(--paper); top: 46px; right: 0; box-shadow: var(--shadow-menu); z-index: var(--layer-menu); border-radius: 16px; border: 1px solid var(--line); max-height: calc(100vh - 96px); overflow-y: auto; transform-origin: top right; }
.dialog-header { padding: 18px 16px 14px; background: var(--mint-soft); gap: 12px; }
.avatar-large { width: 36px; height: 36px; border-radius: 12px; background: var(--mint); color: var(--button); font-size: 15px; font-weight: 600; flex-shrink: 0; }
.user-meta { min-width: 0; flex: 1; }
.user-name { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.user-email { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; margin-top: 3px; }
.plan-pill { color: var(--link); font-size: 10px; font-weight: 600; }
.divider { width: 100%; height: 1px; background: var(--line-soft); }
.dialog-main, .dialog-footer { padding: 6px; }
.menu-item, .logout-btn { width: 100%; background: transparent; border: none; font-size: 12px; font-weight: 500; padding: 12px 10px; border-radius: 10px; text-align: left; gap: 10px; }
.menu-item:hover { background: var(--paper-soft); color: var(--link); }
.logout-btn { color: var(--danger); }
.logout-btn:hover { background: var(--danger-soft); }
.menu-item:focus-visible, .logout-btn:focus-visible { outline-offset: -3px; }
</style>
