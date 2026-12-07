import { createBrowserRuntimeAdapter } from '../runtime/browser-adapter';
import log from './logger';
import { hasRequiredVpnPermissions } from './permissions';
import {
  resolveProxyServer,
  buildBypassDomains,
  type ActiveServer,
} from './proxy-routing';

const staticBypassDomains = buildBypassDomains({
  apiUrl: process.env.API_URL || '',
  authentikIssuer: process.env.AUTHENTIK_ISSUER || '',
});
let bypassDomains = new Set(staticBypassDomains);

export function setProbeBypassURLs(values: string[]): void {
  const probeBypassDomains = values.flatMap((value) => {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' || parsed.pathname !== '/.well-known/midorivpn/edge-health' ||
          parsed.username || parsed.password || parsed.search || parsed.hash) return [];
      return [parsed.hostname];
    } catch {
      return [];
    }
  });
  bypassDomains = new Set([...staticBypassDomains, ...probeBypassDomains]);
}

export function currentBypassDomains(): string[] {
  return [...bypassDomains];
}

interface ExtensionStorage {
  store?: { state?: boolean };
  server?: { active?: ActiveServer & Record<string, unknown> };
  access_token_enc?: unknown;
}

export interface ProxyDecision {
  type: 'direct' | 'https';
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  proxyAuthorizationHeader?: string;
}

const getLocalStorage = (keys: string[]): Promise<ExtensionStorage> =>
  new Promise((resolve) => {
    chrome.storage.local.get(keys, (storage) => resolve((storage || {}) as ExtensionStorage));
  });

const blockProxyRequest = (): ProxyDecision => ({ type: 'https', host: '127.0.0.1', port: 1 });

type RoutingInputs = {
  enabled: boolean;
  phase: string;
  activeServer: (ActiveServer & { id: string }) | null;
};

interface RoutingDependencies {
  readState(): Promise<RoutingInputs>;
  hasPermissions(): Promise<boolean>;
  getCredential(serverId: string): Promise<{ token: string; expiresAt: number } | null>;
  now(): number;
}

export function createFirefoxProxyRouter(dependencies: RoutingDependencies) {
  type Snapshot = { decision: ProxyDecision; expiresAt: number };
  let snapshot: Snapshot | null = null;
  let pending: Promise<Snapshot> | null = null;
  const blocked: Snapshot = { decision: blockProxyRequest(), expiresAt: Infinity };

  async function build(): Promise<Snapshot> {
    const state = await dependencies.readState();
    if (!state.enabled) return { decision: { type: 'direct' }, expiresAt: Infinity };
    const proxy = resolveProxyServer(state.activeServer);
    if (state.phase !== 'connected' || !state.activeServer || !proxy || !(await dependencies.hasPermissions())) {
      return blocked;
    }
    const credential = await dependencies.getCredential(state.activeServer.id);
    if (!credential || credential.expiresAt <= dependencies.now()) {
      return { ...blocked, expiresAt: dependencies.now() + 1_000 };
    }
    return {
      expiresAt: credential.expiresAt,
      decision: {
        type: 'https',
        host: proxy.host,
        port: proxy.port,
        username: 'midorivpn',
        password: credential.token,
        proxyAuthorizationHeader: `Bearer ${credential.token}`,
      },
    };
  }

  function route(): ProxyDecision | Promise<ProxyDecision> {
    if (snapshot && snapshot.expiresAt > dependencies.now()) return snapshot.decision;
    if (!pending) {
      const attempt = build().catch(() => ({ ...blocked, expiresAt: dependencies.now() + 1_000 }));
      pending = attempt;
      void attempt.then((result) => {
        if (pending !== attempt) return;
        snapshot = result;
        pending = null;
      });
    }
    const attempt = pending;
    return attempt.then((result) =>
      snapshot === result && result.expiresAt > dependencies.now() ? result.decision : blocked.decision);
  }

  function invalidate(): void {
    snapshot = null;
    pending = null;
  }

  return {
    handleProxy(details: { url: string }): ProxyDecision | Promise<ProxyDecision> {
      try {
        if (bypassDomains.has(new URL(details.url).hostname)) return { type: 'direct' };
        return route();
      } catch {
        return blocked.decision;
      }
    },
    async getToken() {
      return (await route()).password ?? null;
    },
    invalidate,
    block() {
      invalidate();
      snapshot = blocked;
    },
  };
}

export const debugProxyState = async (): Promise<Record<string, unknown>> => {
  const storage = await getLocalStorage(['store', 'server', 'access_token_enc']);
  const report = {
    vpnToggle: storage.store?.state === true,
    hasSelectedServer: Boolean(storage.server?.active),
    hasResolvedProxy: Boolean(resolveProxyServer(storage.server?.active)),
    hasAccessToken: Boolean(storage.access_token_enc),
    hasAllRequiredPermissions: await hasRequiredVpnPermissions(),
  };
  log.warn('proxy', 'debug state', report);
  return report;
};

export const applyBlockedProxy = async (): Promise<void> => {
  await createBrowserRuntimeAdapter().applyProxy(
    { scheme: 'https', host: '127.0.0.1', port: 1 },
    currentBypassDomains(),
  );
};
