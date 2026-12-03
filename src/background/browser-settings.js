const KEY = 'browser_settings';
const defaults = { schemaVersion: 1, webRtcProtection: false, reducePrediction: false };

export function createBrowserSettingsController(browser) {
    let pending = Promise.resolve();
    const settings = () => ({
        webRtcProtection: [browser.privacy?.network?.webRTCIPHandlingPolicy, 'disable_non_proxied_udp'],
        reducePrediction: [browser.privacy?.network?.networkPredictionEnabled, false],
    });
    const read = async () => {
        const raw = (await browser.storage.local.get(KEY))[KEY];
        return { ...defaults, webRtcProtection: raw?.webRtcProtection === true, reducePrediction: raw?.reducePrediction === true };
    };
    const status = async (preferences) => {
        const effective = {};
        for (const [name, [setting, value]] of Object.entries(settings())) {
            const actual = setting ? await setting.get({}) : null;
            effective[name] = { supported: !!actual, levelOfControl: actual?.levelOfControl ?? 'unavailable',
                applied: preferences[name] && actual?.levelOfControl === 'controlled_by_this_extension' && actual.value === value };
        }
        return { preferences, effective };
    };
    const reconcile = async (preferences) => {
        for (const [name, [setting, value]] of Object.entries(settings())) {
            if (!setting) continue;
            const actual = await setting.get({});
            if (preferences[name]) {
                if (['controllable_by_this_extension', 'controlled_by_this_extension'].includes(actual.levelOfControl)) {
                    await setting.set({ value, scope: 'regular' });
                }
            } else if (actual.levelOfControl === 'controlled_by_this_extension') {
                await setting.clear({ scope: 'regular' });
            }
        }
        return status(preferences);
    };
    const enqueue = (operation) => {
        const result = pending.then(operation);
        pending = result.catch(() => {});
        return result;
    };
    return {
        initialize: () => enqueue(async () => reconcile(await read())),
        get: () => enqueue(async () => status(await read())),
        update: (patch) => enqueue(async () => {
            if (!patch || Object.keys(patch).some(key => !['webRtcProtection', 'reducePrediction'].includes(key) || typeof patch[key] !== 'boolean')) {
                throw new Error('Invalid browser privacy preference');
            }
            const preferences = { ...await read(), ...patch };
            await browser.storage.local.set({ [KEY]: preferences });
            return reconcile(preferences);
        }),
    };
}
