const { merge } = require('webpack-merge');

function createManifest(browser, main, platform) {
    if (!['chrome', 'firefox'].includes(browser)) throw new Error(`Unsupported browser: ${browser}`);
    if (main.background || main.browser_specific_settings) throw new Error('Platform settings must be browser-specific');
    const manifest = merge(main, platform);
    const background = manifest.background;
    if (browser === 'chrome') {
        if (background?.service_worker !== 'background.js' || background.scripts || manifest.browser_specific_settings ||
            !manifest.minimum_chrome_version || manifest.permissions.includes('webRequestBlocking')) {
            throw new Error('Invalid Chrome manifest');
        }
    } else if (background?.scripts?.length !== 1 || background.scripts[0] !== 'background.js' ||
        background.service_worker || !manifest.browser_specific_settings?.gecko?.strict_min_version ||
        manifest.permissions.includes('webRequestAuthProvider')) {
        throw new Error('Invalid Firefox manifest');
    }
    return manifest;
}

module.exports = { createManifest };
