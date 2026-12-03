<template>
    <div class="containerApp">
        <Transition name="screen" mode="out-in">
            <div v-if="initialising" key="loading" class="startup column">
                <Brand />
                <div class="startup-content column items-center justify-center" role="status">
                    <span class="startup-mark" aria-hidden="true"></span>
                    <p>Getting your connection ready…</p>
                </div>
            </div>
            <Home v-else-if="!isLoggedIn" key="home" />
            <Main v-else key="main" />
        </Transition>
        <Notification
            @close="removeNotification"
        />
    </div>
</template>

<script>
import useNotificationStore from "./stores/useNotificationStore.js";
import useVpnStore from './stores/useVpnStore';
import Token from './utils/token.ts';
import Home from './pages/Home.vue';
import Brand from './components/Brand.vue';
import Main from './pages/Main.vue';
import Notification from './components/Notification.vue';
import log from './utils/logger.js';
export default {

  components: {
    Home,
    Brand,
    Main,
    Notification,
  },

  data() {
    return {
      isLoggedIn: false,
      initialising: true,
      vpn: useVpnStore(),
      notifications: useNotificationStore(),
    }
  },

  async created() {
    await this.checkAuth();
  },

  mounted() {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      this._storageListener = (changes, area) => {
        if (area === 'local' && (changes.access_token || changes.access_token_enc || changes.logged_in_at)) {
          this.checkAuth();
        }
        if (area === 'local' && changes.server) this.vpn.active = changes.server.newValue?.active || null;
      };
      chrome.storage.onChanged.addListener(this._storageListener);
    }
  },

  beforeUnmount() {
    if (this._storageListener && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(this._storageListener);
    }
  },

  methods: {
    async checkAuth() {
      try {
        const token = new Token();
        const accessToken = await token.getDecryptedToken();

        if (accessToken) {
          this.isLoggedIn = true;
          await this.vpn.loadServers();
        } else {
          this.isLoggedIn = false;
        }
      } catch (err) {
        log.error('app', 'auth check error:', err);
        this.isLoggedIn = false;
      } finally {
        this.initialising = false;
      }
    },

    removeNotification() {
      this.notifications.remove();
    }
  }
}

</script>

<style scoped>
.containerApp { position: relative; width: 100%; height: 100%; overflow: hidden; isolation: isolate; }
.startup { height: 100%; }
.startup-content { flex: 1; gap: 20px; color: var(--muted); background: var(--mint-soft); font-size: 13px; }
.startup-mark { width: 72px; height: 72px; border-radius: 22px; background: var(--mint); animation: startup-breathe 1.5s ease-in-out infinite; }
@keyframes startup-breathe { 50% { opacity: .4; transform: scale(.95); } }
</style>
