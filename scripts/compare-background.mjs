import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import vm from 'node:vm';
import { resolve } from 'node:path';

const [reference, candidate] = process.argv.slice(2);
if (!reference || !candidate) throw new Error('Pass two Firefox build directories, reference first.');
const proxyCandidate = (index, probeNamespace) => ({
  id: 'edge-' + index, name: 'Edge ' + index, protocol: 'proxy', location: 'lab', country_code: 'DO',
  endpoint: 'proxy.example.test', port: 443, priority: 24 - index,
  probe_url: `https://edge-${index}.${probeNamespace}/.well-known/midorivpn/edge-health`,
  transports: [{ protocol: 'proxy', host: 'proxy.example.test', port: 443, enabled: true, health_status: 'healthy' }],
});
async function makeBundle(directory) {
  const manifest = JSON.parse(await readFile(resolve(directory, 'manifest.json'), 'utf8'));
  const probeNamespace = /https:\/\/\*\.([a-z0-9.-]+):\*/.exec(manifest.content_security_policy)?.[1] || 'example.test';
  const candidates = Array.from({ length: 24 }, (_, index) => proxyCandidate(index, probeNamespace));
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('lab')));
  const access_token_enc = { iv: Buffer.from(iv).toString('base64'), ciphertext: Buffer.from(encrypted).toString('base64') };
  const storage = { access_token_enc, refresh_token_enc: access_token_enc, token_expires_at: Date.now() + 3_600_000, midori_auth_session_v1: 'fixture' };
  const metrics = {};
  const trace = (key) => metrics[key] = (metrics[key] || 0) + 1;
  const reset = () => { for (const key of Object.keys(metrics)) delete metrics[key]; };
  class Event {
    listeners = [];
    addListener(listener) { this.listeners.push(listener); }
    emit(...args) { return this.listeners.map((listener) => listener(...args)); }
  }
  const storageChanged = new Event();
  const runtime = {
    id: 'fixture', onMessageExternal: new Event(), onMessage: new Event(),
    onStartup: new Event(), onInstalled: new Event(), lastError: undefined,
  };
  const routeEvent = new Event();
  const alarms = new Map();
  const shared = {
    runtime,
    proxy: { onRequest: routeEvent, onError: new Event() },
    webRequest: { onAuthRequired: new Event() },
    webNavigation: { onCommitted: new Event() },
    tabs: { onUpdated: new Event() },
    browserAction: { setIcon: (_data, reply) => reply?.(), setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    storage: {
      local: {
        get(keys, reply) {
          trace('reads');
          const result = Object.fromEntries(keys.filter((key) => key in storage).map((key) => [key, structuredClone(storage[key])]));
          if (reply) queueMicrotask(() => reply(result));
          return Promise.resolve(result);
        },
        set(update, reply) {
          trace('writes');
          const changes = Object.fromEntries(Object.entries(update)
            .filter(([key, value]) => JSON.stringify(storage[key]) !== JSON.stringify(value))
            .map(([key, value]) => [key, { oldValue: storage[key], newValue: value }]));
          Object.assign(storage, structuredClone(update));
          queueMicrotask(() => { reply?.(); storageChanged.emit(changes, 'local'); });
          return Promise.resolve();
        },
        remove(_keys, reply) { reply?.(); return Promise.resolve(); },
      },
      session: { get: async () => ({}), set: async () => {} },
      onChanged: storageChanged,
    },
    permissions: {
      contains(_permission, reply) { trace('permissions'); queueMicrotask(() => reply(true)); },
      onAdded: new Event(), onRemoved: new Event(),
    },
    alarms: {
      onAlarm: new Event(),
      create(name, options) { alarms.set(name, options); },
      clear: async (name) => alarms.delete(name),
    },
  };
  const db = {
    close() {},
    transaction() {
      const transaction = { objectStore: () => ({ get: () => {
        const query = { result: key };
        queueMicrotask(() => { query.onsuccess?.(); transaction.oncomplete?.(); });
        return query;
      } }) };
      return transaction;
    },
  };
  const indexedDB = { open() {
    const query = { result: db };
    queueMicrotask(() => query.onsuccess?.());
    return query;
  } };
  const fixtureFetch = async (input, options) => {
    const path = new URL(input).pathname;
    if (options?.method === 'HEAD') {
      trace('probes');
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/candidates')) {
      trace('candidates');
      return Response.json({ ok: true, data: candidates });
    }
    if (path.endsWith('/servers')) {
      trace('catalog');
      await sleep(20);
      return Response.json({ ok: true, data: candidates });
    }
    if (path.endsWith('/proxy-credentials')) {
      trace('credentials');
      return Response.json({ ok: true, data: {
        proxy_token: 'scope',
        expires_in: 900,
        proxy_endpoint: { server_id: JSON.parse(options.body).server_id },
      } });
    }
    throw new Error('Unexpected fixture path ' + path);
  };
  const context = vm.createContext({
    Set, Map, TextEncoder, TextDecoder, URL, AbortController, Response, crypto, indexedDB,
    fetch: fixtureFetch, performance, setTimeout, clearTimeout, btoa, atob,
    chrome: shared, browser: shared, console, process: undefined,
  });
  vm.runInContext(await readFile(resolve(directory, 'background.js'), 'utf8'), context);
  storageChanged.emit({ access_token_enc: { newValue: access_token_enc } }, 'local');
  const command = (type, data = {}) => new Promise((resolve, reject) => {
    runtime.onMessage.emit({ type, ...data }, { id: 'fixture' }, (result) =>
      result.success ? resolve(result.data) : reject(new Error(result.error)));
  });
  const nav = async (count) => {
    const results = await Promise.all(Array.from({ length: count }, (_, index) =>
      routeEvent.emit({ url: 'https://lab.example.test/resource-' + index })[0]));
    if (!results.every((result) => result.password === 'scope')) throw new Error('Fixture route not protected');
  };
  await sleep(50);
  return { command, nav, reset, metrics, alarms };
}

for (const [variant, directory] of Object.entries({ reference, candidate })) {
  const { command, nav, reset, metrics, alarms } = await makeBundle(directory);
  const state = await command('connectProxy');
  if (state.phase !== 'connected') throw new Error('Fixture connection failed');
  const results = { connect: { ...metrics } };
  reset();
  await nav(1);
  results.firstRequest = { ...metrics };
  for (const count of [1, 100]) {
    reset();
    await nav(count);
    results['warm-' + count] = { ...metrics };
  }
  reset();
  await Promise.all([command('loadServers'), command('loadServers')]);
  results.viewsCold = { ...metrics };
  reset();
  await Promise.all([command('loadServers'), command('loadServers')]);
  results.viewsWarm = { ...metrics };
  reset();
  await command('loadServers', { forceRefresh: true });
  results.refresh = { ...metrics };
  reset();
  await sleep(250);
  results.idle = { ...metrics, alarms: Object.fromEntries(alarms) };
  process.stdout.write(JSON.stringify({ variant, results }, null, 2) + '\n');
}
