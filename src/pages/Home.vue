<template>
    <div class="home-container column">
        <Brand />
        <main class="home-main column">
            <div class="hero column items-center">
                <span class="eyebrow">MidoriVPN for your browser</span>
                <div class="connection-art" aria-hidden="true">
                    <div class="orbit orbit-outer"></div>
                    <div class="orbit orbit-inner"></div>
                    <span class="orbit-node node-one"></span>
                    <span class="orbit-node node-two"></span>
                    <div class="brand-mark"><img src="/icons/icon128.png" width="62" height="62" alt="" /></div>
                </div>
                <h1>Your connection,<br /><strong>your way.</strong></h1>
                <p class="description">A little more privacy for your everyday browsing. One click to connect.</p>
                <div class="features-row row items-center">
                    <span class="row items-center ga-xs">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z" /></svg>
                        Browser VPN
                    </span>
                    <span class="feature-divider" aria-hidden="true"></span>
                    <span class="row items-center ga-xs">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16" /></svg>
                        Open source
                    </span>
                </div>
            </div>
            <div class="home-actions column">
                <p v-if="loginError" class="login-error" role="alert">{{ loginError }}</p>
                <button class="primary-btn row items-center justify-center ga-sm" :disabled="loading" :aria-busy="loading" @click="login">
                    <span>{{ loading ? 'Opening sign in…' : 'Continue with Astian' }}</span>
                    <svg v-if="loading" class="spinner" width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".3" stroke-width="2" /><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
                    <svg v-else class="button-arrow" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6" /></svg>
                </button>
                <p class="signin-note">Sign in with your Astian account to get started.</p>
            </div>
        </main>
        <footer class="home-footer row items-center justify-center ga-sm">
            <span>Made by Astian</span><span aria-hidden="true">·</span>
            <a href="https://vpn.astian.org/privacy" target="_blank" rel="noopener noreferrer">Privacy</a>
        </footer>
    </div>
</template>

<script>
import Auth from '../utils/authentification.ts';
import log from '../utils/logger.js';
import Brand from '../components/Brand.vue';

export default {
    components: { Brand },
    data() {
        return { loading: false, loginError: '' };
    },
    methods: {
        async login() {
            if (this.loading) return;
            this.loginError = '';
            this.loading = true;
            try {
                await new Auth().signIn();
            } catch (error) {
                log.error('home', 'signIn failed:', error);
                this.loginError = 'Could not open sign in. Please try again.';
            } finally {
                this.loading = false;
            }
        },
    },
};
</script>

<style scoped>
.home-container { height: 100%; background: var(--paper); }
.home-main {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 22px 24px 16px;
    background: linear-gradient(180deg, var(--mint), #f7fcf9 76%, var(--paper));
    justify-content: space-between;
    gap: 16px;
}
.hero { animation: rise-in 500ms var(--ease-out) both; }
.connection-art { position: relative; width: 164px; height: 142px; margin: 6px 0; display: grid; place-items: center; }
.orbit { position: absolute; border: 1px solid rgb(0 133 88 / 12%); border-radius: 50%; }
.orbit-outer { width: 140px; height: 140px; }
.orbit-inner { width: 110px; height: 110px; border-style: dashed; animation: orbit-turn 60s linear infinite; }
.brand-mark {
    width: 84px; height: 84px; display: grid; place-items: center;
    border-radius: 26px; background: var(--paper);
    box-shadow: 0 8px 24px rgb(6 43 32 / 8%), inset 0 0 0 1px rgb(255 255 255 / 70%);
    animation: mark-arrive 750ms var(--ease-out) both;
}
.orbit-node { position: absolute; width: 8px; height: 8px; border-radius: 50%; background: #81c9aa; box-shadow: 0 0 0 5px rgb(129 201 170 / 12%); }
.node-one { top: 15px; right: 31px; }
.node-two { bottom: 18px; left: 27px; width: 6px; height: 6px; background: var(--accent); }
h1 { font-size: 34px; font-weight: 300; line-height: 1.1; letter-spacing: -.035em; text-align: center; }
h1 strong { font-weight: 600; }
.description { max-width: 270px; margin-top: 12px; color: var(--muted); font-size: 13px; line-height: 1.55; text-align: center; }
.features-row { gap: 12px; margin-top: 17px; font-size: 11px; color: var(--link); }
.feature-divider { width: 1px; height: 12px; background: #c8ddd1; }
.home-actions { gap: 9px; animation: rise-in 500ms 80ms var(--ease-out) both; }
.primary-btn { width: 100%; }
.primary-btn:hover .button-arrow { transform: translateX(3px); }
.button-arrow { transition: transform var(--duration-medium) var(--ease-out); }
.signin-note { font-size: 11px; text-align: center; color: var(--muted); }
.login-error { color: var(--danger); font-size: 12px; text-align: center; }
.home-footer { min-height: 38px; padding: 8px 20px; font-size: 11px; color: var(--muted); }
a { color: var(--link); text-underline-offset: 3px; }
a:hover { color: var(--accent); }
@keyframes orbit-turn { to { transform: rotate(360deg); } }
@keyframes mark-arrive { from { opacity: 0; transform: translateY(7px) rotate(-6deg); } to { opacity: 1; transform: translateY(0) rotate(0); } }
@media screen and (pointer: coarse) {
    .home-main { justify-content: center; gap: 32px; padding-block: 24px; }
    .home-actions { width: 100%; max-width: 360px; align-self: center; }
}
</style>
