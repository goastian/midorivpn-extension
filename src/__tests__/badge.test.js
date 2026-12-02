import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnectionSnapshot } from '../utils/connection-state';

const action = vi.hoisted(() => ({ setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn(), setTitle: vi.fn() }));
vi.mock('webextension-polyfill', () => ({ default: { action } }));
import badge from '../utils/badge';

beforeEach(() => vi.clearAllMocks());

describe('connection badge', () => {
    it('shows uncertainty for a legacy toggle and an applied proxy without an exit check', async () => {
        await badge({ state: true });
        expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '?' });
        await badge({ ...createConnectionSnapshot(), desiredState: 'on', configurationState: 'applied' });
        expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '?' });
        expect(action.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: '#9B6700' });
        expect(action.setTitle).toHaveBeenLastCalledWith({ title: 'MidoriVPN — Not verified' });
    });

    it('removes the badge only after configuration is released', async () => {
        await badge(createConnectionSnapshot());
        expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
        await badge({ ...createConnectionSnapshot(), desiredState: 'off', configurationState: 'error', failureReason: 'release_failed' });
        expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '?' });
    });

    it('finishes older browser API writes before publishing a newer status', async () => {
        let finishText;
        action.setBadgeText.mockImplementationOnce(() => new Promise((resolve) => { finishText = resolve; }));
        const older = badge(createConnectionSnapshot());
        const newer = badge({ state: true });
        await vi.waitFor(() => expect(finishText).toBeTypeOf('function'));
        expect(action.setBadgeText).toHaveBeenCalledTimes(1);
        finishText();
        await Promise.all([older, newer]);
        expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '?' });
        expect(action.setTitle).toHaveBeenLastCalledWith({ title: 'MidoriVPN — Not verified' });
    });
});
