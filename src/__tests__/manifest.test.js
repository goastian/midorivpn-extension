import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createManifest } = require('../../config/manifest');
const main = require('../../manifest/main.json');
const firefox = require('../../manifest/firefox.json');
const chrome = require('../../manifest/chrome.json');

describe('browser-specific manifests', () => {
    it('emits only a module service worker for Chrome with a tested minimum', () => {
        const manifest = createManifest('chrome', main, chrome);
        expect(manifest.background).toEqual({ service_worker: 'background.js', type: 'module' });
        expect(manifest.minimum_chrome_version).toBe('158.0.8127.88');
        expect(manifest).not.toHaveProperty('browser_specific_settings');
        expect(manifest.permissions).toContain('webRequestAuthProvider');
    });
    it('emits only a background script for Firefox with its declared minimum', () => {
        const manifest = createManifest('firefox', main, firefox);
        expect(manifest.background).toEqual({ scripts: ['background.js'], type: 'module' });
        expect(manifest.browser_specific_settings.gecko.strict_min_version).toBe('150.0');
        expect(manifest.permissions).toContain('webRequestBlocking');
    });
    it('refuses mixed or unknown targets at build time', () => {
        expect(() => createManifest('chrome', main, { ...chrome, background: firefox.background })).toThrow();
        expect(() => createManifest('firefox', main, { ...firefox, background: chrome.background })).toThrow();
        expect(() => createManifest('chrome', { ...main, background: firefox.background }, chrome)).toThrow();
        expect(() => createManifest('other', main, chrome)).toThrow();
    });
});
