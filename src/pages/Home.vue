<template>
    <main class="home-container column">
        <div class="home-heading column">
            <img src="/icons/logo.png" class="brand-logo" alt="Midori VPN" />
            <div class="intro column">
                <h1 class="title">{{ t.welcome }}</h1>
                <p class="description">{{ t.welcomeHelp }}</p>
            </div>
        </div>

        <div class="column ga-sm">
            <button type="button" class="primary-btn row items-center justify-center ga-sm" :disabled="loading" @click="login">
                <svg v-if="loading" aria-hidden="true" class="spinner" width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" opacity=".35" stroke-width="3" />
                    <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
                </svg>
                <svg v-else aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
                </svg>
                {{ loading ? t.signingIn : t.signIn }}
            </button>

            <p class="auth-error" role="alert">{{ authError }}</p>
        </div>
    </main>
</template>

<script>
import log from '../utils/logger';
import { authErrorMessage, popupMessages } from '../i18n/popup';

export default {
    data() {
        return { loading: false, authError: '', t: popupMessages };
    },

    created() {
        if (typeof chrome === 'undefined' || !chrome.storage?.local?.get) return;
        chrome.storage.local.get(['auth_error'], (stored) => {
            this.authError = authErrorMessage(stored?.auth_error);
        });
    },

    methods: {
        async login() {
            if (this.loading) return;
            this.loading = true;
            this.authError = '';
            try {
                const { default: Auth } = await import('../utils/authentification.ts');
                await new Auth().signIn();
            } catch (error) {
                log.error('home', 'signIn failed:', error);
                this.authError = this.t.signInFailed;
            } finally {
                this.loading = false;
            }
        },
    },
};
</script>

<style scoped>
.home-container {
    min-height: var(--popup-startup-height);
    justify-content: space-between;
    gap: 1.25rem;
    padding: 1.375rem 1.25rem 1.25rem;
    background: linear-gradient(165deg, var(--accent-tint), var(--bg-main) 68%);
}

.home-heading { gap: 1.125rem; }
.intro { gap: .375rem; }

.brand-logo {
    width: 15rem;
    max-width: 100%;
    height: auto;
    align-self: start;
}

.title {
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.2;
}

.description {
    max-width: 38ch;
    font-size: .875rem;
    color: var(--text-muted);
    line-height: 1.5;
}

.auth-error:empty { display: none; }

.auth-error:not(:empty) {
    padding: .375rem .5rem;
    border: 1px solid #FECACA;
    border-radius: .55rem;
    background: #FEF2F2;
    color: #B91C1C;
    font-size: .75rem;
    line-height: 1.35;
}

.primary-btn {
    min-height: 48px;
    padding: .375rem .625rem;
    background: var(--primary);
    color: var(--primary-ink);
    border: none;
    border-radius: .5rem;
    font-size: .875rem;
    font-weight: 650;
}

.primary-btn svg { flex: none; }
.primary-btn:hover:not(:disabled) { background: var(--primary-hover); }
.primary-btn:active:not(:disabled) { transform: translateY(1px); }
.primary-btn:disabled { cursor: progress; }

.spinner {
    @media (prefers-reduced-motion: no-preference) {
        animation: spin .75s linear infinite;
    }
}

@keyframes spin {
    to { transform: rotate(360deg); }
}

@media (pointer: coarse), (max-width: 285px) {
    .home-container {
        min-height: 13.5rem;
        gap: 1rem;
        padding: 1rem;
    }

    .home-heading { gap: .875rem; }
}
</style>
