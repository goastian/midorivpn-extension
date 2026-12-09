<template>
    <div class="containerApp" :class="{ 'is-hidden': !visible }" :aria-busy="isLoggedIn === null">
        <Home v-if="isLoggedIn === false" />
        <Main v-else-if="isLoggedIn" :key="sessionRevision" />
        <Notification
            @close="removeNotification"
        />
    </div>
</template>

<script>
import useNotificationStore from "./stores/useNotificationStore.js";
import useVpnStore from './stores/useVpnStore';
import { sendBackgroundMessage } from './utils/background-message.js';
import { defineAsyncComponent } from 'vue';
import Main from './pages/Main.vue';
import Notification from './components/Notification.vue';
import { DOMAIN_POLICY_KEY } from './utils/domain-policy';
import { LOCATION_PREFERENCES_KEY } from './utils/location-preferences';
import log from './utils/logger';
export default {

  components: {
    Home: defineAsyncComponent(() => import('./pages/Home.vue')),
    Main,
    Notification,
  },

  provide() {
    return {
      app_name: process.env.APP_NAME,
    }
  },
  data() {
    return {
      isLoggedIn: null,
      visible: !document.hidden,
      sessionRevision: 0,
      vpn: useVpnStore(),
      notifications: useNotificationStore(),
    }
  },

  mounted() {
    document.addEventListener('visibilitychange', this.updateVisibility);
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      this._storageListener = (changes, area) => {
        if (area !== 'local') return;
        if (changes.midori_proxy_failover_v1?.newValue) {
          this.vpn.applyFailoverStatus(changes.midori_proxy_failover_v1.newValue);
        }
        if (changes[DOMAIN_POLICY_KEY]) this.vpn.applyPolicy(changes[DOMAIN_POLICY_KEY].newValue);
        if (changes[LOCATION_PREFERENCES_KEY]) this.vpn.applyPreferences(changes[LOCATION_PREFERENCES_KEY].newValue);
        const session = changes.midori_auth_session_v1;
        if (session && session.oldValue !== session.newValue) {
          this.sessionRevision += 1;
          this.vpn.clearCatalog();
          this.isLoggedIn = null;
        }
        if (session || changes.access_token_enc || changes.refresh_token_enc || changes.token_expires_at) {
          void this.checkAuth();
        }
      };
      chrome.storage.onChanged.addListener(this._storageListener);
    }
    void this.checkAuth();
  },

  beforeUnmount() {
    this._authRequest = null;
    document.removeEventListener('visibilitychange', this.updateVisibility);
    if (this._storageListener && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(this._storageListener);
    }
  },

  methods: {
    updateVisibility() {
      this.visible = !document.hidden;
    },

    async checkAuth() {
      const request = sendBackgroundMessage({ type: 'getViewSession' });
      this._authRequest = request;
      try {
        const { signedIn, status, preferences, policy } = await request;
        if (this._authRequest !== request) return;
        const loadCatalog = signedIn && !this.isLoggedIn;
        this.isLoggedIn = signedIn;
        if (!signedIn) {
          this.vpn.clearCatalog();
          return;
        }
        this.vpn.applyFailoverStatus(status);
        this.vpn.applyPreferences(preferences);
        this.vpn.applyPolicy(policy);
        if (loadCatalog && this.vpn.selectionMode === 'manual' && !this.vpn.active) await this.vpn.loadServers();
      } catch (err) {
        if (this._authRequest !== request) return;
        log.error('app', 'auth check error:', err);
        this.vpn.clearCatalog();
        this.isLoggedIn = false;
      }
    },

    removeNotification() {
      this.notifications.remove();
    }
  }
}

</script>

<style scoped>
.containerApp {
  position: relative;
  width: 100%;
  min-height: 100%;
}

@media screen and (min-width: 360px) and (pointer: coarse) {
  .containerApp {
    width: 100%;
    min-width: 0;
    height: auto;
    min-height: min(var(--popup-height), 100dvh);
  }
}
.containerApp.is-hidden :deep(*) {
  animation-play-state: paused !important;
}
</style>
