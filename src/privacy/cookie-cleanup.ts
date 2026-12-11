import browser from 'webextension-polyfill';
import type { Cookies, Tabs } from 'webextension-polyfill';

const COOKIE_TABS_KEY = 'midori_privacy_cookie_tabs';
type TrackedTab = { origin: string; storeId: string };
type TrackedTabs = Record<number, TrackedTab>;

function webOrigin(value: string | undefined): string | undefined {
    try {
        const url = new URL(value || '');
        if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
    } catch {
        return undefined;
    }
}

function matchesCookie(host: string, cookie: Cookies.Cookie): boolean {
    const domain = cookie.domain.replace(/^\./, '');
    return host === domain || (!cookie.hostOnly && host.endsWith(`.${domain}`));
}

export function createCookieCleanup(firefox: boolean, onError: (error: unknown) => void) {
    let enabled = false;
    let pending = Promise.resolve();
    let initialized = false;

    function run(task: () => Promise<void>): Promise<void> {
        const result = pending.then(task);
        pending = result.catch(onError);
        return result;
    }

    async function read(): Promise<TrackedTabs> {
        return ((await browser.storage.session.get(COOKIE_TABS_KEY))[COOKIE_TABS_KEY] as TrackedTabs | undefined) || {};
    }

    async function setEnabled(value: boolean): Promise<void> {
        await run(async () => {
            if (initialized && enabled === value) return;
            if (!value) {
                await browser.storage.session.remove(COOKIE_TABS_KEY);
                enabled = false;
            } else {
                const tracked = await read();
                const stores = await browser.cookies.getAllCookieStores();
                for (const tab of await browser.tabs.query({})) {
                    const origin = webOrigin(tab.url);
                    const storeId = tab.cookieStoreId ?? stores.find(store => tab.id !== undefined && store.tabIds.includes(tab.id))?.id;
                    if (tab.id !== undefined && origin && storeId) tracked[tab.id] = { origin, storeId };
                }
                await browser.storage.session.set({ [COOKIE_TABS_KEY]: tracked });
                enabled = true;
            }
            initialized = true;
        });
    }

    async function track(tabId: number, url: string, tab: Tabs.Tab) {
        if (!enabled) return;
        const origin = webOrigin(url);
        const tracked = await read();
        if (!origin) {
            delete tracked[tabId];
        } else {
            const storeId = tab.cookieStoreId ?? tracked[tabId]?.storeId ??
                (await browser.cookies.getAllCookieStores()).find(store => store.tabIds.includes(tabId))?.id;
            if (storeId) tracked[tabId] = { origin, storeId };
        }
        await browser.storage.session.set({ [COOKIE_TABS_KEY]: tracked });
    }

    async function clean(tabId: number) {
        if (!enabled) return;
        const tracked = await read();
        const closed = tracked[tabId];
        if (!closed) return;
        delete tracked[tabId];
        await browser.storage.session.set({ [COOKIE_TABS_KEY]: tracked });

        const stores = await browser.cookies.getAllCookieStores();
        const currentStore = stores.find(({ id }) => id === closed.storeId);
        if (!currentStore) return;
        const peers = new Set(currentStore.tabIds);
        const hosts = (await browser.tabs.query({}))
            .filter(tab => tab.id !== undefined && tab.id !== tabId && (tab.cookieStoreId === closed.storeId || peers.has(tab.id)))
            .flatMap(tab => [tab.url, tab.pendingUrl].map(webOrigin).flatMap(origin => origin ? [new URL(origin).hostname] : []));
        const { hostname } = new URL(closed.origin);
        const domains = [hostname];
        if (!hostname.startsWith('[') && !/^\d+(\.\d+)+$/.test(hostname)) {
            const labels = hostname.split('.');
            for (let index = 1; index < labels.length - 1; index++) domains.push(labels.slice(index).join('.'));
        }
        const details = { storeId: closed.storeId, ...(firefox ? { firstPartyDomain: '' } : {}) };
        const groups = await Promise.all(domains.map(async domain => (await browser.cookies.getAll({ ...details, domain }))
            .filter(cookie => cookie.domain.replace(/^\./, '') === domain)));
        const cookies = groups.flat().filter(cookie => !cookie.partitionKey?.topLevelSite && matchesCookie(hostname, cookie));
        const shared = cookies.filter(cookie => hosts.some(host => matchesCookie(host, cookie)));
        const removable = cookies.filter(cookie => !shared.some(other => other.name === cookie.name && other.path === cookie.path));
        await Promise.allSettled(removable.map(cookie => browser.cookies.remove({
            ...details,
            name: cookie.name,
            url: `${cookie.secure ? 'https' : 'http'}://${hostname}${cookie.path || '/'}`,
        })));
    }

    function register(ready: () => Promise<unknown>) {
        browser.tabs?.onUpdated?.addListener((tabId, change, tab) => {
            if (change.url) void ready().then(() => run(() => track(tabId, change.url!, tab))).catch(onError);
        });
        browser.tabs?.onRemoved?.addListener(tabId => {
            void ready().then(() => run(() => clean(tabId))).catch(onError);
        });
    }

    return { register, setEnabled };
}
