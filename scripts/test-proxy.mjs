import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { connect, createServer as netServer } from 'node:net';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = promisify(execFile);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        const result = await check().catch(() => null);
        if (result) return result;
        await delay(100);
    }
    throw new Error(`Timed out: ${label}`);
}
const listen = (server) => new Promise((resolve) => server.listen(0, '0.0.0.0', () => resolve(server.address().port)));

class CDP {
    constructor(ws) {
        this.ws = ws;
        this.sequence = 0;
        this.pending = new Map();
        ws.addEventListener('message', ({ data }) => {
            const message = JSON.parse(data);
            if (!message.id) return;
            const entry = this.pending.get(message.id);
            this.pending.delete(message.id);
            if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
            else entry.resolve(message.result);
        });
    }
    static async open(url) {
        const ws = new WebSocket(url);
        await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
        return new CDP(ws);
    }
    send(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = ++this.sequence;
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }
    async eval(expression) {
        const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
        if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
        return result.result.value;
    }
    async navigate(url) {
        const result = await this.send('Page.navigate', { url, transitionType: 'typed' });
        if (result.errorText) throw new Error(result.errorText);
        await until(async () => await this.eval('document.readyState === "complete"'), 'Chrome navigation');
        await delay(100);
    }
    close() { this.ws.close(); }
}

class Marionette {
    constructor(socket) {
        this.socket = socket;
        this.sequence = 0;
        this.pending = new Map();
        this.buffer = Buffer.alloc(0);
        this.ready = new Promise((resolve) => { this.greeted = resolve; });
        socket.setTimeout(30000, () => socket.destroy(new Error('Marionette command timeout')));
        const rejectPending = (error) => { for (const entry of this.pending.values()) entry.reject(error); this.pending.clear(); };
        socket.on('error', rejectPending);
        socket.on('close', () => rejectPending(new Error('Marionette disconnected')));
        socket.on('data', (chunk) => {
            this.buffer = Buffer.concat([this.buffer, chunk]);
            while (true) {
                const colon = this.buffer.indexOf(58);
                if (colon < 0) break;
                const length = Number(this.buffer.subarray(0, colon).toString());
                if (this.buffer.length < colon + 1 + length) break;
                const response = JSON.parse(this.buffer.subarray(colon + 1, colon + 1 + length));
                this.buffer = this.buffer.subarray(colon + 1 + length);
                if (!Array.isArray(response)) { this.greeted(); continue; }
                const entry = this.pending.get(response[1]);
                this.pending.delete(response[1]);
                if (response[2]) entry.reject(new Error(JSON.stringify(response[2])));
                else entry.resolve(response[3]);
            }
        });
    }
    send(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = ++this.sequence;
            this.pending.set(id, { resolve, reject });
            const data = JSON.stringify([0, id, method, params]);
            this.socket.write(`${Buffer.byteLength(data)}:${data}`);
        });
    }
    async eval(expression) {
        const response = await this.send('WebDriver:ExecuteAsyncScript', {
            script: `const done = arguments[arguments.length - 1]; Promise.resolve(${expression}).then(value => done({result: value}), error => done({error: error.message}));`,
            args: [], newSandbox: false,
        });
        const value = response.value ?? response;
        if (value.error) throw new Error(value.error);
        return value.result;
    }
    async navigate(url) {
        try { await this.send('WebDriver:Navigate', { url }); } catch (error) {
            if (!error.message.includes('blockedByPolicy') && !error.message.includes('about:neterror')) throw error;
        }
        await delay(100);
    }
    close() { this.socket.destroy(); }
}

async function startBrowser(kind, extension, work, log) {
    const profile = path.join(work, 'profile');
    await mkdir(profile);
    if (kind === 'chrome') {
        const process = spawn('chromium', ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-background-networking',
            '--ignore-certificate-errors', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
            `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, 'about:blank'], { stdio: ['ignore', log, log] });
        const active = await until(async () => (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'), 'Chrome debug port');
        const base = `http://127.0.0.1:${active[0]}`;
        const targets = () => fetch(`${base}/json/list`).then((res) => res.json());
        const id = createHash('sha256').update(extension).digest('hex').slice(0, 32).replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
        const worker = await until(async () => (await targets()).find((target) => target.type === 'service_worker' && target.url.startsWith(`chrome-extension://${id}/`)), 'MidoriVPN extension worker');
        const target = (await targets()).find((candidate) => candidate.type === 'page');
        const client = await CDP.open(target.webSocketDebuggerUrl);
        return { process, client, probe: new URL('probe.html', worker.url).href };
    }
    const temporaryPort = netServer();
    const port = await listen(temporaryPort);
    await new Promise((resolve) => temporaryPort.close(resolve));
    const prefs = {
        'marionette.port': port, 'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false,
        'browser.startup.homepage_override.mstone': 'ignore', 'browser.startup.homepage': 'about:blank',
        'browser.newtabpage.enabled': false, 'datareporting.policy.dataSubmissionEnabled': false,
        'toolkit.telemetry.reportingpolicy.firstRun': false, 'network.proxy.no_proxies_on': '',
    };
    await writeFile(path.join(profile, 'user.js'), Object.entries(prefs).map(([key, value]) => `user_pref(${JSON.stringify(key)}, ${JSON.stringify(value)});`).join('\n'));
    const process = spawn(kind === 'midori' ? 'midori' : 'firefox', ['--headless', '--no-remote', '--profile', profile, '--marionette', '--remote-allow-system-access', 'about:blank'], {
        env: { ...globalThis.process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' }, stdio: ['ignore', log, log],
    });
    const socket = await until(() => new Promise((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () => resolve(socket));
        socket.once('error', reject);
    }), 'Firefox Marionette');
    const client = new Marionette(socket);
    await client.ready;
    await client.send('WebDriver:NewSession', { acceptInsecureCerts: true });
    await client.send('WebDriver:SetTimeouts', { pageLoad: 10000, script: 10000 });
    await client.send('Marionette:SetContext', { value: 'chrome' });
    await client.send('Addon:Install', { path: extension, temporary: true });
    const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json')));
    const id = manifest.browser_specific_settings.gecko.id;
    await client.eval(`ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs').ExtensionPermissions.add(${JSON.stringify(id)}, {permissions: [], origins: ['<all_urls>']})`);
    const probe = await client.eval(`WebExtensionPolicy.getByID(${JSON.stringify(id)}).getURL('probe.html')`);
    await client.send('Marionette:SetContext', { value: 'content' });
    return { process, client, probe };
}

async function test(kind) {
    const work = await mkdtemp(path.join(tmpdir(), `midori-proxy-${kind}-`));
    console.log(`${kind}: fixtures and browser logs: ${work}`);
    const sockets = new Set();
    const tunneledPorts = new Set();
    const hits = new Map();
    let rejectCredentials = false;
    let proxyOffline = false;
    let challenges = 0;
    let authenticated = 0;
    let running;
    const targetHost = Object.values(networkInterfaces()).flat().find((address) => address?.family === 'IPv4' && !address.internal)?.address;
    assert.ok(targetHost, 'A local IPv4 interface is required for the destination fixture');
    const log = openSync(path.join(work, 'browser.log'), 'w');
    const control = httpServer((_req, res) => { res.writeHead(404); res.end(); });
    const proxy = httpServer((_req, res) => { res.writeHead(405); res.end(); });
    const target = httpsServer();
    try {
        await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${targetHost}`,
            '-addext', `subjectAltName=IP:${targetHost}`, '-keyout', path.join(work, 'key.pem'), '-out', path.join(work, 'cert.pem')]);
        target.setSecureContext({ key: await readFile(path.join(work, 'key.pem')), cert: await readFile(path.join(work, 'cert.pem')) });
        target.on('request', (req, res) => {
            const viaProxy = tunneledPorts.has(req.socket.remotePort);
            hits.set(req.url, { viaProxy });
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
            res.end(JSON.stringify({ viaProxy }));
        });
        proxy.on('connect', (req, socket, head) => {
            sockets.add(socket); socket.on('close', () => sockets.delete(socket));
            if (proxyOffline) { socket.destroy(); return; }
            const expected = `Basic ${Buffer.from('midorivpn:fixture-token').toString('base64')}`;
            if (rejectCredentials || req.headers['proxy-authorization'] !== expected) {
                challenges++;
                socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="midori-fixture"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
                return;
            }
            authenticated++;
            const upstream = connect(target.address().port, targetHost, () => {
                tunneledPorts.add(upstream.localPort);
                socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
                if (head.length) upstream.write(head);
                socket.pipe(upstream); upstream.pipe(socket);
            });
            sockets.add(upstream); upstream.on('close', () => sockets.delete(upstream));
            upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy());
        });
        const controlPort = await listen(control);
        const proxyPort = await listen(proxy);
        const targetPort = await listen(target);
        const controlUrl = `http://127.0.0.1:${controlPort}`;
        const build = await run(globalThis.process.execPath, ['config/webpack.prod.js'], { cwd: root, maxBuffer: 8 * 1024 * 1024,
            env: { ...globalThis.process.env, BROWSER: kind === 'chrome' ? 'chrome' : 'firefox', APP_ENV: 'production',
                API_URL: controlUrl, ACCOUNT_URL: controlUrl, AUTHENTIK_ISSUER: `${controlUrl}/issuer/`, PUBLIC_BASE_URL: controlUrl,
                PROXY_TEST_OUTPUT_DIR: work } });
        await writeFile(path.join(work, 'build.log'), build.stdout + build.stderr);
        const extension = path.join(work, 'extension');
        await writeFile(path.join(extension, 'probe.html'), '<!doctype html><html><head><meta charset="utf-8"></head><body>Proxy integration probe<script src="probe.js"></script></body></html>');
        await writeFile(path.join(extension, 'probe.js'), `
            window.command = type => new Promise((resolve, reject) => chrome.runtime.sendMessage({type}, response => {
                if (chrome.runtime.lastError || !response?.success) reject(new Error(chrome.runtime.lastError?.message || response?.error));
                else resolve(response.data);
            }));
            window.seed = () => chrome.storage.local.set({ access_token: 'fixture-token', token_expires_at: Date.now() + 3600000,
                server: {active: {id: 'fixture', endpoint: '127.0.0.1', proxy_port: ${proxyPort}, proxy_scheme: 'http'}} });
            window.expire = () => chrome.storage.local.set({token_expires_at: Date.now() + 1500});
        `);
        running = await startBrowser(kind, extension, work, log);
        console.log(`${kind}: browser started; testing background commands and network requests`);
        const { client, probe } = running;
        const atProbe = async () => { await client.navigate(probe); await until(() => client.eval('typeof window.command === "function"'), 'probe page'); };
        const command = async (type) => { await atProbe(); return client.eval(`window.command(${JSON.stringify(type)})`); };
        const visit = async (name, allowed, viaProxy) => {
            const pathname = `/check-${name}`;
            try { await client.navigate(`https://${targetHost}:${targetPort}${pathname}`); } catch (error) {
                if (allowed) throw error;
            }
            if (allowed) await until(async () => hits.has(pathname), `target ${name}`);
            else await delay(300);
            assert.equal(hits.has(pathname), allowed, `${kind}: unexpected target access: ${name}`);
            if (allowed) assert.equal(hits.get(pathname).viaProxy, viaProxy, `${kind}: wrong route: ${name}`);
        };
        await atProbe(); await client.eval('window.seed()');
        await visit('off', true, false);
        console.log(`${kind}: direct baseline passed`);
        await atProbe();
        await client.eval('(() => { window.command("connectBrowser").catch(() => {}); return true; })()');
        await client.navigate('about:blank');
        await atProbe();
        const connected = await until(async () => {
            const snapshot = await client.eval('window.command("getConnectionSnapshot")');
            return snapshot.configurationState !== 'applying' ? snapshot : null;
        }, 'background connection after initiator closes');
        assert.equal(connected.configurationState, 'applied', JSON.stringify(connected));
        assert.equal(connected.blockingState, 'inactive');
        await visit('connected', true, true);
        console.log(`${kind}: authenticated proxy route passed`);
        assert.ok(challenges > 0 && authenticated > 0, 'No authenticated 407 exchange observed');
        proxyOffline = true;
        for (const socket of sockets) socket.destroy();
        await visit('proxy-down', false);
        proxyOffline = false;
        await visit('recovered', true, true);
        await atProbe(); await client.eval('window.expire()');
        const expired = await until(async () => {
            const snapshot = await client.eval('window.command("getConnectionSnapshot")');
            return snapshot.failureReason === 'auth_required' && snapshot.blockingState === 'active' ? snapshot : null;
        }, 'session blocking', 45000);
        assert.equal(expired.desiredState, 'on');
        await visit('expired', false);
        await atProbe(); await client.eval('window.seed()');
        await command('connectBrowser');
        rejectCredentials = true;
        for (const socket of sockets) socket.destroy();
        await visit('bad-credentials', false);
        rejectCredentials = false;
        const disconnected = await command('disconnectBrowser');
        assert.equal(disconnected.desiredState, 'off');
        assert.equal(disconnected.blockingState, 'inactive');
        await visit('explicit-off', true, false);
        console.log(`PASS ${kind}: real 407 authentication, proxy failure/recovery, expired session stays on and blocked, credential rejection, explicit release`);
    } finally {
        running?.client.close();
        if (running?.process && running.process.exitCode === null) running.process.kill('SIGTERM');
        for (const socket of sockets) socket.destroy();
        control.closeAllConnections(); target.closeAllConnections(); proxy.closeAllConnections();
        control.close(); target.close(); proxy.close();
        closeSync(log);
    }
}

const choice = globalThis.process.argv[2] || 'firefox';
assert.ok(['firefox', 'chrome', 'midori'].includes(choice), 'Usage: node scripts/test-proxy.mjs [firefox|chrome|midori]');
await test(choice);
