import profiles from './profiles.json';
import { rotateUserAgent } from './user-agent';
import { isLocalProxyBypass } from '../utils/proxy-routing';

/* global __resourceQuery */

function getter(target, property, value) {
    Object.defineProperty(target, property, { configurable: true, get: () => value });
}

function defaultLocale(locale) {
    const language = locale.split('-')[0];
    getter(Navigator.prototype, 'language', locale);
    getter(Navigator.prototype, 'languages', Object.freeze([locale, language]));
    const withLocale = (args) => [args[0] === undefined ? locale : args[0], ...args.slice(1)];
    for (const name of ['Collator', 'DateTimeFormat', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat',
        'ListFormat', 'DisplayNames', 'Segmenter', 'DurationFormat']) {
        const constructor = Intl[name];
        if (!constructor) continue;
        Intl[name] = new Proxy(constructor, {
            apply: (target, receiver, args) => Reflect.apply(target, receiver, withLocale(args)),
            construct: (target, args, receiver) => Reflect.construct(target, withLocale(args), receiver),
        });
    }
    for (const target of [Date.prototype, Number.prototype, BigInt.prototype, Array.prototype,
        String.prototype]) {
        const name = target === String.prototype ? 'localeCompare' : 'toLocaleString';
        const methods = target === Date.prototype ? [name, 'toLocaleDateString', 'toLocaleTimeString'] : [name];
        for (const method of methods) {
            const original = target[method];
            target[method] = function (...args) {
                if (method === 'localeCompare') {
                    return original.call(this, args[0], ...withLocale(args.slice(1)));
                }
                return original.apply(this, withLocale(args));
            };
        }
    }
}

function defaultTimeZone(timeZone) {
    const nativeFormat = Intl.DateTimeFormat;
    const offsetFormat = new nativeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
    const nameFormat = new nativeFormat('en-US', { timeZone, timeZoneName: 'long' });
    const nativeGetTime = Date.prototype.getTime;
    function offset(date) {
        if (!Number.isFinite(nativeGetTime.call(date))) return NaN;
        const zone = offsetFormat.formatToParts(date).find(({ type }) => type === 'timeZoneName').value;
        const parts = /GMT([+-])(\d{2}):(\d{2})/.exec(zone);
        return parts ? (parts[1] === '+' ? -1 : 1) * (Number(parts[2]) * 60 + Number(parts[3])) : 0;
    }
    function shifted(date) {
        return new Date(nativeGetTime.call(date) - offset(date) * 60_000);
    }
    function withZone(args) {
        const options = args[1];
        if (options === null || options?.timeZone !== undefined) return args;
        const next = Object.create(options === undefined ? null : Object(options));
        Object.defineProperty(next, 'timeZone', { value: timeZone });
        return [args[0], next];
    }
    Intl.DateTimeFormat = new Proxy(nativeFormat, {
        apply: (target, receiver, args) => Reflect.apply(target, receiver, withZone(args)),
        construct: (target, args, receiver) => Reflect.construct(target, withZone(args), receiver),
    });
    Date.prototype.getTimezoneOffset = function () { return offset(this); };
    for (const suffix of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
        const utc = Date.prototype[`getUTC${suffix}`];
        Date.prototype[`get${suffix}`] = function () { return utc.call(shifted(this)); };
    }
    Date.prototype.getYear = function () { return this.getFullYear() - 1900; };
    for (const method of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
        const original = Date.prototype[method];
        Date.prototype[method] = function (...args) { return original.apply(this, withZone(args)); };
    }
    const utcString = Date.prototype.toUTCString;
    Date.prototype.toDateString = function () {
        const value = utcString.call(shifted(this));
        if (value === 'Invalid Date') return value;
        const [day, date, month, year] = value.split(' ');
        return `${day.slice(0, -1)} ${month} ${date} ${year}`;
    };
    Date.prototype.toTimeString = function () {
        const value = utcString.call(shifted(this));
        if (value === 'Invalid Date') return value;
        const minutes = -offset(this);
        const absolute = Math.abs(minutes);
        const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
        const remainder = String(absolute % 60).padStart(2, '0');
        const name = nameFormat.formatToParts(this).find(({ type }) => type === 'timeZoneName').value;
        return `${value.split(' ')[4]} GMT${minutes < 0 ? '-' : '+'}${hours}${remainder} (${name})`;
    };
    Date.prototype.toString = function () {
        const date = this.toDateString();
        return date === 'Invalid Date' ? date : `${date} ${this.toTimeString()}`;
    };
    globalThis.Date = new Proxy(Date, { apply: (target) => new target().toString() });
}

function proxyGeolocation([latitude, longitude]) {
    if (typeof Geolocation === 'undefined') return;
    const permissions = navigator.permissions;
    const query = permissions?.query.bind(permissions);
    const watches = new Set();
    let nextWatch = 0;
    async function report(success, failure, watch) {
        const allowed = await query?.({ name: 'geolocation' }).then(({ state }) => state === 'granted', () => false);
        if (watch !== undefined && !watches.has(watch)) return;
        if (!allowed) {
            failure?.({ code: 1, message: 'Geolocation permission is required.' });
            return;
        }
        success({
            coords: { latitude, longitude, accuracy: 25000, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
            timestamp: Date.now(),
        });
    }
    Geolocation.prototype.getCurrentPosition = function (success, failure) {
        if (typeof success !== 'function') throw new TypeError('A success callback is required');
        void report(success, failure);
    };
    Geolocation.prototype.watchPosition = function (success, failure) {
        if (typeof success !== 'function') throw new TypeError('A success callback is required');
        const watch = ++nextWatch;
        watches.add(watch);
        void report(success, failure, watch).finally(() => watches.delete(watch));
        return watch;
    };
    Geolocation.prototype.clearWatch = function (watch) { watches.delete(watch); };
}

function blockWorkers() {
    const blocked = () => new DOMException('Workers are blocked by MidoriVPN.', 'SecurityError');
    for (const name of ['Worker', 'SharedWorker']) {
        if (!globalThis[name]) continue;
        globalThis[name] = new Proxy(globalThis[name], { construct() { throw blocked(); } });
    }
    if (typeof ServiceWorkerContainer !== 'undefined') {
        ServiceWorkerContainer.prototype.register = () => Promise.reject(blocked());
    }
}

function blockNotifications() {
    if (typeof Notification !== 'undefined') {
        const original = Notification;
        getter(original, 'permission', 'denied');
        original.requestPermission = async (callback) => {
            if (typeof callback === 'function') callback('denied');
            return 'denied';
        };
        globalThis.Notification = new Proxy(original, {
            construct() { throw new DOMException('Notifications are blocked by MidoriVPN.', 'NotAllowedError'); },
        });
    }
    if (typeof ServiceWorkerRegistration !== 'undefined') {
        ServiceWorkerRegistration.prototype.showNotification = () =>
            Promise.reject(new DOMException('Notifications are blocked by MidoriVPN.', 'NotAllowedError'));
    }
}

const [feature, value] = __resourceQuery.slice(1).split('=');
const local = isLocalProxyBypass(location.hostname.replace(/\.$/, ''));
switch (feature) {
    case 'locale': if (!local) defaultLocale(value); break;
    case 'zone': if (!local) defaultTimeZone(profiles[value].zone); break;
    case 'geo': if (!local) proxyGeolocation(profiles[value].coordinates); break;
    case 'agent': {
        const valueToExpose = rotateUserAgent(navigator.userAgent, Number(value));
        if (valueToExpose) {
            getter(Navigator.prototype, 'userAgent', valueToExpose);
            const appVersion = rotateUserAgent(navigator.appVersion, Number(value));
            if (appVersion) getter(Navigator.prototype, 'appVersion', appVersion);
            if ('userAgentData' in navigator) getter(Navigator.prototype, 'userAgentData', undefined);
        }
        break;
    }
    case 'workers': blockWorkers(); break;
    case 'notifications': blockNotifications(); break;
}
