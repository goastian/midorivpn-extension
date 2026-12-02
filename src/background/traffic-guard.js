import browser from 'webextension-polyfill';
import { buildBypassDomains } from '../utils/proxy-routing';

const FIRST_RULE_ID = 72000;
const LAST_RULE_ID = 72099;
const resourceTypes = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other'];
const owned = (rule) => rule.id >= FIRST_RULE_ID && rule.id <= LAST_RULE_ID;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function buildTrafficGuardRules() {
    const hosts = [...new Set(buildBypassDomains({
        apiUrl: process.env.API_URL || '', authentikIssuer: process.env.AUTHENTIK_ISSUER || '',
    }))];
    return [{
        id: FIRST_RULE_ID, priority: 1, action: { type: 'block' },
        condition: { regexFilter: '^(https?|wss?)://', resourceTypes },
    }, ...hosts.map((host, index) => ({
        id: FIRST_RULE_ID + index + 1, priority: 2, action: { type: 'allow' },
        condition: { regexFilter: `^(https?|wss?)://${escapeRegex(host)}(:[0-9]+)?/`, resourceTypes },
    }))];
}

const signature = (rules) => JSON.stringify(rules.filter(owned).map((rule) => [
    rule.id, rule.priority, rule.action.type, rule.condition.regexFilter, [...(rule.condition.resourceTypes || [])].sort(),
]).sort((left, right) => left[0] - right[0]));

export async function setTrafficBlocked(blocked) {
    const api = browser.declarativeNetRequest;
    if (!api?.updateDynamicRules || !api.getDynamicRules) throw new Error('blocking_unavailable');
    const rules = await api.getDynamicRules();
    const expected = blocked ? buildTrafficGuardRules() : [];
    if (signature(rules) !== signature(expected)) {
        await api.updateDynamicRules({ removeRuleIds: rules.filter(owned).map((rule) => rule.id), addRules: expected });
    }
    if (signature(await api.getDynamicRules()) !== signature(expected)) throw new Error('blocking_unavailable');
    return blocked ? 'active' : 'inactive';
}
