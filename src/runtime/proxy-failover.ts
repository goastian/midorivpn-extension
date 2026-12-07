import { countryCode, type StartupMode } from '../utils/location-preferences';
import type { ActiveServer, ProxyServer } from '../utils/proxy-routing';

export type ProxySelectionMode = 'automatic' | 'manual';
export type ProxyFailoverPhase = 'off' | 'connecting' | 'connected' | 'retrying';

export interface ProxyCandidate extends ActiveServer {
  id: string;
  name: string;
  location: string;
  country_code: string;
  protocol: 'proxy';
  probe_url: string;
  endpoint: string;
  port: number;
  priority: number;
}

export interface ProxyFailoverState {
  enabled: boolean;
  selectionMode: ProxySelectionMode;
  manualServerId: string;
  preferredCountry?: string;
  alternativeCountry?: string;
  activeServer: ProxyCandidate | null;
  phase: ProxyFailoverPhase;
  retryAttempt: number;
  nextRetryAt: number;
  consecutiveFailures: number;
  lastFailureAt: number;
  lastError: string;
}

export interface ProxyFailoverDependencies {
  readState(): Promise<ProxyFailoverState>;
  writeState(state: ProxyFailoverState): Promise<void>;
  listAutomaticCandidates(signal?: AbortSignal): Promise<ProxyCandidate[]>;
  getManualCandidate(serverId: string): Promise<ProxyCandidate | null>;
  probe(candidate: ProxyCandidate, signal?: AbortSignal): Promise<number | null>;
  updateProbeBypass(candidates: ProxyCandidate[]): Promise<void>;
  getScopedCredential(serverId: string): Promise<string | null>;
  invalidateScopedCredential(): void;
  applyProxy(proxy: ProxyServer): Promise<void>;
  applyBlockProxy(): Promise<void>;
  resetProxy(): Promise<void>;
  scheduleRetry(when: number): Promise<void>;
  cancelRetry(): Promise<void>;
  showConnected(): Promise<void>;
  showFailure(): Promise<void>;
  showDisconnected(): Promise<void>;
  now(): number;
  random(): number;
  recordLocation?: (state: ProxyFailoverState) => Promise<void>;
  restoreConnected?: (state: ProxyFailoverState) => boolean;
}

const RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 40_000, 60_000] as const;
const FAILURE_THRESHOLD = 3;
const FAILURE_WINDOW_MS = 15_000;
const PROBE_TIMEOUT_MS = 1_500;
const PROBE_BATCH_SIZE = 4;
const PROBE_EARLY_ACCEPT_MS = 60;
const MEASUREMENT_TTL_MS = 5 * 60_000;

export async function probeCandidateHTTPS(
  candidate: ProxyCandidate,
  fetcher: typeof fetch = fetch,
  clock: () => number = () => performance.now(),
  signal?: AbortSignal,
): Promise<number | null> {
  let parsed: URL;
  try {
    parsed = new URL(candidate.probe_url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
      parsed.pathname !== '/.well-known/midorivpn/edge-health') return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const started = clock();
  try {
    if (signal?.aborted) return null;
    const response = await fetcher(parsed.toString(), {
      method: 'HEAD',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (signal?.aborted || response.status !== 204) return null;
    return Math.max(clock() - started, 0);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

export function defaultProxyFailoverState(): ProxyFailoverState {
  return {
    enabled: false,
    selectionMode: 'automatic',
    manualServerId: '',
    activeServer: null,
    phase: 'off',
    retryAttempt: 0,
    nextRetryAt: 0,
    consecutiveFailures: 0,
    lastFailureAt: 0,
    lastError: '',
  };
}

export function retryDelayMs(attempt: number, random: number): number {
  const index = Math.min(Math.max(attempt, 0), RETRY_DELAYS_MS.length - 1);
  const base = RETRY_DELAYS_MS[index];
  const boundedRandom = Math.min(Math.max(random, 0), 1);
  return Math.round(base * (0.8 + boundedRandom * 0.4));
}

export async function selectLowestMedian(
  candidates: ProxyCandidate[],
  probe: (candidate: ProxyCandidate) => Promise<number | null>,
  concurrency = PROBE_BATCH_SIZE,
  signal?: AbortSignal,
  record?: (candidate: ProxyCandidate, median: number | null) => void,
): Promise<ProxyCandidate | null> {
  const unique = [...new Map(candidates.map((candidate) => [candidate.id, candidate])).values()];
  const measurements: Array<{ candidate: ProxyCandidate; median: number }> = [];
  let cursor = 0;

  const worker = async () => {
    while (!signal?.aborted && cursor < unique.length) {
      const candidate = unique[cursor++];
      const samples: number[] = [];
      for (let index = 0; index < 3 && !signal?.aborted; index += 1) {
        let sample: number | null;
        try {
          sample = await probe(candidate);
        } catch {
          sample = null;
        }
        if (sample === null || !Number.isFinite(sample) || sample < 0) break;
        samples.push(sample);
      }
      if (signal?.aborted) return;
      samples.sort((left, right) => left - right);
      const median = samples.length === 3 ? samples[1] : null;
      record?.(candidate, median);
      if (median !== null) measurements.push({ candidate, median });
    }
  };

  await Promise.all(Array.from(
    { length: Math.min(Math.max(concurrency, 1), unique.length) },
    () => worker(),
  ));

  measurements.sort((left, right) =>
    left.median - right.median ||
    right.candidate.priority - left.candidate.priority ||
    left.candidate.id.localeCompare(right.candidate.id));
  return signal?.aborted ? null : measurements[0]?.candidate ?? null;
}

export function createBatchedSelector(now: () => number) {
  const recent = new Map<string, { median: number; expiresAt: number }>();
  const key = (candidate: ProxyCandidate) =>
    JSON.stringify([candidate.id, candidate.endpoint, candidate.port, candidate.probe_url]);

  return async (
    candidates: ProxyCandidate[],
    probe: ProxyFailoverDependencies['probe'],
    prepare: ProxyFailoverDependencies['updateProbeBypass'],
    signal: AbortSignal,
    preferredCountry = '',
  ): Promise<ProxyCandidate | null> => {
    for (const [id, measurement] of recent) {
      if (measurement.expiresAt <= now()) recent.delete(id);
    }
    const country = preferredCountry.trim().toUpperCase();
    const eligible = candidates.filter((candidate) => !country || candidate.country_code.toUpperCase() === country);
    const ranked = [...new Map(eligible.map((candidate) => [candidate.id, candidate])).values()]
      .sort((left, right) =>
        right.priority - left.priority ||
        (recent.get(key(left))?.median ?? Number.MAX_VALUE) -
          (recent.get(key(right))?.median ?? Number.MAX_VALUE));

    const lastFirstBatch = ranked[PROBE_BATCH_SIZE - 1];
    if (lastFirstBatch && recent.has(key(lastFirstBatch))) {
      const nextUnmeasured = ranked.findIndex((candidate, index) =>
        index >= PROBE_BATCH_SIZE && candidate.priority === lastFirstBatch.priority && !recent.has(key(candidate)));
      if (nextUnmeasured >= 0) {
        ranked[PROBE_BATCH_SIZE - 1] = ranked[nextUnmeasured];
        ranked[nextUnmeasured] = lastFirstBatch;
      }
    }

    let best: ProxyCandidate | null = null;
    let bestMedian = Infinity;
    for (let offset = 0; offset < ranked.length && !signal.aborted; offset += PROBE_BATCH_SIZE) {
      const batch = ranked.slice(offset, offset + PROBE_BATCH_SIZE);
      await prepare(batch);
      const selected = await selectLowestMedian(batch, (candidate) => probe(candidate, signal),
        PROBE_BATCH_SIZE, signal, (candidate, median) => {
          recent.set(key(candidate), { median: median ?? Infinity, expiresAt: now() + MEASUREMENT_TTL_MS });
        });
      if (!selected) continue;
      const median = recent.get(key(selected))?.median ?? Infinity;
      if (median < bestMedian) {
        best = selected;
        bestMedian = median;
      }
      if (bestMedian <= PROBE_EARLY_ACCEPT_MS) return best;
    }
    return signal.aborted ? null : best;
  };
}

export function createProxyFailoverRuntime(dependencies: ProxyFailoverDependencies) {
  const select = createBatchedSelector(dependencies.now);
  let recovery: Promise<boolean> | null = null;
  let controller = new AbortController();
  let mutations: Promise<unknown> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T> | T): Promise<T> {
    const result = mutations.then(task);
    mutations = result.catch(() => undefined);
    return result;
  }

  function mutate<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T | false> {
    return enqueue<T | false>(() => signal.aborted ? false : task());
  }

  function replaceIntent(): AbortSignal {
    controller.abort();
    controller = new AbortController();
    recovery = null;
    return controller.signal;
  }

  async function block(candidates: ProxyCandidate[] = []): Promise<void> {
    await dependencies.updateProbeBypass(candidates);
    await dependencies.applyBlockProxy();
  }

  async function blockFailed(state: ProxyFailoverState): Promise<false> {
    await dependencies.writeState({ ...state, enabled: false, phase: 'off', nextRetryAt: 0, lastError: 'proxy_block_failed', alternativeCountry: '' });
    await dependencies.cancelRetry().catch(() => undefined);
    await dependencies.showFailure().catch(() => undefined);
    return false;
  }

  function persistFailure(state: ProxyFailoverState, message: string, signal: AbortSignal, alternativeCountry = ''): Promise<false> {
    return mutate(signal, async () => {
      try {
        await block();
      } catch {
        return blockFailed(state);
      }
      const nextRetryAt = dependencies.now() + retryDelayMs(state.retryAttempt, dependencies.random());
      dependencies.invalidateScopedCredential();
      await dependencies.writeState({
        ...state,
        activeServer: null,
        phase: 'retrying',
        retryAttempt: Math.min(state.retryAttempt + 1, RETRY_DELAYS_MS.length),
        nextRetryAt,
        consecutiveFailures: 0,
        lastFailureAt: 0,
        lastError: message,
        alternativeCountry,
      });
      await dependencies.showFailure().catch(() => undefined);
      await dependencies.scheduleRetry(nextRetryAt).catch(() => undefined);
      return false as const;
    });
  }

  async function finishConnection(state: ProxyFailoverState, selected: ProxyCandidate, signal: AbortSignal, remember: boolean): Promise<boolean> {
    const selecting = { ...state, activeServer: selected, phase: 'connecting' as const, lastError: '', alternativeCountry: '' };
    const prepared = await mutate(signal, async () => {
      if (state.activeServer?.id !== selected.id) dependencies.invalidateScopedCredential();
      if (state.phase === 'connected') await block();
      await dependencies.writeState(selecting);
      return true;
    }).catch(() => persistFailure(selecting, 'proxy_configuration_failed', signal));
    if (!prepared || signal.aborted) return false;

    const credential = await dependencies.getScopedCredential(selected.id).catch(() => null);
    if (!credential) return persistFailure(selecting, 'proxy_credential_unavailable', signal);

    return mutate(signal, async () => {
      await dependencies.updateProbeBypass([]);
      await dependencies.applyProxy({ scheme: 'https', host: selected.endpoint, port: selected.port });
      if (signal.aborted) return false;
      const connected: ProxyFailoverState = {
        ...selecting,
        phase: 'connected',
        retryAttempt: 0,
        nextRetryAt: 0,
        consecutiveFailures: 0,
        lastFailureAt: 0,
      };
      await dependencies.writeState(connected);
      if (remember) await dependencies.recordLocation?.(connected).catch(() => undefined);
      await Promise.allSettled([dependencies.cancelRetry(), dependencies.showConnected()]);
      return true;
    }).catch(() => persistFailure(selecting, 'proxy_configuration_failed', signal));
  }

  async function performRecovery(excludeServerId: string, signal: AbortSignal, restoring: boolean, remember: boolean): Promise<boolean> {
    const state = await mutate(signal, async () => {
      const current = await dependencies.readState();
      if (!current.enabled) return false;
      if (restoring && current.phase === 'retrying' && current.nextRetryAt > dependencies.now()) {
        try {
          await block();
        } catch {
          return blockFailed(current);
        }
        await dependencies.scheduleRetry(current.nextRetryAt).catch(() => undefined);
        return false;
      }
      if (!(restoring && current.phase === 'connected' && current.activeServer && dependencies.restoreConnected?.(current))) {
        await dependencies.writeState({ ...current, phase: 'connecting', lastError: '', alternativeCountry: '' });
      }
      return current;
    });
    if (!state || signal.aborted) return false;

    if (restoring && state.phase === 'connected' && state.activeServer) {
      if (dependencies.restoreConnected?.(state)) return true;
      return finishConnection(state, state.activeServer, signal, false);
    }

    let candidates: ProxyCandidate[];
    try {
      if (state.selectionMode === 'manual') {
        const manual = state.manualServerId ? await dependencies.getManualCandidate(state.manualServerId) : null;
        candidates = manual ? [manual] : [];
      } else {
        candidates = (await dependencies.listAutomaticCandidates(signal))
          .filter((candidate) => candidate.id !== excludeServerId);
      }
    } catch {
      return persistFailure(state, 'candidate_list_unavailable', signal);
    }

    let selected: ProxyCandidate | null;
    try {
      selected = await select(candidates, dependencies.probe, async (batch) => {
        await mutate(signal, () => block(batch));
      }, signal, state.selectionMode === 'automatic' ? state.preferredCountry : undefined);
    } catch {
      return persistFailure(state, 'proxy_configuration_failed', signal);
    }
    if (selected) return finishConnection(state, selected, signal, remember);
    if (state.selectionMode === 'automatic' && state.preferredCountry) {
      const alternative = candidates.reduce<ProxyCandidate | null>((best, candidate) => {
        const country = countryCode(candidate.country_code);
        return country && country !== state.preferredCountry && (!best || candidate.priority > best.priority)
          ? candidate
          : best;
      }, null);
      return persistFailure(state, 'preferred_country_unavailable', signal, countryCode(alternative?.country_code));
    }
    return persistFailure(state, 'no_reachable_proxy_server', signal);
  }

  function recover(excludeServerId = '', restoring = false, remember = false): Promise<boolean> {
    if (recovery) return recovery;
    const attempt = performRecovery(excludeServerId, controller.signal, restoring, remember).finally(() => {
      if (recovery === attempt) recovery = null;
    });
    recovery = attempt;
    return attempt;
  }

  function prepareConnection(signal: AbortSignal): Promise<boolean> {
    return mutate(signal, async () => {
      const state = await dependencies.readState();
      try {
        await block();
      } catch {
        return blockFailed(state);
      }
      await dependencies.cancelRetry().catch(() => undefined);
      await dependencies.writeState({ ...state, enabled: true, phase: 'connecting', lastError: '', alternativeCountry: '' });
      return true;
    });
  }

  async function connect(remember = false): Promise<boolean> {
    const signal = replaceIntent();
    return await prepareConnection(signal) && !signal.aborted && recover('', false, remember);
  }

  async function prepareStartup(mode: StartupMode): Promise<void> {
    const state = await dependencies.readState();
    if (mode === 'off' && state.enabled) await disconnect();
    if (mode === 'connect' && !state.enabled) await prepareConnection(replaceIntent());
  }

  async function disconnect(): Promise<void> {
    const signal = replaceIntent();
    dependencies.invalidateScopedCredential();
    await mutate(signal, async () => {
      const state = await dependencies.readState();
      await dependencies.cancelRetry();
      await dependencies.updateProbeBypass([]);
      await dependencies.resetProxy();
      await dependencies.writeState({
        ...state,
        enabled: false,
        phase: 'off',
        retryAttempt: 0,
        nextRetryAt: 0,
        consecutiveFailures: 0,
        lastFailureAt: 0,
        lastError: '',
        alternativeCountry: '',
      });
      await dependencies.showDisconnected().catch(() => undefined);
    });
  }

  async function noteProxyFailure(): Promise<boolean> {
    const signal = controller.signal;
    const exclude = await mutate(signal, async () => {
      const state = await dependencies.readState();
      if (!state.enabled || state.phase !== 'connected') return false;
      const now = dependencies.now();
      const failures = state.lastFailureAt > 0 && now - state.lastFailureAt <= FAILURE_WINDOW_MS
        ? state.consecutiveFailures + 1
        : 1;
      if (failures < FAILURE_THRESHOLD) {
        await dependencies.writeState({ ...state, consecutiveFailures: failures, lastFailureAt: now });
        return false;
      }
      try {
        await block();
      } catch {
        return blockFailed(state);
      }
      await dependencies.writeState({ ...state, phase: 'retrying', consecutiveFailures: 0, lastFailureAt: 0 });
      return state.selectionMode === 'automatic' ? state.activeServer?.id || '' : '';
    });
    return exclude !== false && !signal.aborted && recover(exclude);
  }

  async function setSelection(selectionMode: ProxySelectionMode, manualServerId = '', preferredCountry = '', remember = false): Promise<boolean> {
    if (selectionMode === 'manual' && !manualServerId) throw new Error('Manual server is required');
    const signal = replaceIntent();
    dependencies.invalidateScopedCredential();
    const next = await mutate(signal, async () => {
      const state = await dependencies.readState();
      const selectionChanged = state.selectionMode !== selectionMode || state.manualServerId !== manualServerId ||
        (state.preferredCountry || '') !== preferredCountry;
      const updated: ProxyFailoverState = {
        ...state,
        selectionMode,
        manualServerId: selectionMode === 'manual' ? manualServerId : '',
        preferredCountry,
        alternativeCountry: '',
        activeServer: selectionChanged ? null : state.activeServer,
        phase: state.enabled ? 'connecting' : 'off',
        consecutiveFailures: 0,
        lastFailureAt: 0,
        lastError: '',
      };
      if (updated.enabled) {
        try {
          await block();
        } catch {
          return blockFailed(updated);
        }
        await dependencies.cancelRetry().catch(() => undefined);
      }
      await dependencies.writeState(updated);
      return updated;
    });
    if (!next || signal.aborted) return false;
    return !next.enabled || recover('', false, remember);
  }

  return {
    connect, disconnect, noteProxyFailure, prepareStartup, recover, restore: () => recover('', true), setSelection,
    withState: <T>(task: (state: ProxyFailoverState) => Promise<T>) =>
      enqueue(async () => task(await dependencies.readState())),
  };
}
