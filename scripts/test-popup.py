import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time


class Marionette:
    def __init__(self, port, process):
        deadline = time.monotonic() + 25
        while True:
            try:
                self.socket = socket.create_connection(('127.0.0.1', port), timeout=1)
                break
            except OSError:
                if process.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError('The test browser did not start; inspect browser.log')
                time.sleep(.1)
        self.socket.settimeout(30)
        self.stream = self.socket.makefile('rb')
        self.sequence = 0
        self.receive()
        print('Connected to Marionette', flush=True)
        self.command('WebDriver:NewSession', {'pageLoadStrategy': 'none'})
        self.command('Marionette:SetContext', {'value': 'chrome'})

    def receive(self):
        prefix = bytearray()
        while True:
            char = self.stream.read(1)
            if char == b':':
                break
            if not char:
                raise RuntimeError('The test browser disconnected')
            prefix.extend(char)
        return json.loads(self.stream.read(int(prefix)))

    def command(self, name, parameters):
        self.sequence += 1
        payload = json.dumps([0, self.sequence, name, parameters]).encode()
        self.socket.sendall(str(len(payload)).encode() + b':' + payload)
        response = self.receive()
        if response[1] != self.sequence or response[2]:
            raise RuntimeError(f'{name}: {response[2]}')
        return response[3]

    def script(self, script, args=None):
        result = self.command('WebDriver:ExecuteScript', {
            'script': script, 'args': args or [], 'newSandbox': False,
        })
        return result.get('value', result) if isinstance(result, dict) else result

    def popup_script(self, script):
        actor_script = '''
            const done = arguments[arguments.length - 1];
            const browser = [...document.querySelectorAll('panel browser')].find(element =>
                element.currentURI?.spec?.endsWith('/popup.html'));
            const actor = browser.browsingContext.currentWindowGlobal.getActor('MarionetteCommands');
            actor.executeScript(arguments[0], [], {}).then(done, error => done({ error: error.message }));
        '''
        result = self.command('WebDriver:ExecuteAsyncScript', {'script': actor_script, 'args': [script], 'newSandbox': False})
        return result.get('value', result) if isinstance(result, dict) else result

    def popup_content(self):
        return self.popup_script('''
                const page = document.querySelector('.home-container, .main-container');
                if (!page || document.querySelector('.screen-enter-active, .screen-leave-active')) return null;
                const status = document.querySelector('.status-pill')?.textContent.trim();
                if (status === 'Checking status…') return null;
                return { text: page.innerText, width: document.body.clientWidth,
                    height: document.body.clientHeight, overflow: document.body.scrollWidth > document.body.clientWidth,
                    status, verified: !!document.querySelector('.container-control.connected'),
                    requested: document.querySelector('.btn-control')?.getAttribute('aria-pressed') === 'true' };
        ''')


def wait_for(check, label, timeout=12):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(.1)
    raise AssertionError(f'Timed out waiting for {label}')


def check_popup(client, extension_id, state, output, display_id):
    button_id = extension_id.replace('@', '_').replace('.', '_') + '-browser-action'
    client.script('''
        let CustomizableUI;
        try {
            ({ CustomizableUI } = ChromeUtils.importESModule('moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs'));
        } catch {
            ({ CustomizableUI } = ChromeUtils.importESModule('resource:///modules/CustomizableUI.sys.mjs'));
        }
        CustomizableUI.addWidgetToArea(arguments[0], CustomizableUI.AREA_NAVBAR);
    ''', [button_id])
    button = wait_for(lambda: client.script('return !!document.getElementById(arguments[0]);', [button_id]), 'toolbar action')
    assert button
    client.script('''
        const button = document.getElementById(arguments[0]).querySelector('.unified-extensions-item-action-button');
        button.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, view: window }));
        button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0 }));
    ''', [button_id])
    time.sleep(.25)
    client.script('''
        document.getElementById(arguments[0]).querySelector('.unified-extensions-item-action-button').click();
    ''', [button_id])
    panel_script = '''
        const browser = [...document.querySelectorAll('panel browser')].find(element =>
            element.currentURI?.spec?.endsWith('/popup.html'));
        if (!browser) return null;
        const rect = browser.getBoundingClientRect();
        return { width: rect.width, height: rect.height, open: browser.closest('panel').state,
            url: browser.currentURI.spec, id: browser.id };
    '''
    panel = wait_for(lambda: client.script(panel_script), 'native extension popup')
    def rendered_content():
        content = client.popup_content()
        if state.startswith('signed-in-catalog') and 'Virtual location' not in (content or {}).get('text', ''):
            return None
        return content

    content = wait_for(rendered_content, 'rendered popup content')
    assert 'error' not in content, content
    panel = client.script(panel_script)
    if state.startswith('signed-in-catalog'):
        assert client.popup_script("document.querySelector('.selector-btn').click(); return true;")
        options = wait_for(lambda: client.popup_script('''
            const menu = document.querySelector('.selector-menu');
            if (!menu || getComputedStyle(menu).opacity !== '1' ||
                getComputedStyle(menu.closest('.location-section')).opacity !== '1') return null;
            const options = [...menu.querySelectorAll('[role="option"]')];
            if (!options.length) return null;
            return options.map(option => ({
                label: option.querySelector('.item-label').textContent,
                flag: option.querySelector('.item-flag').textContent,
                selected: option.getAttribute('aria-selected') === 'true',
            }));
        '''), 'proxy candidates in the location selector')
        assert options == [
            {'label': 'Madrid · España', 'flag': '\U0001F1EA\U0001F1F8', 'selected': True},
            {'label': 'Warsaw · Poland', 'flag': '\U0001F1F5\U0001F1F1', 'selected': False},
        ], options
        trigger = client.popup_script("return document.querySelector('.selector-btn').innerText;")
        assert ' '.join(trigger.split()) == '\U0001F1EA\U0001F1F8 Madrid · España', trigger
        selector_text = client.popup_script("return document.querySelector('.selector').innerText;")
        assert '.proxy.test' not in selector_text, selector_text
        content['locations'] = options
    print(json.dumps({'state': state, 'nativePopup': panel, 'content': content}), flush=True)
    if shutil.which('import'):
        subprocess.run(['import', '-display', f':{display_id}', '-window', 'root', str(output / f'{state}.png')], timeout=10, check=True)
    assert panel['open'] == 'open', panel
    assert 359 <= panel['width'] <= 361, f"Popup width collapsed: {panel}"
    assert 559 <= panel['height'] <= 561, f"Unexpected popup height: {panel}"
    assert not content['overflow'], content
    assert ('Virtual location' if state.startswith('signed-in') else 'Continue with Astian') in content['text'], content
    if state.startswith('signed-in'):
        verified = state.startswith('signed-in-verified')
        unverified = any(label in state for label in ['configured', 'expired', 'legacy'])
        assert content['verified'] == verified, content
        assert content['status'] == ('Exit verified' if verified else 'Not verified' if unverified else 'Not connected'), content
        assert content['requested'] == (verified or unverified), content
    client.script("[...document.querySelectorAll('panel')].filter(panel => panel.state === 'open').forEach(panel => panel.hidePopup());")


def main():
    parser = argparse.ArgumentParser(description='Check actual toolbar popup sizing in an isolated Firefox profile. Requires Firefox and Xvfb on Linux.')
    parser.add_argument('--binary', default=os.environ.get('FIREFOX_BIN', 'firefox'))
    parser.add_argument('--source', type=Path, default=Path(__file__).resolve().parents[1] / 'dist')
    parser.add_argument('--output', type=Path, default=Path('/tmp/midorivpn-popup-regression'))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    assert (args.source / 'popup.html').is_file(), 'Build the extension before running this test'
    browser = None
    display = None
    display_id = None
    with tempfile.TemporaryDirectory(prefix='midori-popup-test-') as directory:
        work = Path(directory)
        profile = work / 'profile'
        profile.mkdir()
        with socket.socket() as available:
            available.bind(('127.0.0.1', 0))
            port = available.getsockname()[1]
        preferences = {
            'marionette.port': port,
            'remote.log.level': 'Trace',
            'browser.shell.checkDefaultBrowser': False,
            'browser.startup.homepage_override.mstone': 'ignore',
            'browser.startup.homepage': 'about:blank',
            'browser.aboutwelcome.enabled': False,
            'browser.newtabpage.enabled': False,
            'browser.sessionstore.resume_from_crash': False,
            'datareporting.policy.dataSubmissionEnabled': False,
            'datareporting.policy.dataSubmissionPolicyBypassNotification': True,
            'toolkit.telemetry.reportingpolicy.firstRun': False,
        }
        (profile / 'user.js').write_text('\n'.join(f'user_pref({json.dumps(key)}, {json.dumps(value)});' for key, value in preferences.items()))
        with (args.output / 'browser.log').open('w') as log:
            try:
                display = subprocess.Popen(['Xvfb', '-displayfd', '1', '-screen', '0', '1280x900x24', '-nolisten', 'tcp'], stdout=subprocess.PIPE, stderr=log, text=True)
                display_id = display.stdout.readline().strip()
                assert display_id, 'Xvfb did not start'
                env = {**os.environ, 'DISPLAY': f':{display_id}', 'MOZ_ENABLE_WAYLAND': '0', 'MOZ_REMOTE_ALLOW_SYSTEM_ACCESS': '1'}
                browser = subprocess.Popen([args.binary, '--no-remote', '--profile', str(profile), '--marionette', '--remote-allow-system-access', 'about:blank'], env=env, stdout=log, stderr=log)
                client = Marionette(port, browser)
                for state in ['signed-out', 'signed-in', 'signed-in-legacy', 'signed-in-configured', 'signed-in-verified', 'signed-in-expired', 'signed-in-catalog']:
                    extension = work / state
                    shutil.copytree(args.source, extension)
                    manifest = json.loads((extension / 'manifest.json').read_text())
                    extension_id = f'midori-popup-{state}@test.invalid'
                    manifest['name'] = f'MidoriVPN popup test {state}'
                    if state == 'signed-in-catalog':
                        manifest['background']['scripts'] = ['popup-fixture.js']
                    else:
                        manifest['background'] = {'scripts': ['popup-fixture.js']}
                        manifest['permissions'] = ['storage']
                        manifest['host_permissions'] = []
                    manifest['browser_specific_settings']['gecko']['id'] = extension_id
                    (extension / 'manifest.json').write_text(json.dumps(manifest))
                    configured = state not in ['signed-out', 'signed-in', 'signed-in-catalog']
                    now = int(time.time() * 1000)
                    snapshot = {
                        'schemaVersion': 1, 'desiredState': 'on' if configured else 'off',
                        'configurationState': 'applied' if configured else 'not_applied',
                        'effectiveServerId': 'test-es' if configured else None,
                        'appliedProxy': {'host': '192.0.2.10', 'port': 443, 'scheme': 'https'} if configured else None,
                        'configurationId': 'fixture-application' if configured else None,
                        'appliedAt': now - 5000 if configured else None,
                        'verification': {
                            'status': 'verified' if state in ['signed-in-verified', 'signed-in-expired'] else 'unverified',
                            'configurationId': 'fixture-application', 'checkedAt': now - 4000,
                            'expiresAt': now - 1000 if state == 'signed-in-expired' else now + 45000,
                        },
                        'failureReason': None, 'updatedAt': now,
                    }
                    if state == 'signed-in-legacy':
                        snapshot = {'state': True}
                    fixture = f'const snapshot = {json.dumps(snapshot)};' + '''
                    const server = { id: 'test-es', name: 'Madrid · España', country_code: 'ES', endpoint: '192.0.2.10:443', proxy_port: 443, supports_proxy: true };
                    '''
                    if state == 'signed-in-catalog':
                        fixture += '''
                        globalThis.fetch = async (url, options) => {
                            const route = new URL(url);
                            if (route.pathname !== '/api/v1/control/servers/candidates' ||
                                route.searchParams.get('protocol') !== 'proxy') return new Response(null, {status: 404});
                            if (new Headers(options.headers).get('Authorization') !== 'Bearer test-ui-only') {
                                return new Response(null, {status: 403});
                            }
                            return Response.json({ok: true, data: [
                                {id: 'test-es', name: 'Madrid · España', country_code: 'ES', protocol: 'proxy', endpoint: 'madrid.proxy.test', port: 8444},
                                {id: 'test-pl', name: 'Warsaw · Poland', country_code: 'PL', protocol: 'proxy', endpoint: 'warsaw.proxy.test', port: 8444},
                            ]});
                        };
                        '''
                    else:
                        fixture += '''
                        browser.runtime.onMessage.addListener(message => Promise.resolve({ success: true,
                            data: message.type === 'getConnectionSnapshot' ? snapshot : message.type === 'selectServer' ? { active: server, snapshot } : message.type === 'loadUser' ? { name: 'Popup test' } : { servers: [server] } }));
                        '''
                    if state.startswith('signed-in'):
                        fixture += '''const setup = (async () => {
                            const key = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
                            const db = await new Promise((resolve, reject) => {
                                const request = indexedDB.open('midori_vpn_keystore', 1);
                                request.onupgradeneeded = () => request.result.createObjectStore('keys');
                                request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
                            });
                            await new Promise((resolve, reject) => {
                                const tx = db.transaction('keys', 'readwrite'); tx.objectStore('keys').put(key, 'token_encryption_key');
                                tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
                            });
                            const iv = crypto.getRandomValues(new Uint8Array(12));
                            const ciphertext = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, new TextEncoder().encode('test-ui-only'));
                            const b64 = value => btoa(String.fromCharCode(...new Uint8Array(value)));
                            await browser.storage.local.set({ access_token_enc: {iv: b64(iv), ciphertext: b64(ciphertext)},
                                token_expires_at: Date.now() + 86400000, store: snapshot, server: {active: server} });
                        })();'''
                    if state == 'signed-in-catalog':
                        fixture += "\nawait setup;\nawait import('./background.js');"
                    (extension / 'popup-fixture.js').write_text(fixture)
                    client.command('Addon:Install', {'path': str(extension), 'temporary': True})
                    check_popup(client, extension_id, state, args.output, display_id)
                    check_popup(client, extension_id, f'{state}-reopened', args.output, display_id)
                    client.command('Addon:Uninstall', {'id': extension_id})
                print('PASS: native popup stayed at 360 × 560, distinguished connection states, and displayed authenticated proxy candidates.', flush=True)
            except Exception:
                if display_id and shutil.which('import'):
                    subprocess.run(['import', '-display', f':{display_id}', '-window', 'root', str(args.output / 'failure.png')], timeout=10, check=False)
                raise
            finally:
                if browser and browser.poll() is None:
                    browser.terminate()
                    browser.wait(timeout=15)
                if display and display.poll() is None:
                    display.terminate()
                    display.wait(timeout=10)


if __name__ == '__main__':
    main()
