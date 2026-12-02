import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ rules: [], update: vi.fn() }));
vi.mock('webextension-polyfill', () => ({ default: { declarativeNetRequest: {
    getDynamicRules: async () => structuredClone(state.rules),
    updateDynamicRules: (options) => state.update(options),
} } }));
import { buildTrafficGuardRules, setTrafficBlocked } from '../background/traffic-guard';

beforeEach(() => {
    state.rules = [{ id: 17, priority: 1, action: { type: 'block' }, condition: { urlFilter: 'other-feature' } }];
    state.update.mockReset().mockImplementation(async ({ removeRuleIds, addRules }) => {
        state.rules = [...state.rules.filter((rule) => !removeRuleIds.includes(rule.id)), ...structuredClone(addRules)];
    });
});

describe('persistent traffic guard', () => {
    it('blocks browser web resource types including top-level pages and websocket handshakes', async () => {
        expect(await setTrafficBlocked(true)).toBe('active');
        const block = state.rules.find((rule) => rule.id === 72000);
        expect(block.action.type).toBe('block');
        expect(block.condition.resourceTypes).toEqual(expect.arrayContaining(['main_frame', 'sub_frame', 'xmlhttprequest', 'websocket']));
        expect(new RegExp(block.condition.regexFilter).test('https://destination.example/')).toBe(true);
    });

    it('allows only the exact operational hostname rather than its lookalikes', () => {
        const rules = buildTrafficGuardRules();
        const local = rules.find((rule) => rule.action.type === 'allow' && new RegExp(rule.condition.regexFilter).test('http://localhost:8080/'));
        expect(local).toBeDefined();
        const regex = new RegExp(local.condition.regexFilter);
        expect(regex.test('http://localhost.attacker.example/')).toBe(false);
        expect(regex.test('http://localhost@attacker.example/')).toBe(false);
        expect(regex.test('http://sub.localhost/')).toBe(false);
    });

    it('is idempotent and removes only its own rules on explicit release', async () => {
        await setTrafficBlocked(true);
        await setTrafficBlocked(true);
        expect(state.update).toHaveBeenCalledTimes(1);
        expect(await setTrafficBlocked(false)).toBe('inactive');
        expect(state.rules.map((rule) => rule.id)).toEqual([17]);
    });

    it('does not claim blocking when the update fails or does not take effect', async () => {
        state.update.mockRejectedValueOnce(new Error('Rule permission revoked'));
        await expect(setTrafficBlocked(true)).rejects.toThrow('Rule permission revoked');
        state.update.mockResolvedValue(undefined);
        await expect(setTrafficBlocked(true)).rejects.toThrow('blocking_unavailable');
    });
});
