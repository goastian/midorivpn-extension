import log from './logger';
import { hasRequiredVpnPermissions } from './permissions';
import {
  resolveProxyServer,
  buildBypassDomains,
  isLocalProxyBypass,
  type ProxyServer,
  type ActiveServer,
} from './proxy-routing';
import { compileDomainPolicy, type DomainPolicy } from './domain-policy';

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

export function isRequiredProxyBypass(host: string): boolean {
  const domain = host.endsWith('.') ? host.slice(0, -1) : host;
  return bypassDomains.has(domain) || isLocalProxyBypass(domain);
}

export function currentBypassDomains(): string[] {
  return [...bypassDomains].flatMap((host) => host.endsWith('.') || host.startsWith('[') || /\d$/.test(host)
    ? [host] : [host, `${host}.`]);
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

export const BLOCK_PROXY: ProxyServer = { scheme: 'https', host: '127.0.0.1', port: 1 };
export const BLOCK_DECISION: ProxyDecision = { type: BLOCK_PROXY.scheme, host: BLOCK_PROXY.host, port: BLOCK_PROXY.port };
const direct: ProxyDecision = { type: 'direct' };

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
  readPolicy?: () => Promise<DomainPolicy>;
}

export function createFirefoxProxyRouter(dependencies: RoutingDependencies) {
  type Snapshot = { decision: ProxyDecision; expiresAt: number };
  let snapshot: Snapshot | null = null;
  let pending: Promise<Snapshot> | null = null;
  const blocked: Snapshot = { decision: BLOCK_DECISION, expiresAt: Infinity };
  let excluded: ReturnType<typeof compileDomainPolicy> | undefined;
  let pendingPolicy: Promise<void> | undefined;

  function applyPolicy(policy: DomainPolicy): void {
    excluded = compileDomainPolicy(policy);
  }

  function loadPolicy(): Promise<void> {
    if (!pendingPolicy) {
      pendingPolicy = dependencies.readPolicy!().then((policy) => {
        if (!excluded) applyPolicy(policy);
      }).finally(() => { pendingPolicy = undefined; });
    }
    return pendingPolicy;
  }

  async function build(): Promise<Snapshot> {
    const state = await dependencies.readState();
    if (!state.enabled) return { decision: direct, expiresAt: Infinity };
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
        const host = new URL(details.url).hostname;
        if (isRequiredProxyBypass(host)) return direct;
        if (!excluded && dependencies.readPolicy) {
          return loadPolicy().then(() => excluded?.(host) ? direct : route(), () => blocked.decision);
        }
        return excluded?.(host) ? direct : route();
      } catch {
        return blocked.decision;
      }
    },
    async getToken() {
      return (await route()).password ?? null;
    },
    applyPolicy,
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
