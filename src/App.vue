<template>
    <div class="containerApp" :class="{ 'is-hidden': !visible }" :aria-busy="viewLoading">
        <div v-if="viewLoading" class="startup">
            <img src="/icons/logo.png" alt="Midori VPN" />
        </div>
        <Home v-if="isLoggedIn === false" />
        <Main v-else-if="isLoggedIn" v-show="mainReady" :key="sessionRevision" @ready="mainReady = true" />
        <Notification
            @close="removeNotification"
        />
    </div>
</template>

<script>
import useNotificationStore from "./stores/useNotificationStore.js";
import useVpnStore from './stores/useVpnStore';
import { sendBackgroundMessage } from './utils/background-message.js';
import Home from './pages/Home.vue';
import Main from './pages/Main.vue';
import Notification from './components/Notification.vue';
import { DOMAIN_POLICY_KEY } from './utils/domain-policy';
import { LOCATION_PREFERENCES_KEY } from './utils/location-preferences';
import log from './utils/logger';
export default {

  components: {
    Home,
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
      mainReady: false,
      visible: !document.hidden,
      sessionRevision: 0,
      vpn: useVpnStore(),
      notifications: useNotificationStore(),
    }
  },

  computed: {
    viewLoading() {
      return this.isLoggedIn === null || (this.isLoggedIn && !this.mainReady);
    },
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
          this.mainReady = false;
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
          this.mainReady = false;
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
        this.mainReady = false;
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
}

.startup {
  display: grid;
  place-items: center;
  min-height: var(--popup-startup-height);
}

.startup img {
  width: min(10rem, 65%);
  height: auto;
}

.containerApp.is-hidden :deep(*) {
  animation-play-state: paused !important;
}
</style>
