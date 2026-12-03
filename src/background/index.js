import { createBrowserSettingsController } from './browser-settings';
import browser from 'webextension-polyfill';
import badge from '../utils/badge.js';
import { handleProxy, debugProxyState } from '../utils/proxy';
import { ensureValidAccessToken, revokeProxySession, getRefreshAlarmTimestamp, getNextRefreshAttemptTimestamp, clearTokens, getProxyScopedToken, invalidateProxyTokenCache } from '../lib/api';
import serverManager from '../service/servers.js';
import user from '../service/User.js';
import Token from '../utils/token.ts';
import { REDIRECT_URI } from '../utils/authentification';
import log from '../utils/logger.js';
import { hasRequiredVpnPermissions } from '../utils/permissions.js';
import {
  getMidoriPrivacyStatus,
  isTrustedMidoriPrivacyRequest,
} from '../utils/privacy-status.ts';
import {
  initializeConnection, connectBrowser, disconnectBrowser,
  invalidateConnection, checkAppliedConnection, selectServer, reconcileServerSelection,
} from './connection.js';
import { createConnectionSnapshot } from '../utils/connection-state';
import { createProxyAuthHandler, registerProxyAuthentication } from './proxy-auth';
import { isFirefox } from '../utils/vars';

// Expose debug helper on globalThis so it can be called from the background
// inspector console: await debugProxy()
// Only exposed in non-production builds to avoid leaking internal state.
if (process.env.NODE_ENV !== 'production') {
  globalThis.debugProxy = debugProxyState;
}

const TOKEN_REFRESH_ALARM = 'auth-token-refresh';
const SESSION_EXPIRY_ALARM = 'auth-session-expiry';
const VERIFICATION_EXPIRY_ALARM = 'connection-verification-expiry';
let connectionReady;

async function markSessionExpired() {
  await invalidateConnection('auth_required');
  try {
    await clearTokens();
  } catch (_) {
    // ignore
  }
}

async function markMissingVpnPermissions() {
  try {
    await invalidateConnection('missing_permissions');
  } catch (_) {
    // ignore
  }
}

async function ensureRequiredVpnPermissions() {
  const granted = await hasRequiredVpnPermissions();
  if (granted) return true;

  await markMissingVpnPermissions();
  return false;
}

async function clearRefreshAlarm() {
  if (!chrome.alarms?.clear) return;
  await chrome.alarms.clear(TOKEN_REFRESH_ALARM);
}

async function scheduleTokenRefresh() {
  if (!chrome.alarms?.create) return;

  const { token_expires_at: expiresAt } = await browser.storage.local.get('token_expires_at');
  if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
    chrome.alarms.create(SESSION_EXPIRY_ALARM, { when: expiresAt });
  } else {
    await chrome.alarms.clear(SESSION_EXPIRY_ALARM);
  }

  const alarmAt = await getRefreshAlarmTimestamp();
  if (!alarmAt) {
    await clearRefreshAlarm();
    return;
  }

  const now = Date.now();
  if (alarmAt <= now) {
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
    return scheduleTokenRefresh();
  }

  chrome.alarms.create(TOKEN_REFRESH_ALARM, { when: alarmAt });
}

async function syncTokenSession(forceRefresh = false) {
  const token = await ensureValidAccessToken(forceRefresh);
  await scheduleTokenRefresh();
  if (!token) {
    if (getNextRefreshAttemptTimestamp()) {
      await invalidateConnection('session_unavailable');
      return null;
    }
    await markSessionExpired();
  }
  if (token) {
    const { store } = await browser.storage.local.get('store');
    if (store?.desiredState === 'on' && ['auth_required', 'session_unavailable'].includes(store.failureReason)) {
      await connectBrowser();
    }
  }
  return token;
}

const browserSettings = createBrowserSettingsController(browser);
browserSettings.initialize().catch(() => log.warn('settings', 'Could not apply browser privacy preferences'));

const handlers = {
  getBrowserSettings: () => browserSettings.get(),
  updateBrowserSettings: (msg) => browserSettings.update(msg.patch),
  getConnectionSnapshot: async () => {
    await connectionReady;
    return checkAppliedConnection();
  },
  connectBrowser: async () => {
    await connectionReady;
    return connectBrowser();
  },
  disconnectBrowser: async () => {
    await connectionReady;
    return disconnectBrowser();
  },
  selectServer: async (msg) => {
    await connectionReady;
    return selectServer(msg.server);
  },
  logout: async () => {
    await connectionReady;
    const snapshot = await disconnectBrowser();
    if (snapshot.failureReason) throw new Error('Could not release browser proxy settings');
    await revokeProxySession();
    await clearTokens();
    user.clearCache();
    serverManager.clearCache();
    await browser.storage.local.remove(['user', 'logged_in_at']);
    return snapshot;
  },
  getMidoriPrivacyStatus: async () => {
    await connectionReady;
    return getMidoriPrivacyStatus({ store: await checkAppliedConnection() });
  },
  loadServers: async () => {
    log.diag('background', 'handler:loadServers:start');
    const result = await serverManager.loadServers();
    log.diag('background', 'handler:loadServers:done', {
      count: Array.isArray(result?.servers) ? result.servers.length : null,
      activeId: result?.active?.id || null,
    });
    return result;
  },
  loadUser: async () => {
    return user.LoadUser();
  },
  provisionConnection: async (msg) => {
    log.diag('background', 'handler:provisionConnection:start', {
      serverId: msg?.serverId || null,
      activeId: msg?.activeServer?.id || null,
      proxyPort: msg?.activeServer?.proxy_port || null,
      supportsProxy: msg?.activeServer?.supports_proxy,
    });
    const serverId = msg.serverId;
    const active = msg.activeServer;
    if (!serverId) throw new Error('No server selected');
    if (!active || active.id !== serverId) {
      throw new Error('Selected server is not active');
    }
    if (active.supports_proxy === false || !active.proxy_port) {
      throw new Error('Selected server does not support browser proxy mode');
    }

    const token = await ensureValidAccessToken();
    if (!token) throw new Error('Login session expired');

    log.diag('background', 'handler:provisionConnection:ok', {
      serverId,
      proxyPort: active.proxy_port,
    });
    return {
      id: null,
      server_id: serverId,
      mode: 'proxy',
      proxy_port: active.proxy_port,
    };
  },
};

badge({ ...createConnectionSnapshot(), configurationState: 'unknown' }).catch((error) => log.warn('badge', error));

log.info('boot', 'background loaded, initializing token session');
ensureRequiredVpnPermissions().catch((error) => {
  log.warn('permissions', 'Failed to check required VPN permissions on boot:', error?.message || error);
});
syncTokenSession().then(() => {
}).catch((error) => {
  log.error('boot', 'Failed to initialize token session:', error);
});

const proxyAuthHandler = createProxyAuthHandler({
  readSnapshot: async () => (await browser.storage.local.get('store')).store,
  getToken: getProxyScopedToken,
  refreshToken: async () => {
    invalidateProxyTokenCache();
    scheduleTokenRefresh().catch((error) => log.warn('auth', error));
  },
  onFailure: (reason) => reason === 'auth_required' ? markSessionExpired() : invalidateConnection(reason),
});

const proxyErrorHandler = (error) => {
  log.error('proxy-error', error);
  invalidateConnection('proxy_error').catch((failure) => log.warn('connection', failure));
};

const processingCallbacks = new Set();

const oauthNavigationHandler = async (details) => {
  if (details.frameId !== 0 || !details.url) return;

  try {
    const callbackURL = new URL(details.url);
    const expectedURL = REDIRECT_URI ? new URL(REDIRECT_URI) : null;

    const isCallback = (expectedURL && callbackURL.origin === expectedURL.origin && callbackURL.pathname === expectedURL.pathname) ||
      (callbackURL.pathname === '/extension/callback' && (callbackURL.hostname === 'vpn.astian.org' || callbackURL.hostname === 'vpn.dorrejo.com'));

    if (isCallback && callbackURL.searchParams.has('code')) {
      const code = callbackURL.searchParams.get('code');
      if (code && processingCallbacks.has(code)) return;
      if (code) processingCallbacks.add(code);

      log.info('auth', 'OAuth callback detected on URL:', details.url);
      const token = new Token();
      const success = await token.exchangeCode(details.url);
      if (success) {
        log.info('auth', 'Token exchange successful, syncing session and closing tab');
        await syncTokenSession();
        if (details.tabId && typeof chrome !== 'undefined' && chrome.tabs?.remove) {
          try {
            chrome.tabs.remove(details.tabId);
          } catch (_) { /* tab might already be closed */ }
        }
      } else {
        log.error('auth', 'Token exchange failed for URL:', details.url);
      }
    }
  } catch (err) {
    log.error('auth', 'Error in oauthNavigationHandler:', err);
  }
};

let proxyListenersRegistered = false;
let webRequestListenersRegistered = false;
let webNavigationListenerRegistered = false;
let tabListenerRegistered = false;

function registerProxyListeners() {
  if (proxyListenersRegistered) return;
  try {
    if (!browser?.proxy?.onRequest?.addListener) {
      log.warn('boot', 'browser.proxy unavailable — skipping proxy listener registration');
      return;
    }
    browser.proxy.onRequest.addListener(handleProxy, { urls: ['<all_urls>'] });
    browser.proxy.onError.addListener(proxyErrorHandler);
    proxyListenersRegistered = true;
    log.info('boot', 'proxy listeners registered');
  } catch (err) {
    log.warn('boot', 'failed to register proxy listeners:', err?.message || err);
  }
}

function registerWebRequestListeners() {
  if (webRequestListenersRegistered) return;
  try {
    const webReq = isFirefox ? browser.webRequest : chrome.webRequest;
    if (!webReq?.onAuthRequired?.addListener) {
      log.warn('boot', 'webRequest.onAuthRequired unavailable — skipping onAuthRequired registration');
      return;
    }
    webRequestListenersRegistered = registerProxyAuthentication(webReq, isFirefox, proxyAuthHandler);
    log.info('boot', 'webRequest.onAuthRequired registered for Chromium/Firefox');
  } catch (err) {
    log.warn('boot', 'failed to register webRequest listener:', err?.message || err);
  }
}

function registerWebNavigationListener() {
  if (webNavigationListenerRegistered) return;
  try {
    if (!chrome?.webNavigation?.onCommitted?.addListener) {
      log.warn('boot', 'chrome.webNavigation unavailable — OAuth callback detection disabled until permissions granted');
      return;
    }

    let filter;
    try {
      if (REDIRECT_URI) {
        const u = new URL(REDIRECT_URI);
        filter = {
          url: [{ hostEquals: u.hostname, pathEquals: u.pathname, schemes: [u.protocol.replace(':', '')] }],
        };
      }
    } catch (_) { /* fall back to unfiltered */ }

    if (filter) {
      chrome.webNavigation.onCommitted.addListener(oauthNavigationHandler, filter);
    } else {
      chrome.webNavigation.onCommitted.addListener(oauthNavigationHandler);
    }
    webNavigationListenerRegistered = true;
    log.info('boot', 'webNavigation.onCommitted registered');
  } catch (err) {
    log.warn('boot', 'failed to register webNavigation listener:', err?.message || err);
  }
}

function registerOAuthTabListener() {
  if (tabListenerRegistered) return;
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs?.onUpdated?.addListener) {
      chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        const url = changeInfo.url || tab?.url;
        if (url && url.includes('/extension/callback') && url.includes('code=')) {
          oauthNavigationHandler({ frameId: 0, url, tabId });
        }
      });
      tabListenerRegistered = true;
      log.info('boot', 'tabs.onUpdated registered for OAuth callback');
    }
  } catch (err) {
    log.warn('boot', 'failed to register tabs listener:', err);
  }
}

function registerAllListeners() {
  registerProxyListeners();
  registerWebRequestListeners();
  registerWebNavigationListener();
  registerOAuthTabListener();
}

registerAllListeners();
connectionReady = initializeConnection();
connectionReady.then((snapshot) => badge(snapshot)).catch((error) => {
  log.error('connection', 'Failed to initialize connection status:', error);
});

if (chrome.proxy?.settings?.onChange?.addListener) {
  chrome.proxy.settings.onChange.addListener((settings) => {
    const operation = ['not_controllable', 'controlled_by_other_extensions'].includes(settings?.levelOfControl)
      ? invalidateConnection('proxy_conflict') : checkAppliedConnection();
    operation.catch((error) => log.warn('connection', error));
  });
}

// Re-register when the user grants the optional permissions via the welcome
// page. Firefox/Chrome fire `permissions.onAdded` after a successful
// chrome.permissions.request().
if (chrome.permissions?.onAdded?.addListener) {
  chrome.permissions.onAdded.addListener(() => {
    log.info('boot', 'permissions added — registering missing listeners');
    registerAllListeners();
    browser.storage.local.get('store').then(({ store }) => {
      if (store?.desiredState === 'on' && ['missing_permissions', 'blocking_unavailable'].includes(store.failureReason)) return connectBrowser();
    }).catch((error) => log.warn('permissions', error));
  });
}

if (chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    ensureRequiredVpnPermissions().catch((error) => {
      log.warn('permissions', 'Failed to check required VPN permissions on startup:', error?.message || error);
    });
    syncTokenSession().then(() => {
    }).catch((error) => {
      log.error('boot', 'Failed to restore token session on startup:', error);
    });
  });
}

if (chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener((details) => {
    // On first install: open the welcome/permissions page so the user can
    // explicitly grant <all_urls> host access (Firefox MV3 defaults to
    // "Only When Clicked" without this step).
    if (details.reason === 'install') {
      ensureRequiredVpnPermissions().catch((error) => {
        log.warn('permissions', 'Failed to check required VPN permissions after install:', error?.message || error);
      });
    } else {
      ensureRequiredVpnPermissions().catch((error) => {
        log.warn('permissions', 'Failed to check required VPN permissions after update:', error?.message || error);
      });
    }
    syncTokenSession().catch((error) => {
      log.error('boot', 'Failed to sync token session after install/update:', error);
    });
  });
}

if (chrome.permissions?.onRemoved) {
  chrome.permissions.onRemoved.addListener((removed) => {
    const requiredApis = ['proxy', 'tabs', 'webRequest', 'webNavigation', 'webRequestBlocking', 'webRequestAuthProvider', 'declarativeNetRequest'];
    if (!removed?.origins?.some((origin) => origin === '<all_urls>' || origin === '*://*/*') &&
        !removed?.permissions?.some((permission) => requiredApis.includes(permission))) return;
    log.warn('permissions', 'Required permission removed; invalidating connection verification');
    proxyListenersRegistered = false;
    webRequestListenersRegistered = false;
    webNavigationListenerRegistered = false;
    markMissingVpnPermissions().catch((error) => {
      log.warn('permissions', 'Failed to handle removed VPN permission:', error?.message || error);
    });
  });
}

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SESSION_EXPIRY_ALARM) {
      syncTokenSession().catch((error) => log.warn('auth', error));
      return;
    }
    if (alarm.name === VERIFICATION_EXPIRY_ALARM) {
      invalidateConnection().catch((error) => log.warn('connection', error));
      return;
    }
    if (alarm.name !== TOKEN_REFRESH_ALARM) return;
    log.info('alarm', 'token refresh alarm fired');
    syncTokenSession(true).catch((error) => {
      log.error('alarm', 'Scheduled token refresh failed:', error);
    });
  });
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes.store) {
    badge(changes.store.newValue).catch((error) => log.warn('badge', error));
    const expiresAt = changes.store.newValue?.verification?.expiresAt;
    if (expiresAt > Date.now()) {
      chrome.alarms?.create(VERIFICATION_EXPIRY_ALARM, { when: expiresAt });
    } else {
      chrome.alarms?.clear(VERIFICATION_EXPIRY_ALARM);
    }
  }
  if (changes.server) {
    reconcileServerSelection().catch((error) => log.warn('connection', error));
  }
  if (!changes.access_token && !changes.access_token_enc && !changes.refresh_token && !changes.refresh_token_enc && !changes.token_expires_at) return;
  syncTokenSession().catch((error) => {
    log.error('auth', 'Failed to sync changed token session:', error);
  });

});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only accept messages from our own extension
  if (sender.id !== chrome.runtime.id) return;

  const ALLOWED_TYPES = new Set(Object.keys(handlers));
  if (!msg?.type || !ALLOWED_TYPES.has(msg.type)) {
    log.warn('background', 'message:unknown', { type: msg?.type || null });
    sendResponse({ success: false, error: 'Unknown command' });
    return;
  }

  const handler = handlers[msg.type];
  Promise.resolve(handler(msg, sender))
    .then((result) => {
      sendResponse({ success: true, data: result });
    })
    .catch((error) => {
      log.error('background', 'message:failure', { type: msg.type, error: error?.message || String(error) });
      sendResponse({ success: false, error: error.message || 'An unexpected error occurred' });
    });
  return true;
});

// Compatibility with the former Midori Privacy extension. The built-in desktop
// blocker is a browser component, not one of these legacy extension identities.
browser.runtime.onMessageExternal.addListener(async (msg, sender) => {
  if (!isTrustedMidoriPrivacyRequest(msg, sender)) return undefined;

  await connectionReady;
  return getMidoriPrivacyStatus({ store: await checkAppliedConnection() });
});
