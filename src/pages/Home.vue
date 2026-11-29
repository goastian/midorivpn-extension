<template>
    <div class="home-container column">
        <Brand />
        <main class="home-main column">
            <div class="hero column items-center">
                <img class="brand-mark" src="/icons/icon128.png" width="72" height="72" alt="MidoriVPN" />
                <h1>Your connection,<br /><strong>your way.</strong></h1>
                <p class="description">A little more privacy for your everyday browsing. One click to connect.</p>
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
.hero {
    flex: 1;
    justify-content: center;
    padding-bottom: 24px;
    animation: rise-in 500ms var(--ease-out) both;
}
.brand-mark {
    display: block;
    width: 72px;
    height: 72px;
    margin-bottom: 22px;
    object-fit: contain;
}
h1 { font-size: 34px; font-weight: 300; line-height: 1.1; letter-spacing: -.035em; text-align: center; }
h1 strong { font-weight: 600; }
.description { max-width: 270px; margin-top: 12px; color: var(--muted); font-size: 13px; line-height: 1.55; text-align: center; }
.home-actions { gap: 9px; animation: rise-in 500ms 80ms var(--ease-out) both; }
.primary-btn { width: 100%; }
.primary-btn:hover .button-arrow { transform: translateX(3px); }
.button-arrow { transition: transform var(--duration-medium) var(--ease-out); }
.signin-note { font-size: 11px; text-align: center; color: var(--muted); }
.login-error { color: var(--danger); font-size: 12px; text-align: center; }
.home-footer { min-height: 38px; padding: 8px 20px; font-size: 11px; color: var(--muted); }
a { color: var(--link); text-underline-offset: 3px; }
a:hover { color: var(--accent); }
@media screen and (pointer: coarse) {
    .home-main { justify-content: center; gap: 32px; padding-block: 24px; }
    .home-actions { width: 100%; max-width: 360px; align-self: center; }
}
</style>
