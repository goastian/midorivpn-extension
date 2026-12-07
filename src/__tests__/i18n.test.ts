import { describe, expect, it } from 'vitest';

import { AUTH_ERROR_MESSAGES, POPUP_MESSAGES, authErrorMessage, resolvePopupLocale } from '../i18n/popup';
import { WELCOME_MESSAGES, resolveWelcomeLocale } from '../i18n/welcome';

describe('extension i18n modules', () => {
    it('keeps English and Spanish welcome keys in parity', () => {
        expect(Object.keys(WELCOME_MESSAGES.en).sort()).toEqual(
            Object.keys(WELCOME_MESSAGES.es).sort(),
        );
    });

    it('selects supported browser languages with a safe Spanish fallback', () => {
        expect(resolveWelcomeLocale('en-US')).toBe('en');
        expect(resolveWelcomeLocale('es-DO')).toBe('es');
        expect(resolveWelcomeLocale('de-DE')).toBe('es');
        expect(resolveWelcomeLocale(undefined)).toBe('es');
    });

    it('keeps all popup and panel labels in parity across English, Spanish and Portuguese', () => {
        const keys = Object.keys(POPUP_MESSAGES.en).sort();
        expect(Object.keys(POPUP_MESSAGES.es).sort()).toEqual(keys);
        expect(Object.keys(POPUP_MESSAGES.pt).sort()).toEqual(keys);
        expect(resolvePopupLocale('pt-BR')).toBe('pt');
        expect(resolvePopupLocale('es-CO')).toBe('es');
        expect(resolvePopupLocale('de-DE')).toBe('en');
    });

    it('renders only reviewed authentication error codes', () => {
        expect(authErrorMessage({ code: 'origin_revoked' })).toBe(
            AUTH_ERROR_MESSAGES.origin_revoked,
        );
        expect(authErrorMessage({ code: 'unreviewed' })).toBe('');
        expect(authErrorMessage(null)).toBe('');
    });
});
