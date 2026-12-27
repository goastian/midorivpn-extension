import browser from 'webextension-polyfill';
import type { DeclarativeNetRequest, Scripting } from 'webextension-polyfill';
import type { ProxyFailoverState } from '../runtime/proxy-failover';
import { compileDomainPolicy, type DomainRule } from '../utils/domain-policy';
import { isLocalProxyBypass } from '../utils/proxy-routing';
import profiles from './profiles.json';
import {
    optionalPrivacyPermission, PRIVACY_SETTINGS_KEY, privacyFeatures, readPrivacySettings,
    type PrivacyFeature, type PrivacySettings, type PrivacyState,
} from './settings';
import { rotateUserAgent } from './user-agent';

const MATCHES = ['http://*/*', 'https://*/*'];
const UA_SESSION_KEY = 'midori_privacy_agent_offset';
const RULE_START = 24000;
const RULE_END = RULE_START + 200;

type Rule = DeclarativeNetRequest.Rule;
type RequestHeader = DeclarativeNetRequest.RuleActionRequestHeadersItemType;
type Script = Scripting.RegisteredContentScript;
type RegionServer = Pick<NonNullable<ProxyFailoverState['activeServer']>, 'location' | 'country_code'>;
type Region = { locale?: string; zone?: string; geo?: string };
const HEADER_RESOURCES: NonNullable<Rule['condition']['resourceTypes']> = [
    'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
    'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other',
];

export function resolvePrivacyRegion(server: RegionServer): Region {
    const country = server.country_code.trim().toUpperCase();
    const city = server.location.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
        .split(/[,·]/)[0].trim();
    const candidates = Object.entries(profiles).filter(([, profile]) => profile.country === country);
    const match = candidates.find(([, profile]) => profile.cities.includes(city))?.[0];
    return { locale: candidates[0]?.[1].locale, zone: match || (country === 'DO' ? 'do' : undefined), geo: match };
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function languageHeader(locale: string): string {
    return `${locale},${locale.split('-')[0]};q=0.9`;
}

export function privacyHeaderRules(
    locale: string | undefined, agent: string, bypass: string[], exclusions: DomainRule[],
): Rule[] {
    const rules: Rule[] = [];
    const condition: Rule['condition'] = {
        urlFilter: '|http',
        excludedRequestDomains: bypass,
        excludedInitiatorDomains: bypass,
        excludedTabIds: [-1],
        resourceTypes: HEADER_RESOURCES,
    };
    if (locale) {
        rules.push({
            id: RULE_START,
            priority: 1,
            condition: {
                ...condition,
                excludedRequestDomains: [...bypass, ...exclusions.filter(rule => rule.includeSubdomains).map(rule => rule.domain)],
            },
            action: { type: 'modifyHeaders', requestHeaders: [{ header: 'accept-language', operation: 'set', value: languageHeader(locale) }] },
        });
        rules.push({
            id: RULE_END - 1,
            priority: 2,
            condition: {
                regexFilter: '^https?://(?:127(?:\\.[0-9]{1,3}){3}|169\\.254(?:\\.[0-9]{1,3}){2}|0\\.0\\.0\\.0|\\[(?:::1?|::ffff:0:0|fe[89ab][0-9a-f]:[0-9a-f:]*)\\])(?::[0-9]+)?/',
                resourceTypes: HEADER_RESOURCES,
            },
            action: { type: 'allow' },
        });
        for (const [index, { domain, includeSubdomains }] of exclusions.entries()) {
            if (includeSubdomains) continue;
            rules.push({
                id: RULE_START + 2 + index,
                priority: 2,
                condition: { regexFilter: `^https?://${escapeRegex(domain)}\\.?(?::[0-9]+)?/`, resourceTypes: HEADER_RESOURCES },
                action: { type: 'allow' },
            });
        }
    }
    if (agent) {
        const hints = ['ua', 'ua-mobile', 'ua-platform', 'ua-platform-version', 'ua-arch', 'ua-bitness',
            'ua-full-version', 'ua-full-version-list', 'ua-model', 'ua-wow64', 'ua-form-factors'];
        const requestHeaders: RequestHeader[] = [{ header: 'user-agent', operation: 'set', value: agent }];
        if (/Chrome\//.test(agent)) {
            requestHeaders.push(...hints.map((name): RequestHeader => ({ header: `sec-ch-${name}`, operation: 'remove' })));
        }
        rules.push({ id: RULE_START + 1, priority: 3, condition, action: { type: 'modifyHeaders', requestHeaders } });
    }
    return rules;
}

function contentScript(feature: PrivacyFeature, file: string, excludeMatches: string[]): Script {
    return {
        id: `privacy-${feature}`,
        js: [`privacy/${file}.js`],
        matches: MATCHES,
        excludeMatches,
        allFrames: true,
        matchOriginAsFallback: true,
        runAt: 'document_start',
        world: 'MAIN',
        persistAcrossSessions: false,
    };
}

async function syncContentScripts(scripts: Script[]): Promise<void> {
    if (!browser.scripting) {
        if (scripts.length) throw new Error('Scripting API unavailable');
        return;
    }
    const ids = privacyFeatures.map(feature => `privacy-${feature}`);
    const current = await browser.scripting.getRegisteredContentScripts({ ids });
    const get = (list: Script[], id: string) => list.find(script => script.id === id);
    const remove = current.filter(({ id }) => !get(scripts, id)).map(({ id }) => id);
    const add = scripts.filter(({ id }) => !get(current, id));
    const update = scripts.filter(({ id, js, excludeMatches }) => {
        const previous = get(current, id);
        return previous && (previous.js?.[0] !== js?.[0] ||
            JSON.stringify(previous.excludeMatches || []) !== JSON.stringify(excludeMatches));
    });
    if (remove.length) await browser.scripting.unregisterContentScripts({ ids: remove });
    if (update.length) await browser.scripting.updateContentScripts(update);
    if (add.length) await browser.scripting.registerContentScripts(add);
}

async function syncHeaderRules(rules: Rule[]): Promise<void> {
    if (!browser.declarativeNetRequest) {
        if (rules.length) throw new Error('Header rules API unavailable');
        return;
    }
    const current = (await browser.declarativeNetRequest.getSessionRules())
        .filter(({ id }) => id >= RULE_START && id < RULE_END);
    if (!current.length && !rules.length) return;
    await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: current.map(({ id }) => id), addRules: rules });
}

async function setBrowserSetting(
    setting: typeof browser.privacy.network.peerConnectionEnabled | undefined,
    enabled: boolean,
    desired: boolean | string,
): Promise<PrivacyState> {
    if (!setting) return enabled ? 'error' : 'off';
    const current = await setting.get({});
    if (!enabled) {
        if (current.levelOfControl === 'controlled_by_this_extension') await setting.clear({});
        return 'off';
    }
    if (current.value === desired) return 'active';
    if (!['controlled_by_this_extension', 'controllable_by_this_extension'].includes(current.levelOfControl)) return 'conflict';
    await setting.set({ value: desired });
    return (await setting.get({})).value === desired ? 'active' : 'conflict';
}

async function setChromeNotifications(enabled: boolean): Promise<PrivacyState> {
    const setting = chrome.contentSettings?.notifications;
    if (!setting) return enabled ? 'error' : 'off';
    const scope = 'regular';
    if (!enabled) {
        await setting.clear({ scope });
        return 'off';
    }
    await setting.set({ primaryPattern: '<all_urls>', setting: 'block', scope });
    const { setting: effective } = await setting.get({ primaryUrl: 'https://example.invalid' });
    return effective === 'block' ? 'active' : 'conflict';
}

interface PrivacyDependencies {
    firefox: boolean;
    readRoute(): Promise<Pick<ProxyFailoverState, 'phase' | 'enabled' | 'activeServer'>>;
    readExclusions(): Promise<DomainRule[]>;
    readBypass(): string[];
    setCookieCleanup(enabled: boolean): Promise<void>;
}

export function createPrivacyRuntime(dependencies: PrivacyDependencies) {
    let queue = Promise.resolve<unknown>(undefined);
    let lastHeaderRules: string | undefined;
    let firefoxHeaders: { agent: string; language?: string; excludes(host: string): boolean } | undefined;

    function registerFirefoxHeaders(ready: Promise<unknown>) {
        if (!dependencies.firefox) return;
        browser.webRequest.onBeforeSendHeaders.addListener(async (details) => {
            if (details.tabId < 0 && details.type !== 'main_frame') return {};
            if (details.originUrl?.startsWith('moz-extension:')) return {};
            const host = new URL(details.url).hostname.replace(/\.$/, '');
            if (isLocalProxyBypass(host) || dependencies.readBypass().includes(host)) return {};
            await ready;
            if (!firefoxHeaders || !details.requestHeaders) return {};
            const headers = [...details.requestHeaders];
            const replacements: [string, string | undefined][] = [
                ['user-agent', firefoxHeaders.agent],
                ['accept-language', firefoxHeaders.excludes(host) ? undefined : firefoxHeaders.language],
            ];
            for (const [name, value] of replacements) {
                if (!value) continue;
                const index = headers.findIndex(header => header.name.toLowerCase() === name);
                if (index === -1) headers.push({ name, value });
                else headers[index] = { name: headers[index].name, value };
            }
            return { requestHeaders: headers };
        }, { urls: MATCHES }, ['blocking', 'requestHeaders']);
    }

    async function reconcile(settings: PrivacySettings) {
        const { firefox } = dependencies;
        const [route, exclusions] = await Promise.all([dependencies.readRoute(), dependencies.readExclusions()]);
        const connected = route.enabled && route.phase === 'connected' && route.activeServer;
        const region = connected ? resolvePrivacyRegion(connected) : {};
        const bypass = [...new Set(dependencies.readBypass().map(host => host.replace(/\.$/, ''))
            .filter(host => /^[a-z0-9.-]+$/.test(host)).concat('localhost', '127.0.0.1'))].sort();
        const globalExclusions = bypass.map(domain => `*://${domain}/*`);
        const regionalExclusions = [...globalExclusions,
            ...exclusions.map(({ domain, includeSubdomains }) => `*://${includeSubdomains ? '*.' : ''}${domain}/*`)];
        const states = Object.fromEntries(privacyFeatures.map(feature => [feature, 'off'])) as Record<PrivacyFeature, PrivacyState>;
        const scripts: Script[] = [];
        let language: string | undefined;
        let agent = '';
        const needsScripts = privacyFeatures.some(feature => settings[feature] &&
            optionalPrivacyPermission(feature, firefox) === 'scripting');
        const canScript = firefox || (needsScripts &&
            await browser.permissions.contains({ permissions: ['scripting'] }).catch(() => false));

        function install(feature: PrivacyFeature, file: string, excluded = globalExclusions) {
            scripts.push(contentScript(feature, file, excluded));
            states[feature] = 'active';
        }

        const regionalFeatures = [
            ['language', 'locale', region.locale],
            ['timeZone', 'zone', region.zone],
            ['location', 'geo', region.geo],
        ] as const;
        for (const [feature, file, profile] of regionalFeatures) {
            if (!settings[feature]) continue;
            if (!canScript) states[feature] = 'permission';
            else if (profile) install(feature, `${file}-${profile}`, regionalExclusions);
            else states[feature] = connected ? 'unknownRegion' : 'disconnected';
        }
        if (settings.language && canScript) language = region.locale;
        if (settings.workers) {
            if (canScript) install('workers', 'workers');
            else states.workers = 'permission';
        }
        if (settings.userAgent && !firefox && !canScript) {
            states.userAgent = 'permission';
        } else if (settings.userAgent) {
            try {
                const session = browser.storage.session;
                const stored = (await session.get(UA_SESSION_KEY))[UA_SESSION_KEY];
                const offset = typeof stored === 'number' && [1, 2, 3].includes(stored) ? stored : 1 + Math.floor(Math.random() * 3);
                if (offset !== stored) await session.set({ [UA_SESSION_KEY]: offset });
                agent = rotateUserAgent(navigator.userAgent, offset);
                if (!agent) {
                    states.userAgent = 'error';
                } else if (firefox) {
                    // Firefox uses the navigation header for the page's navigator.userAgent.
                    states.userAgent = 'active';
                } else {
                    install('userAgent', `agent-${offset}`);
                }
            } catch {
                states.userAgent = 'error';
            }
        }

        await Promise.all(
            (['webRTC', 'notifications', 'cookies'] as const).map(async (feature) => {
                try {
                    const permission = optionalPrivacyPermission(feature, firefox)!;
                    const granted = await browser.permissions.contains({ permissions: [permission] });
                    const enabled = settings[feature] && granted;
                    if (feature === 'cookies') {
                        await dependencies.setCookieCleanup(enabled);
                        states.cookies = enabled ? 'active' : 'off';
                    } else if (granted) {
                        if (feature === 'webRTC') {
                            const network = browser.privacy?.network;
                            states.webRTC = await setBrowserSetting(
                                firefox ? network?.peerConnectionEnabled : network?.webRTCIPHandlingPolicy,
                                enabled, firefox ? false : 'disable_non_proxied_udp',
                            );
                        } else if (firefox) {
                            states.notifications = await setBrowserSetting(browser.browserSettings?.webNotificationsDisabled, enabled, true);
                            if (enabled && states.notifications === 'active') install('notifications', 'notifications');
                        } else if (process.env.BROWSER !== 'firefox') {
                            states.notifications = await setChromeNotifications(enabled);
                        }
                    }
                    if (settings[feature] && !granted) states[feature] = 'permission';
                } catch {
                    states[feature] = 'error';
                }
            }),
        );
        try {
            await syncContentScripts(scripts);
            if (firefox) {
                firefoxHeaders = language || agent ? {
                    agent, language: language ? languageHeader(language) : undefined,
                    excludes: compileDomainPolicy({ version: 1, exclusions }),
                } : undefined;
            } else {
                const rules = privacyHeaderRules(language, agent, bypass, exclusions);
                const serialized = JSON.stringify(rules);
                if (serialized !== lastHeaderRules) {
                    await syncHeaderRules(rules);
                    lastHeaderRules = serialized;
                }
            }
        } catch {
            for (const script of scripts) {
                states[script.id.slice('privacy-'.length) as PrivacyFeature] = 'error';
            }
            if (firefox && agent) states.userAgent = 'error';
            firefoxHeaders = undefined;
            lastHeaderRules = undefined;
            await Promise.allSettled([syncContentScripts([]), ...(!firefox ? [syncHeaderRules([])] : [])]);
        }
        return { settings, states };
    }

    function synchronize(change?: { feature: PrivacyFeature; enabled: boolean }) {
        const operation = queue.then(async () => {
            const stored = await browser.storage.local.get(PRIVACY_SETTINGS_KEY);
            const settings = readPrivacySettings(stored[PRIVACY_SETTINGS_KEY]);
            if (change && settings[change.feature] !== change.enabled) {
                settings[change.feature] = change.enabled;
                await browser.storage.local.set({ [PRIVACY_SETTINGS_KEY]: settings });
            }
            return reconcile(settings);
        });
        queue = operation.catch(() => undefined);
        return operation;
    }

    return { synchronize, registerFirefoxHeaders };
}
