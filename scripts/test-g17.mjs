import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { connect } from 'node:net';
import { createSocket } from 'node:dgram';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { CDP, startBrowser, until, listen, root, run } from './test-proxy.mjs';

assert.equal(process.env.G17_ISOLATED_NETWORK, '1', 'Use bash scripts/test-g17-isolated.sh to prepare an isolated test network');
const kind = process.argv[2] || 'firefox';
assert.ok(['chrome', 'firefox'].includes(kind));
const work = await mkdtemp(path.join(tmpdir(), `midori-g17-${kind}-`));
const output = process.env.G17_OUTPUT_DIR || work;
await mkdir(output, { recursive: true });
const results = [];
const passed = (name, details = {}) => { results.push({ name, status: 'passed', ...details }); console.log(`PASS ${kind}: ${name} ${JSON.stringify(details)}`); };
let running, browserClient, browserVersion;
let origin;
const proxySockets = new Set();
const log = openSync(path.join(work, 'browser.log'), 'w');
const control = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, data: req.url.endsWith('/servers') ? [] : { name: 'G17 fixture', email: 'g17@test.invalid' } }));
});
const stun = createSocket('udp4');
let stunRequests = 0;
stun.on('message', (message, remote) => {
    if (message.length < 20 || message.readUInt16BE(0) !== 1) return;
    stunRequests++;
    const response = Buffer.alloc(32);
    response.writeUInt16BE(0x0101, 0); response.writeUInt16BE(12, 2);
    message.copy(response, 4, 4, 20);
    response.writeUInt16BE(0x0020, 20); response.writeUInt16BE(8, 22);
    response[25] = 1; response.writeUInt16BE(remote.port ^ 0x2112, 26);
    response.writeUInt32BE((0xcb007107 ^ 0x2112a442) >>> 0, 28);
    stun.send(response, remote.port, remote.address);
});

try {
    const controlPort = await listen(control, '127.0.0.1');
    await new Promise((resolve) => stun.bind(0, '0.0.0.0', resolve));
    await run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=G17 fixture CA',
        '-addext','basicConstraints=critical,CA:TRUE','-keyout',path.join(work,'ca-key.pem'),'-out',path.join(work,'ca.pem')]);
    await run('openssl',['req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=192.0.2.2',
        '-keyout',path.join(work,'key.pem'),'-out',path.join(work,'request.pem')]);
    await writeFile(path.join(work,'extensions.cnf'),'basicConstraints=critical,CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:192.0.2.2,IP:127.0.0.1\n');
    await run('openssl',['x509','-req','-in',path.join(work,'request.pem'),'-CA',path.join(work,'ca.pem'),
        '-CAkey',path.join(work,'ca-key.pem'),'-CAcreateserial','-days','1','-extfile',path.join(work,'extensions.cnf'),'-out',path.join(work,'cert.pem')]);
    const publicKey = await run('openssl', ['x509', '-in', path.join(work, 'cert.pem'), '-pubkey', '-noout']);
    await writeFile(path.join(work, 'public.pem'), publicKey.stdout);
    const spki = await run('openssl', ['pkey', '-pubin', '-in', path.join(work, 'public.pem'), '-outform', 'DER'], { encoding: 'buffer' });
    await writeFile(path.join(work, 'spki.txt'), createHash('sha256').update(spki.stdout).digest('base64'));
    const controlUrl = `http://127.0.0.1:${controlPort}`;
    const build = await run(process.execPath, ['config/webpack.prod.js'], { cwd: root, maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, BROWSER: kind, APP_ENV: 'production', API_URL: controlUrl, ACCOUNT_URL: controlUrl,
            AUTHENTIK_ISSUER: `${controlUrl}/issuer/`, PUBLIC_BASE_URL: controlUrl, PROXY_TEST_OUTPUT_DIR: work } });
    await writeFile(path.join(work, 'build.log'), build.stdout + build.stderr);
    const extension = path.join(work, 'extension');
    const bridge = `
        window.apiCall = (object, method, details) => new Promise((resolve, reject) => object[method](details, value => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message)); else resolve(value);
        }));
        window.command = (type, patch) => new Promise((resolve, reject) => chrome.runtime.sendMessage({ type, patch }, response => {
            if (chrome.runtime.lastError || !response?.success) reject(new Error(chrome.runtime.lastError?.message || response?.error));
            else resolve(response.data);
        }));
        window.nativePrivacy = async () => ({
            rtc: await apiCall(chrome.privacy.network.webRTCIPHandlingPolicy, 'get', {}),
            prediction: await apiCall(chrome.privacy.network.networkPredictionEnabled, 'get', {}),
            ...(chrome.privacy.network.peerConnectionEnabled ? {peer:await apiCall(chrome.privacy.network.peerConnectionEnabled,'get',{})} : {}),
        });
        window.collectIce = async () => {
            const diagnostics = window.lastIceDiagnostics = {secureContext:isSecureContext,available:typeof RTCPeerConnection === 'function',errors:[]};
            if (!diagnostics.available) throw new Error('RTCPeerConnection unavailable on fixture website');
            const connection = new RTCPeerConnection({iceServers: [{urls: 'stun:192.0.2.2:${stun.address().port}'}]});
            connection.onicecandidateerror = event => diagnostics.errors.push({code:event.errorCode,text:event.errorText});
            const candidates = [];
            connection.onicecandidate = event => { if (event.candidate) candidates.push({type: event.candidate.type, protocol: event.candidate.protocol}); };
            connection.createDataChannel('g17');
            await connection.setLocalDescription(await connection.createOffer());
            await new Promise(resolve => {
                const timer = setTimeout(resolve, 8000);
                connection.onicegatheringstatechange = () => { if (connection.iceGatheringState === 'complete') {clearTimeout(timer); resolve();} };
            });
            diagnostics.hasDataChannel = connection.localDescription?.sdp.includes('m=application');
            diagnostics.gatheringState = connection.iceGatheringState;
            diagnostics.signalingState = connection.signalingState;
            connection.close(); return candidates;
        };
        window.seed = async () => {
            const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open('midori_vpn_keystore', 1);
                request.onupgradeneeded = () => request.result.createObjectStore('keys');
                request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
            });
            const candidate = await crypto.subtle.generateKey({name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
            const key = await new Promise((resolve, reject) => {
                const tx = db.transaction('keys','readwrite'); const store=tx.objectStore('keys');
                const request=store.get('token_encryption_key'); let selected=candidate;
                request.onsuccess=()=>{if(request.result) selected=request.result; else store.add(candidate,'token_encryption_key');};
                tx.oncomplete=()=>resolve(selected); tx.onabort=()=>reject(tx.error);
            }); db.close();
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const sealed = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode('g17-access-fixture'));
            const b64 = data => btoa(String.fromCharCode(...new Uint8Array(data)));
            await chrome.storage.local.set({access_token_enc:{iv:b64(iv),ciphertext:b64(sealed)}, token_expires_at:Date.now()+3600000});
        };
    `;
    origin = createHttpsServer({key:await readFile(path.join(work,'key.pem')),cert:await readFile(path.join(work,'cert.pem'))}, (_req,res)=>{
        res.setHeader('Content-Type','text/html'); res.setHeader('Cache-Control','no-store');
        res.end(`<!doctype html><meta charset="utf-8"><title>G17 WebRTC site fixture</title><script>${bridge}</script>`);
    });
    const originPort=await listen(origin,'192.0.2.2');
    const originUrl=`https://192.0.2.2:${originPort}/`;
    control.on('connect',(req,socket,head)=>{
        if (req.url!==`192.0.2.2:${originPort}`) {socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); return;}
        const upstream=connect(originPort,'192.0.2.2',()=>{
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length) upstream.write(head); socket.pipe(upstream); upstream.pipe(socket);
        });
        proxySockets.add(socket); proxySockets.add(upstream);
        for (const stream of [socket,upstream]) {stream.on('close',()=>proxySockets.delete(stream)); stream.on('error',()=>{socket.destroy();upstream.destroy();});}
    });
    await writeFile(path.join(extension, 'probe.html'), '<!doctype html><meta charset="utf-8"><script src="probe.js"></script>');
    await writeFile(path.join(extension, 'probe.js'), bridge);
    running = await startBrowser(kind, extension, work, log, { extensionControl: true, iceLoopback: true });
    let client = running.client;
    browserVersion = await client.eval('navigator.userAgent');
    console.log(`Browser: ${browserVersion}`);
    let guardHandle;
    let { probe, id } = running;
    if (kind === 'chrome') {
        const version = await fetch(`${running.base}/json/version`).then(response => response.json());
        browserClient = await CDP.open(version.webSocketDebuggerUrl);
    }
    const atProbe = async () => { await client.navigate(probe); await until(() => client.eval('typeof command === "function"'), 'probe'); };
    const command = async (name, patch) => { await atProbe(); return client.eval(`command(${JSON.stringify(name)},${JSON.stringify(patch)})`); };
    const atSite=async()=>{await client.navigate(originUrl); await until(()=>client.eval('typeof collectIce === "function"'),'WebRTC fixture website');};
    const reloadExtension = async () => {
        if (kind === 'chrome') {
            console.log(`${kind}: restarting browser; requesting shutdown`);
            const exited = new Promise(resolve => running.process.once('exit', resolve));
            await browserClient.send('Browser.close');
            console.log(`${kind}: browser acknowledged shutdown`);
            client.close(); browserClient.close();
            const timer = setTimeout(()=>running.process.kill('SIGTERM'),10000);
            await exited; clearTimeout(timer);
            console.log(`${kind}: previous browser exited; starting same profile`);
            running = await startBrowser(kind, extension, work, log, {extensionControl:true,iceLoopback:true});
            client = running.client; ({probe,id}=running);
            console.log(`${kind}: restarted profile ready`);
            const version = await fetch(`${running.base}/json/version`).then(response=>response.json());
            browserClient = await CDP.open(version.webSocketDebuggerUrl);
        } else {
            console.log(`${kind}: reloading addon from browser context`);
            await client.send('WebDriver:SwitchToWindow',{handle:guardHandle});
            await client.navigate('about:blank');
            await client.send('Marionette:SetContext',{value:'chrome'});
            await client.eval(`ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs').AddonManager.getAddonByID(${JSON.stringify(id)}).then(addon=>addon.reload()).then(()=>true)`);
            await client.send('Marionette:SetContext',{value:'content'});
            console.log(`${kind}: addon reloaded`);
        }
        await until(async () => {await atProbe(); return true;}, 'extension available after reload', 60000);
    };
    await atProbe();
    const manifest = await client.eval('chrome.runtime.getManifest()');
    if (kind === 'chrome') await client.eval('chrome.tabs.create({url:"about:blank",active:false})');
    else { const tab = await client.send('WebDriver:NewWindow',{type:'tab'}); guardHandle = tab.handle ?? tab.value?.handle; }

    assert.ok(manifest.permissions.includes('privacy') && manifest.permissions.includes('declarativeNetRequest'));
    assert.ok(!manifest.permissions.includes('nativeMessaging'));
    if (process.env.G17_PANEL_ONLY !== '1') {
    const baseline = await client.eval('nativePrivacy()');
    const applied = await command('updateBrowserSettings', { webRtcProtection: true, reducePrediction: true });
    assert.ok(applied.effective.webRtcProtection.applied && applied.effective.reducePrediction.applied, JSON.stringify(applied));
    const stored = await client.eval('chrome.storage.local.get("browser_settings")');
    assert.deepEqual(stored.browser_settings, { schemaVersion: 1, webRtcProtection: true, reducePrediction: true });
    await assert.rejects(client.eval('command("updateBrowserSettings",{unknown:true})'), /Invalid browser privacy/);
    await command('logout');
    assert.equal((await command('getBrowserSettings')).preferences.webRtcProtection, true);
    passed('privacy permissions, effective values, schema, invalid input and preferences after logout');

    await client.eval('apiCall(chrome.privacy.network.webRTCIPHandlingPolicy,"clear",{scope:"regular"})');
    assert.equal((await command('getBrowserSettings')).effective.webRtcProtection.applied, false);
    await reloadExtension();
    await until(async () => (await command('getBrowserSettings')).effective.webRtcProtection.applied, 'privacy reapplied after reload');
    passed('preferences restored and reapplied after extension/background reload');

    const competitor = path.join(work, 'competitor'); await mkdir(competitor);
    const competitorID = 'g17-conflict@test.invalid';
    await writeFile(path.join(competitor, 'manifest.json'), JSON.stringify({manifest_version:3,name:'G17 privacy conflict fixture',version:'1.0',permissions:['privacy'],
        ...(kind === 'firefox' ? {browser_specific_settings:{gecko:{id:competitorID}}} : {})}));
    await writeFile(path.join(competitor, 'probe.html'), '<!doctype html><script src="probe.js"></script>');
    await writeFile(path.join(competitor, 'probe.js'), bridge);
    let competitorUrl;
    if (kind === 'chrome') {
        const loaded = await browserClient.send('Extensions.loadUnpacked', {path:competitor});
        competitorUrl = `chrome-extension://${loaded.id}/probe.html`;
    } else {
        await client.send('Marionette:SetContext', {value:'chrome'});
        await client.send('Addon:Install', {path:competitor,temporary:true});
        competitorUrl = await client.eval(`WebExtensionPolicy.getByID(${JSON.stringify(competitorID)}).getURL('probe.html')`);
        await client.send('Marionette:SetContext', {value:'content'});
    }
    await client.navigate(competitorUrl); await until(() => client.eval('typeof apiCall === "function"'), 'competitor');
    await client.eval('apiCall(chrome.privacy.network.webRTCIPHandlingPolicy,"set",{value:"default",scope:"regular"})');
    const conflict = await command('updateBrowserSettings', {webRtcProtection:true});
    assert.equal(conflict.effective.webRtcProtection.levelOfControl, 'controlled_by_other_extensions', JSON.stringify(conflict));
    assert.equal(conflict.effective.webRtcProtection.applied, false);
    await command('updateBrowserSettings', {webRtcProtection:false});
    await client.navigate(competitorUrl);
    const kept = await client.eval('apiCall(chrome.privacy.network.webRTCIPHandlingPolicy,"get",{})');
    assert.equal(kept.levelOfControl, 'controlled_by_this_extension'); assert.equal(kept.value, 'default');
    await client.eval('apiCall(chrome.privacy.network.webRTCIPHandlingPolicy,"clear",{scope:"regular"})');
    await command('updateBrowserSettings', {webRtcProtection:false,reducePrediction:false});
    const released = await client.eval('nativePrivacy()');
    assert.equal(released.rtc.value, baseline.rtc.value); assert.equal(released.prediction.value, baseline.prediction.value);
    assert.notEqual(released.rtc.levelOfControl, 'controlled_by_this_extension');
    if (baseline.peer) {assert.equal(released.peer.value,baseline.peer.value); assert.notEqual(released.peer.levelOfControl,'controlled_by_this_extension');}
    passed('real conflict with another extension; release preserves its setting and restores original values');

    const blocked = await command('connectBrowser');
    assert.equal(blocked.blockingState, 'active');
    const rules = await client.eval('chrome.declarativeNetRequest.getDynamicRules()');
    assert.ok(rules.some(rule => rule.id === 72000 && rule.action.type === 'block'));
    await reloadExtension();
    await until(async () => (await command('getConnectionSnapshot')).blockingState === 'active', 'DNR after reload');
    assert.ok((await client.eval('chrome.declarativeNetRequest.getDynamicRules()')).some(rule => rule.id === 72000));
    await command('disconnectBrowser');
    assert.ok(!(await client.eval('chrome.declarativeNetRequest.getDynamicRules()')).some(rule => rule.id === 72000));
    passed('DNR persists through reload and explicit disconnect releases owned rules');

    }
    const togglePanelPrivacy = async (evaluate, enabled) => {
        for (const [index,key] of ['webRtcProtection','reducePrediction'].entries()) {
            const field = `document.querySelectorAll('#account-panel input[type=checkbox]')[${index}]`;
            await until(() => evaluate(`!!${field} && !${field}.disabled && ${field}.checked === ${!enabled}`), `panel preference ${key} loaded`);
            await evaluate(`(() => {${field}.click(); return true;})()`);
            await until(() => evaluate(`new Promise(resolve => chrome.runtime.sendMessage({type:'getBrowserSettings'}, response => {
                const settings=response?.data;
                resolve(response?.success && settings.preferences.${key} === ${enabled} && settings.effective.${key}.applied === ${enabled});
            }))`), `panel changes effective ${key}`);
            await until(() => evaluate(`!${field}.disabled && ${field}.checked === ${enabled}`), `panel preference ${key} settled`);
        }
    };
    await atProbe(); await client.eval('seed()');
    const panelPath = kind === 'chrome' ? manifest.side_panel.default_path : manifest.sidebar_action.default_panel;
    const panelDimensions = `({viewport:{width:innerWidth,height:innerHeight},body:{width:document.body.clientWidth,height:document.body.clientHeight},overflow:document.body.scrollWidth>innerWidth,brandingFits:document.querySelector('.vpn-logo').getBoundingClientRect().right < document.querySelector('.menu-btn').getBoundingClientRect().left})`;
    if (kind === 'chrome') {
        const windowId = await client.eval('chrome.windows.getCurrent().then(window => window.id)');
        await client.eval(`chrome.sidePanel.open({windowId:${windowId}})`);
        const target = await until(async () => (await fetch(`${running.base}/json/list`).then(response => response.json())).find(target => target.url.endsWith(`/${panelPath}`)), 'native Chrome side panel');
        const panel = await CDP.open(target.webSocketDebuggerUrl);
        await until(() => panel.eval('!!document.querySelector(".main-container")'), 'panel content');
        const dimensions = await panel.eval(panelDimensions);
        await writeFile(path.join(output, `${kind}-panel.png`), Buffer.from((await panel.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(dimensions.overflow,false); assert.equal(dimensions.brandingFits,true,'brand overlaps account button'); assert.ok(Math.abs(dimensions.body.height-dimensions.viewport.height)<=1,JSON.stringify(dimensions));
        await panel.eval(`(() => {document.querySelector('[aria-label="Account and Settings"]').click(); return true;})()`);
        await until(() => panel.eval('!!document.querySelector("#account-panel") && getComputedStyle(document.querySelector("#account-panel")).opacity === "1"'), 'privacy controls in panel');
        await togglePanelPrivacy(script => panel.eval(script), true);
        await writeFile(path.join(output,`${kind}-privacy.png`),Buffer.from((await panel.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.eval(`chrome.sidePanel.close({windowId:${windowId}})`); panel.close();
        await client.eval(`chrome.sidePanel.open({windowId:${windowId}})`);
        const reopenedTarget = await until(async () => (await fetch(`${running.base}/json/list`).then(response => response.json())).find(target => target.url.endsWith(`/${panelPath}`)), 'reopened Chrome side panel');
        const reopenedPanel = await CDP.open(reopenedTarget.webSocketDebuggerUrl);
        await until(() => reopenedPanel.eval('!!document.querySelector(".main-container")'), 'reopened Chrome panel content');
        await reopenedPanel.eval(`(() => {document.querySelector('[aria-label="Account and Settings"]').click(); return true;})()`);
        await togglePanelPrivacy(script => reopenedPanel.eval(script), false);
        reopenedPanel.close();
        passed('native Chrome panel sizing, effective privacy toggles, persisted controls, close and reopen', dimensions);
    } else {
        await client.send('Marionette:SetContext',{value:'chrome'});
        const sidebars = await client.eval('Array.from(SidebarController.sidebars,([id,item])=>({id,extensionId:item.extensionId,url:item.url}))');
        const sidebar = sidebars.find(item => item.extensionId === id || item.id.includes(id.replace(/[^a-z0-9_-]/gi,'_')));
        assert.ok(sidebar,'native extension sidebar registered');
        await client.eval(`SidebarController.show(${JSON.stringify(sidebar.id)}).then(()=>true)`);
        const panelEval=async(script)=>client.eval(`(() => {
            const walk=bc=>[bc,...Array.from(bc.children||[]).flatMap(walk)];
            const wrapper=SidebarController.browser ?? document.getElementById('sidebar');
            const embedded=wrapper?.contentDocument?.getElementById('webext-panels-browser');
            const context=embedded?.browsingContext ?? Array.from(document.querySelectorAll('browser')).flatMap(browser=>browser.browsingContext?walk(browser.browsingContext):[])
                .find(context=>(context.currentWindowGlobal?.documentURI?.spec??'').endsWith('/${panelPath}'));
            return context?context.currentWindowGlobal.getActor('MarionetteCommands').executeScript(${JSON.stringify(script)},[],{}):null;
        })()`);
        await until(()=>panelEval('return !!document.querySelector(".main-container")'),'native Firefox panel content');
        const dimensions=await panelEval(`return ${panelDimensions};`);
        assert.equal(dimensions.overflow,false); assert.equal(dimensions.brandingFits,true,'brand overlaps account button'); assert.ok(Math.abs(dimensions.body.height-dimensions.viewport.height)<=1,JSON.stringify(dimensions));
        await panelEval(`document.querySelector('[aria-label="Account and Settings"]').click(); return true;`);
        await until(()=>panelEval('return !!document.querySelector("#account-panel") && getComputedStyle(document.querySelector("#account-panel")).opacity === "1";'),'Firefox privacy controls in panel');
        await togglePanelPrivacy(script => panelEval(`return ${script};`), true);
        const screenshot=await client.send('WebDriver:TakeScreenshot',{full:true});
        await writeFile(path.join(output,`${kind}-panel.png`),Buffer.from(screenshot.value??screenshot,'base64'));
        await client.eval('(() => {SidebarController.hide(); return true;})()');
        await until(async()=>!await panelEval('return true;'),'sidebar closed');
        await client.eval(`SidebarController.show(${JSON.stringify(sidebar.id)}).then(()=>true)`);
        await until(()=>panelEval('return !!document.querySelector(".main-container");'),'Firefox sidebar reopened');
        await panelEval(`document.querySelector('[aria-label="Account and Settings"]').click(); return true;`);
        await togglePanelPrivacy(script => panelEval(`return ${script};`), false);
        passed('native Firefox panel sizing, effective privacy toggles, persisted controls, close and reopen', dimensions);
        await client.send('Marionette:SetContext',{value:'content'});
    }
    if (process.env.G17_PANEL_ONLY !== '1') {
    await atProbe(); await client.eval('seed()');
    const nativeBeforeIce = await client.eval('nativePrivacy()');
    await atSite(); const directBefore=stunRequests; const directCandidates=await client.eval('collectIce()');
    assert.ok(stunRequests>directBefore, 'Direct STUN baseline produced no traffic: '+JSON.stringify({candidates:directCandidates,nativePrivacy:nativeBeforeIce,diagnostics:await client.eval('lastIceDiagnostics')}));
    passed('WebRTC direct baseline without browser proxy',{stunRequests:stunRequests-directBefore,candidates:directCandidates});
    await atProbe();
    await client.eval(`chrome.storage.local.set({server:{active:{id:'g17-proxy',endpoint:'127.0.0.1',proxy_port:${controlPort},proxy_scheme:'http'}}})`);
    assert.equal((await command('connectBrowser')).configurationState, 'applied');
    await atSite();
    const before = stunRequests;
    const candidates = await client.eval('collectIce()');
    passed('WebRTC baseline with configured browser proxy', {stunRequests:stunRequests-before,candidates});
    const protection=await command('updateBrowserSettings', {webRtcProtection:true});
    assert.equal(protection.effective.webRtcProtection.applied,true,JSON.stringify(protection));
    await atSite();
    const protectedBefore = stunRequests;
    const protectedCandidates = await client.eval('collectIce()');
    assert.equal(stunRequests, protectedBefore, 'protected WebRTC emitted direct STUN UDP');
    passed('WebRTC emits no direct STUN with protection and proxy configured', {stunRequests:stunRequests-protectedBefore,candidates:protectedCandidates});
    await command('updateBrowserSettings',{webRtcProtection:false}); await command('disconnectBrowser'); await atSite();
    const restoredBefore=stunRequests; await client.eval('collectIce()');
    assert.ok(stunRequests>restoredBefore,'WebRTC did not recover after releasing own protection');
    passed('WebRTC restored after disabling own protection');
    await command('disconnectBrowser');
    await client.eval('chrome.storage.local.remove("server")');
    }
    if (kind === 'firefox') {
        results.push({name:'per-container proxy routes',status:'not_implemented',reason:'No contextualIdentities/cookies permissions, settings or routing implementation'});
        console.log('PENDING firefox: per-container proxy routes are not implemented');
    } else {
        results.push({name:'per-container proxy routes',status:'not_supported',reason:'Chromium has no Firefox contextualIdentities API'});
    }
} catch (error) {
    results.push({name:'failure',status:'failed',message:error.message});
    if (running?.process) console.error('Browser process:', running.process.exitCode, running.process.signalCode);
    console.error(error.stack);
    console.error((await readFile(path.join(work,'browser.log'),'utf8').catch(()=>'' )).slice(-8000));
    process.exitCode=1;
} finally {
    await writeFile(path.join(output,`${kind}-results.json`),JSON.stringify({kind,browserVersion,selection:process.env.G17_PANEL_ONLY==='1'?'panel':'all',results},null,2));
    browserClient?.close(); running?.client.close();
    if (running?.process && running.process.exitCode===null) running.process.kill('SIGTERM');
    for (const socket of proxySockets) socket.destroy();
    origin?.closeAllConnections(); origin?.close(); control.closeAllConnections(); control.close(); stun.close(); closeSync(log);
}
