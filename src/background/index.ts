import browser from 'webextension-polyfill';
import badge, { disableBadge, enableBadge, showFailureBadge } from '../utils/badge';
import {
  createFirefoxProxyRouter,
  debugProxyState,
  BLOCK_PROXY,
  BLOCK_DECISION,
  currentBypassDomains,
  setProbeBypassURLs,
} from '../utils/proxy';
import {
  AUTH_SESSION_KEY,
  APIError,
  api,
  clearTokens,
  ensureValidAccessToken,
  getNextRefreshAttemptTimestamp,
  getProxyScopedCredential,
  getProxyScopedToken,
  getRefreshAlarmTimestamp,
  getTokens,
  invalidateProxyScopedToken,
} from '../lib/api';
import { exchangeCode } from '../lib/oauth';
import serverManager from '../service/servers';
import user from '../service/user';
import { REDIRECT_URI } from '../utils/authentification';
import { allowedEdgeProbeURL } from '../utils/edge-probe';
import log from '../utils/logger';
import { hasRequiredVpnPermissions } from '../utils/permissions';
import { createProxyAuthenticationHandler } from '../utils/proxy-auth-listener';
import { resolveProxyServer, type ProxyServer } from '../utils/proxy-routing';
import {
  DOMAIN_POLICY_KEY, DOMAIN_RULE_LIMIT, domainBypassList, normalizeDomain, readDomainPolicy, type DomainPolicy,
} from '../utils/domain-policy';
import {
  LOCATION_PREFERENCES_KEY, RECENT_LOCATION_LIMIT, countryCode, readLocationPreferences,
  validLocationKey, type LocationPreferences,
} from '../utils/location-preferences';
import { getMidoriPrivacyStatus, isTrustedMidoriPrivacyRequest } from '../utils/privacy-status';
import { createBrowserRuntimeAdapter } from '../runtime/browser-adapter';
import { createOAuthRuntime } from '../runtime/auth-runtime';
import { createProxyRuntime, type AuthSessionState } from '../runtime/proxy-runtime';
import { createCookieCleanup } from '../privacy/cookie-cleanup';
import { createPrivacyRuntime } from '../privacy/runtime';
import { isPrivacyFeature } from '../privacy/settings';
import {
  createProxyFailoverRuntime,
  defaultProxyFailoverState,
  probeCandidateHTTPS,
  type ProxyCandidate,
  type ProxyFailoverState,
  type ProxySelectionMode,
} from '../runtime/proxy-failover';

if (process.env.NODE_ENV !== 'production') {
  (globalThis as typeof globalThis & { debugProxy?: typeof debugProxyState }).debugProxy = debugProxyState;
}

const TOKEN_REFRESH_ALARM = 'auth-token-refresh';
const PROXY_FAILOVER_ALARM = 'proxy-failover-retry';
const PROXY_FAILOVER_STORAGE_KEY = 'midori_proxy_failover_v1';
const STARTED_SESSION_KEY = 'midori_browser_session_started';
const browserAdapter = createBrowserRuntimeAdapter(
  process.env.BROWSER,
  chrome,
  browser as unknown as Parameters<typeof createBrowserRuntimeAdapter>[2],
);

async function clearRefreshAlarm(): Promise<void> {
  if (chrome.alarms?.clear) await chrome.alarms.clear(TOKEN_REFRESH_ALARM);
}

async function scheduleTokenRefresh(): Promise<void> {
  if (!chrome.alarms?.create) return;
  const alarmAt = await getRefreshAlarmTimestamp();
  if (!alarmAt) {
    await clearRefreshAlarm();
    return;
  }

  if (alarmAt <= Date.now()) {
    const token = await ensureValidAccessToken();
    const retryAt = getNextRefreshAttemptTimestamp();
    if (retryAt && retryAt > Date.now()) {
      chrome.alarms.create(TOKEN_REFRESH_ALARM, { when: retryAt });
      return;
    }
    if (!token) {
      await clearRefreshAlarm();
      return;
    }
    await scheduleTokenRefresh();
    return;
  }
  chrome.alarms.create(TOKEN_REFRESH_ALARM, { when: alarmAt });
}

async function synchronizeAuthSession(forceRefresh = false): Promise<AuthSessionState> {
  const storedSession = await getTokens();
  const hadSession = Boolean(storedSession.access_token || storedSession.refresh_token);
  const token = await ensureValidAccessToken(forceRefresh);
  await scheduleTokenRefresh();
  if (token) return 'ready';
  if (getNextRefreshAttemptTimestamp()) return 'retrying';
  if (!hadSession) return 'anonymous';
  await clearTokens();
  return 'revoked';
}

function readLocalStore(): Promise<{ state?: boolean }> {
  return new Promise((resolve) => {
    chrome.storage.local.get(['store'], ({ store }) => resolve(store || {}));
  });
}

async function persistVpnDisabled(): Promise<void> {
  const store = await readLocalStore();
  if (store.state) await browser.storage.local.set({ store: { ...store, state: false } });
}

type StoredProxySelection = {
  selectionMode?: ProxySelectionMode;
  manualServerId?: string;
  preferredCountry?: string;
};

function readStorage(keys: string[]): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => chrome.storage.local.get(keys, (value) => {
    const failure = chrome.runtime.lastError;
    if (failure) reject(new Error(failure.message));
    else resolve(value || {});
  }));
}

function finiteInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return Number.isInteger(value) ? Math.min(Math.max(value as number, minimum), maximum) : fallback;
}

function storedProxyCandidate(value: unknown): ProxyCandidate | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<ProxyCandidate>;
  if (typeof candidate.id !== 'string' || !candidate.id || candidate.protocol !== 'proxy' ||
      typeof candidate.endpoint !== 'string' || !candidate.endpoint ||
      !Number.isInteger(candidate.port) || (candidate.port as number) < 1 || (candidate.port as number) > 65535 ||
      !Array.isArray(candidate.transports) || !allowedEdgeProbeURL(candidate.probe_url)) return null;
  return candidate as ProxyCandidate;
}

async function readProxyFailoverState(): Promise<ProxyFailoverState> {
  const stored = await readStorage(['store', 'server', PROXY_FAILOVER_STORAGE_KEY]);
  const defaults = defaultProxyFailoverState();
  const metadata = stored[PROXY_FAILOVER_STORAGE_KEY] || {};
  const selection = (stored.server || {}) as StoredProxySelection;
  const selectionMode = selection.selectionMode === 'manual' ? 'manual' : 'automatic';
  const phase = ['off', 'connecting', 'connected', 'retrying'].includes(metadata.phase)
    ? metadata.phase
    : defaults.phase;
  const activeServer = Object.hasOwn(metadata, 'activeServer')
    ? storedProxyCandidate(metadata.activeServer)
    : null;
  return {
    ...defaults,
    enabled: stored.store?.state === true,
    selectionMode,
    manualServerId: selectionMode === 'manual' && typeof selection.manualServerId === 'string'
      ? selection.manualServerId
      : '',
    preferredCountry: countryCode(selection.preferredCountry),
    alternativeCountry: phase === 'retrying' ? countryCode(metadata.alternativeCountry) : '',
    activeServer,
    phase,
    retryAttempt: finiteInteger(metadata.retryAttempt, 0, 0, 5),
    nextRetryAt: finiteInteger(metadata.nextRetryAt, 0, 0, Number.MAX_SAFE_INTEGER),
    consecutiveFailures: finiteInteger(metadata.consecutiveFailures, 0, 0, 2),
    lastFailureAt: finiteInteger(metadata.lastFailureAt, 0, 0, Number.MAX_SAFE_INTEGER),
    lastError: typeof metadata.lastError === 'string' ? metadata.lastError.slice(0, 128) : '',
  };
}

const firefoxRoute = browserAdapter.target === 'firefox' ? createFirefoxProxyRouter({
  readState: readProxyFailoverState,
  readPolicy: loadDomainPolicy,
  hasPermissions: hasRequiredVpnPermissions,
  getCredential: getProxyScopedCredential,
  now: Date.now,
}) : null;

function invalidateScopedCredential(): void {
  invalidateProxyScopedToken();
  firefoxRoute?.invalidate();
}

function routeKey(state: Partial<ProxyFailoverState> | undefined): string {
  const server = state?.activeServer;
  return JSON.stringify([state?.enabled, state?.phase, server?.id, server?.endpoint, server?.port, server?.transports]);
}

async function writeProxyFailoverState(state: ProxyFailoverState): Promise<void> {
  const stored = await readStorage(['store', 'server', PROXY_FAILOVER_STORAGE_KEY]);
  const updated = {
    store: { ...(stored.store || {}), state: state.enabled },
    server: {
      ...(stored.server || {}),
      active: state.activeServer,
      selectionMode: state.selectionMode,
      manualServerId: state.manualServerId,
      preferredCountry: state.preferredCountry || '',
    },
    [PROXY_FAILOVER_STORAGE_KEY]: state,
  };
  const changes = Object.fromEntries(Object.entries(updated).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(stored[key])));
  if (!Object.keys(changes).length) return;
  const routeChanged = routeKey(stored[PROXY_FAILOVER_STORAGE_KEY]) !== routeKey(state);
  if (routeChanged && state.enabled) firefoxRoute?.block();
  try {
    await browser.storage.local.set(changes);
  } finally {
    if (routeChanged) firefoxRoute?.invalidate();
  }
}

type DomainPolicyRecord = { policy: DomainPolicy; bypassList: string[]; pending: boolean };
let policyRead: Promise<DomainPolicyRecord> | undefined;

function policyRecord(value: unknown): DomainPolicyRecord {
  const policy = readDomainPolicy(value);
  return { policy, bypassList: domainBypassList(policy), pending: (value as { pending?: boolean })?.pending === true };
}

function loadPolicyRecord(): Promise<DomainPolicyRecord> {
  if (!policyRead) {
    policyRead = readStorage([DOMAIN_POLICY_KEY]).then((stored) => policyRecord(stored[DOMAIN_POLICY_KEY]))
      .catch((error) => {
        policyRead = undefined;
        throw error;
      });
  }
  return policyRead;
}

async function loadDomainPolicy(): Promise<DomainPolicy> {
  return (await loadPolicyRecord()).policy;
}

const cookieCleanup = createCookieCleanup(browserAdapter.target === 'firefox', (error) => {
  log.warn('privacy', 'Cookie cleanup failed:', error);
});
const privacy = createPrivacyRuntime({
  firefox: browserAdapter.target === 'firefox',
  readRoute: readProxyFailoverState,
  readExclusions: async () => (await loadDomainPolicy()).exclusions,
  readBypass: currentBypassDomains,
  setCookieCleanup: cookieCleanup.setEnabled,
});
function refreshPrivacy(): void {
  void privacy.synchronize().catch((error) => log.warn('privacy', 'Unable to apply settings:', error));
}

async function loadLocationPreferences(): Promise<LocationPreferences> {
  return readLocationPreferences((await readStorage([LOCATION_PREFERENCES_KEY]))[LOCATION_PREFERENCES_KEY]);
}

function saveLocationPreferences(preferences: LocationPreferences): Promise<void> {
  return browser.storage.local.set({ [LOCATION_PREFERENCES_KEY]: preferences });
}

async function recordLocation(state: ProxyFailoverState): Promise<void> {
  const preferences = await loadLocationPreferences();
  const country = state.preferredCountry || countryCode(state.activeServer?.country_code);
  const key = state.selectionMode === 'manual' ? `server:${state.manualServerId}` : `country:${country}`;
  if (!preferences.rememberRecent || !validLocationKey(key) || preferences.recents[0] === key) return;
  const recents = [key, ...preferences.recents.filter((item) => item !== key)].slice(0, RECENT_LOCATION_LIMIT);
  await saveLocationPreferences({ ...preferences, recents });
}

async function applyRoute(proxy: ProxyServer, policy?: DomainPolicy): Promise<void> {
  if (browserAdapter.target === 'firefox') return;
  const bypassList = policy ? domainBypassList(policy) : (await loadPolicyRecord()).bypassList;
  await browserAdapter.applyProxy(proxy, [...currentBypassDomains(), ...bypassList]);
}

const proxyFailover = createProxyFailoverRuntime({
  readState: readProxyFailoverState,
  writeState: writeProxyFailoverState,
  listAutomaticCandidates: (signal) => serverManager.loadProxyCandidates(signal),
  getManualCandidate: (serverId) => serverManager.getManualCandidate(serverId),
  probe: (candidate, signal) => probeCandidateHTTPS(candidate, fetch, undefined, signal),
  updateProbeBypass: async (candidates) => setProbeBypassURLs(candidates.map((candidate) => candidate.probe_url)),
  getScopedCredential: getProxyScopedToken,
  invalidateScopedCredential,
  applyProxy: applyRoute,
  recordLocation,
  applyBlockProxy: () => {
    firefoxRoute?.block();
    return applyRoute(BLOCK_PROXY);
  },
  resetProxy: () => browserAdapter.resetProxy(),
  scheduleRetry: async (when) => {
    if (chrome.alarms?.create) chrome.alarms.create(PROXY_FAILOVER_ALARM, { when });
  },
  cancelRetry: async () => {
    if (chrome.alarms?.clear) await chrome.alarms.clear(PROXY_FAILOVER_ALARM);
  },
  showConnected: enableBadge,
  showFailure: showFailureBadge,
  showDisconnected: async () => disableBadge(),
  now: () => Date.now(),
  random: Math.random,
  restoreConnected: () => firefoxRoute !== null,
});

const proxyRuntime = createProxyRuntime({
  synchronizeAuthSession,
  isVpnEnabled: async () => (await readLocalStore()).state === true,
  hasRequiredPermissions: hasRequiredVpnPermissions,
  restoreProxy: proxyFailover.restore,
  disableProxy: async () => {
    await proxyFailover.disconnect();
    return true;
  },
  persistVpnDisabled,
  showFailureBadge,
});

const oauthRuntime = createOAuthRuntime({
  redirectUri: REDIRECT_URI,
  exchangeCode,
  synchronizeSession: async () => {
    const state = await synchronizeAuthSession();
    if (state === 'revoked') await proxyRuntime.turnOffVpn();
  },
  closeTab: async (tabId) => {
    if (chrome.tabs?.remove) await chrome.tabs.remove(tabId);
  },
});

type BackgroundMessage = {
  type?: string;
  serverId?: string;
  selectionMode?: ProxySelectionMode;
  forceRefresh?: boolean;
  preferredCountry?: unknown;
  privateWindow?: unknown;
  domain?: unknown;
  includeSubdomains?: unknown;
  locationKey?: unknown;
  startup?: unknown;
  rememberRecent?: unknown;
  feature?: unknown;
  enabled?: unknown;
};

let viewSession: Promise<boolean> | null = null;
function validateViewSession(): Promise<boolean> {
  if (!viewSession) {
    viewSession = ensureValidAccessToken().then(Boolean).finally(() => { viewSession = null; });
  }
  return viewSession;
}

async function updateDomainPolicy(message: BackgroundMessage, remove: boolean): Promise<DomainPolicy> {
  const domain = normalizeDomain(message.domain);
  if (!domain) throw new Error('invalid_domain');
  return proxyFailover.withState(async (state) => {
    const previous = await loadDomainPolicy();
    const index = previous.exclusions.findIndex((rule) => rule.domain === domain);
    if (remove && index === -1) return previous;
    const includeSubdomains = message.includeSubdomains === true;
    if (!remove && previous.exclusions[index]?.includeSubdomains === includeSubdomains) return previous;
    if (!remove && index === -1 && previous.exclusions.length >= DOMAIN_RULE_LIMIT) throw new Error('domain_rule_limit');
    const exclusions = [...previous.exclusions];
    if (remove) exclusions.splice(index, 1);
    else exclusions.splice(index === -1 ? exclusions.length : index, index === -1 ? 0 : 1, { domain, includeSubdomains });
    const next: DomainPolicy = { version: 1, exclusions };
    const appliesInBrowser = state.enabled && browserAdapter.target === 'chrome';
    const proxy = state.phase === 'connected' ? resolveProxyServer(state.activeServer) || BLOCK_PROXY : BLOCK_PROXY;

    if (appliesInBrowser) await browser.storage.local.set({ [DOMAIN_POLICY_KEY]: { ...previous, pending: true } });
    try {
      if (appliesInBrowser) await applyRoute(proxy, next);
      await browser.storage.local.set({ [DOMAIN_POLICY_KEY]: next });
    } catch (error) {
      if (appliesInBrowser) {
        try {
          await applyRoute(proxy, previous);
          await browser.storage.local.set({ [DOMAIN_POLICY_KEY]: previous });
        } catch (rollbackError) {
          log.error('proxy-policy', 'Unable to restore the previous rules:', rollbackError);
        }
      }
      throw error;
    }
    policyRead = Promise.resolve(policyRecord(next));
    firefoxRoute?.applyPolicy(next);
    return next;
  });
}

async function updateLocationPreferences(message: BackgroundMessage): Promise<void> {
  await proxyFailover.withState(async () => {
    const settings = await loadLocationPreferences();
    const before = JSON.stringify(settings);
    if (message.type === 'toggleLocationFavorite') {
      if (!validLocationKey(message.locationKey)) throw new Error('Invalid location');
      const key = message.locationKey;
      settings.favorites = settings.favorites.includes(key)
        ? settings.favorites.filter((item) => item !== key)
        : [...settings.favorites, key].slice(-150);
    }
    if (message.startup === 'resume' || message.startup === 'connect' || message.startup === 'off') settings.startup = message.startup;
    if (typeof message.rememberRecent === 'boolean') settings.rememberRecent = message.rememberRecent;
    if (!settings.rememberRecent || message.type === 'clearRecentLocations') settings.recents = [];
    if (before !== JSON.stringify(settings)) await saveLocationPreferences(settings);
  });
}

type MessageSender = chrome.runtime.MessageSender;
const rememberLocation = (message: BackgroundMessage, sender: MessageSender): boolean =>
  message.privateWindow === false && !sender.tab?.incognito && !chrome.extension?.inIncognitoContext;

interface ProxyPlan {
  plan_slug: string;
  limit_bytes: number;
  used_bytes: number;
  onboarding_required: boolean;
  unlimited_until?: string;
  upgrade_url?: string;
}

async function getProxyPlan(): Promise<ProxyPlan | null> {
  try {
    return await api.get<ProxyPlan | undefined>('/api/v1/control/proxy-plan') || null;
  } catch (error) {
    if (error instanceof APIError && error.status === 404) return null;
    throw error;
  }
}

const handlers: Record<string, (message: BackgroundMessage, sender: MessageSender) => Promise<unknown>> = {
  loadServers: (message) => serverManager.loadServers(message.forceRefresh === true, message.serverId),
  getViewSession: async () => {
    const signedIn = await validateViewSession();
    if (!signedIn) return { signedIn, status: null };
    const [status, preferences, policy] = await Promise.all([
      readProxyFailoverState(), loadLocationPreferences(), loadDomainPolicy(),
    ]);
    return { signedIn, status, preferences, policy };
  },
  loadUser: async () => user.loadUser(),
  getProxyPlan,
  chooseFreeProxyPlan: () => api.post<ProxyPlan>('/api/v1/control/proxy-plan/free'),
  openProxyCheckout: async () => {
    const plan = await getProxyPlan();
    if (!plan?.upgrade_url) throw new Error('Checkout unavailable');
    const checkout = new URL(plan.upgrade_url);
    if (checkout.protocol !== 'https:' || checkout.username || checkout.password) throw new Error('Invalid checkout URL');
    const state = await readProxyFailoverState();
    if (state.enabled && !plan.unlimited_until && plan.limit_bytes > 0 && plan.used_bytes >= plan.limit_bytes) {
      await proxyFailover.disconnect();
    }
    await browser.tabs.create({ url: checkout.href });
  },
  getProxyFailoverStatus: readProxyFailoverState,
  connectProxy: async (message, sender) => {
    if (!(await ensureValidAccessToken())) throw new Error('Login session expired');
    if (!(await hasRequiredVpnPermissions())) throw new Error('Missing browser permissions');
    await proxyFailover.connect(rememberLocation(message, sender));
    return readProxyFailoverState();
  },
  disconnectProxy: async () => {
    await proxyFailover.disconnect();
    return readProxyFailoverState();
  },
  setProxySelection: async (message, sender) => {
    if (message.selectionMode !== 'automatic' && message.selectionMode !== 'manual') {
      throw new Error('Invalid proxy selection mode');
    }
    const country = countryCode(message.preferredCountry);
    if (message.preferredCountry && (!country || message.selectionMode !== 'automatic')) throw new Error('Invalid country');
    await proxyFailover.setSelection(message.selectionMode, message.serverId || '', country, rememberLocation(message, sender));
    return readProxyFailoverState();
  },
  toggleLocationFavorite: updateLocationPreferences,
  updateLocationPreferences,
  clearRecentLocations: updateLocationPreferences,
  getPrivacySettings: () => privacy.synchronize(),
  updatePrivacySetting: async ({ feature, enabled }) => {
    if (!isPrivacyFeature(feature) || typeof enabled !== 'boolean') throw new Error('Invalid privacy setting');
    return privacy.synchronize({ feature, enabled });
  },
  saveDomainExclusion: (message) => updateDomainPolicy(message, false),
  removeDomainExclusion: (message) => updateDomainPolicy(message, true),
};

async function prepareBrowserStartup(): Promise<boolean> {
  const session = browserAdapter.target === 'firefox' ? browser.storage.session : chrome.storage.session;
  let isNewSession: boolean;
  try {
    isNewSession = !session || !(await session.get(STARTED_SESSION_KEY))[STARTED_SESSION_KEY];
  } catch {
    isNewSession = true;
  }
  if (browserAdapter.target === 'chrome') {
    try {
      const record = await loadPolicyRecord();
      if (record.pending) {
        const state = await readProxyFailoverState();
        if (state.enabled) {
          const proxy = state.phase === 'connected' ? resolveProxyServer(state.activeServer) : null;
          await applyRoute(proxy || BLOCK_PROXY);
        } else {
          await browserAdapter.resetProxy();
        }
        await browser.storage.local.set({ [DOMAIN_POLICY_KEY]: record.policy });
        policyRead = Promise.resolve({ ...record, pending: false });
      }
    } catch (error) {
      log.error('proxy-policy', 'Unable to recover the previous rules at startup:', error);
    }
  }
  if (!isNewSession) return false;
  const stored = await readStorage([LOCATION_PREFERENCES_KEY, DOMAIN_POLICY_KEY]);
  policyRead ||= Promise.resolve(policyRecord(stored[DOMAIN_POLICY_KEY]));
  const { startup } = readLocationPreferences(stored[LOCATION_PREFERENCES_KEY]);
  if (startup !== 'resume') await proxyFailover.prepareStartup(startup);
  try {
    await session?.set({ [STARTED_SESSION_KEY]: true });
  } catch {
    // Session storage is best-effort; losing it only re-runs startup prep.
  }
  return true;
}

let startupReady = false;
const startup = prepareBrowserStartup().then(
  (isNewSession) => {
    startupReady = true;
    return isNewSession;
  },
  (error) => {
    log.error('boot', 'Browser startup preparation failed:', error);
    startupReady = true;
    return false;
  },
);
let restorationStarted = false;
function restoreOnBoot(force = false): void {
  void startup.then(async (isNewSession) => {
    if (restorationStarted || (!force && !isNewSession)) return;
    restorationStarted = true;
    await proxyRuntime.restoreProxySession();
  }).catch((error) => {
    log.error('boot', 'Unable to restore proxy session:', error);
  });
}
badge();
restoreOnBoot();
const privacyReady = startup.then(() => privacy.synchronize()).catch((error) => {
  log.warn('privacy', 'Unable to restore settings:', error);
});
privacy.registerFirefoxHeaders(privacyReady);
cookieCleanup.register(() => privacyReady);

const proxyAuthHandler = createProxyAuthenticationHandler({
  getToken: firefoxRoute ? firefoxRoute.getToken : getProxyScopedToken,
  invalidateToken: invalidateScopedCredential,
  onUnavailable: async () => { await proxyFailover.noteProxyFailure(); },
});
const proxyErrorHandler = (error: unknown) => {
  log.error('proxy-error', error);
  void proxyFailover.noteProxyFailure().catch((failure) => {
    log.warn('failover', 'Unable to process proxy failure:', failure?.message || failure);
  });
};

let proxyListenersRegistered = false;
let webRequestListenersRegistered = false;
let webNavigationListenerRegistered = false;
let tabListenerRegistered = false;

function registerProxyListeners(): void {
  if (proxyListenersRegistered) return;
  proxyListenersRegistered = browserAdapter.registerProxyRouting((details) => {
    if (startupReady) return firefoxRoute?.handleProxy(details);
    return startup.then(() => firefoxRoute?.handleProxy(details), () => BLOCK_DECISION);
  }, proxyErrorHandler);
  if (!proxyListenersRegistered) log.warn('boot', 'Browser proxy routing API is unavailable');
}

function registerWebRequestListeners(): void {
  if (webRequestListenersRegistered) return;
  webRequestListenersRegistered = browserAdapter.registerProxyAuthentication(proxyAuthHandler);
  if (!webRequestListenersRegistered) log.warn('boot', 'Proxy authentication API is unavailable');
}

function registerWebNavigationListener(): void {
  if (webNavigationListenerRegistered || !chrome.webNavigation?.onCommitted?.addListener) return;
  let filter: chrome.events.UrlFilter[] | undefined;
  try {
    const redirect = new URL(REDIRECT_URI);
    filter = [{
      hostEquals: redirect.hostname,
      pathEquals: redirect.pathname,
      schemes: [redirect.protocol.replace(':', '')],
    }];
  } catch {
    return;
  }
  chrome.webNavigation.onCommitted.addListener(
    (details) => { void oauthRuntime.handleNavigation(details); },
    { url: filter },
  );
  webNavigationListenerRegistered = true;
}

function registerOAuthTabListener(): void {
  if (tabListenerRegistered || !chrome.tabs?.onUpdated?.addListener) return;
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
      void oauthRuntime.handleNavigation({ frameId: 0, url: changeInfo.url, tabId });
    }
  });
  tabListenerRegistered = true;
}

function registerAllListeners(): void {
  registerProxyListeners();
  registerWebRequestListeners();
  registerWebNavigationListener();
  registerOAuthTabListener();
}

registerAllListeners();

chrome.permissions?.onAdded?.addListener(() => {
  firefoxRoute?.invalidate();
  registerAllListeners();
  refreshPrivacy();
});
chrome.permissions?.onRemoved?.addListener((removed) => {
  firefoxRoute?.invalidate();
  refreshPrivacy();
  void proxyRuntime.handlePermissionRemoval(removed).catch((error) => {
    log.warn('permissions', 'Unable to process permission revocation:', error?.message || error);
  });
});

chrome.runtime?.onStartup?.addListener(() => {
  restoreOnBoot(true);
});

chrome.runtime?.onInstalled?.addListener(() => {
  restoreOnBoot(true);
});

chrome.alarms?.onAlarm?.addListener((alarm) => {
  if (alarm.name === PROXY_FAILOVER_ALARM) {
    void startup.then(() => proxyFailover.restore()).catch((error) => log.error('failover', 'Scheduled recovery failed:', error));
    return;
  }
  if (alarm.name !== TOKEN_REFRESH_ALARM) return;
  void synchronizeAuthSession(true).then(async (state) => {
    if (state === 'revoked') await proxyRuntime.turnOffVpn();
  }).catch((error) => log.error('alarm', 'Scheduled token refresh failed:', error));
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  const store = changes.store as { oldValue?: { state?: boolean }; newValue?: { state?: boolean } } | undefined;
  const failover = changes[PROXY_FAILOVER_STORAGE_KEY];
  if ((store && store.oldValue?.state !== store.newValue?.state) ||
      (failover && routeKey(failover.oldValue as Partial<ProxyFailoverState> | undefined) !==
        routeKey(failover.newValue as Partial<ProxyFailoverState> | undefined))) {
    firefoxRoute?.invalidate();
    refreshPrivacy();
  }
  if (changes[DOMAIN_POLICY_KEY] && !(changes[DOMAIN_POLICY_KEY].newValue as { pending?: boolean })?.pending) {
    policyRead = Promise.resolve(policyRecord(changes[DOMAIN_POLICY_KEY].newValue));
    refreshPrivacy();
  }
  const session = changes[AUTH_SESSION_KEY];
  if ((session && session.oldValue !== session.newValue) ||
      (changes.access_token_enc && !changes.access_token_enc.newValue)) {
    invalidateScopedCredential();
  } else if (changes.access_token_enc || changes.refresh_token_enc || changes.token_expires_at) {
    firefoxRoute?.invalidate();
  } else {
    return;
  }
  void scheduleTokenRefresh().catch((error) => {
    log.error('alarm', 'Unable to reschedule token refresh:', error);
  });
});

chrome.runtime.onMessage.addListener((message: BackgroundMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (!message?.type || !Object.hasOwn(handlers, message.type)) {
    sendResponse({ success: false, error: 'Unknown command' });
    return false;
  }
  const handle = handlers[message.type];
  startup.then(() => handle(message, sender))
    .then((result) => sendResponse({ success: true, data: result }))
    .catch((error) => {
      log.error('background', 'Message handler failed:', message.type, error?.message || error);
      sendResponse({ success: false, error: error?.message || 'An unexpected error occurred' });
    });
  return true;
});

browser.runtime.onMessageExternal.addListener(async (
  message: unknown,
  sender: { id?: string },
) => {
  if (!isTrustedMidoriPrivacyRequest(message as { action?: string; source?: string }, sender)) return undefined;
  const storage = await browser.storage.local.get(['store']);
  return getMidoriPrivacyStatus(storage);
});
