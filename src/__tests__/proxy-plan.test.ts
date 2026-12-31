import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadProxyPlan, startProxyRewardOffer } from '../service/proxy-plan';
import { availableProxyReward, proxyPlansURL, proxyRewardOfferURL, proxyTrafficRate, proxyTrafficSample } from '../utils/proxy-plan';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), loadUser: vi.fn() }));
vi.mock('../lib/api', () => ({
    api: { get: mocks.get, post: mocks.post },
    APIError: class extends Error {},
}));
vi.mock('../service/user', () => ({ default: { loadUser: mocks.loadUser } }));

afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
});

describe('proxy plan status', () => {
    it('remembers the free choice for the account when Core returns no plan data', async () => {
        const local: Record<string, unknown> = {};
        vi.stubGlobal('chrome', { storage: { local: {
            get: (key: string, done: (stored: object) => void) => done({ [key]: local[key] }),
            set: (entries: object, done: () => void) => { Object.assign(local, entries); done(); },
        } } });
        mocks.get.mockResolvedValue(undefined);
        mocks.post.mockResolvedValue(undefined);
        mocks.loadUser.mockResolvedValue({ id: 'one', quota: { plan_slug: 'free' } });

        expect(await loadProxyPlan()).toEqual({
            plan_slug: 'free', plan_name: undefined, usage_available: false, onboarding_required: true,
        });
        expect(await loadProxyPlan(true)).toMatchObject({ onboarding_required: false });
        expect(await loadProxyPlan()).toMatchObject({ onboarding_required: false });
        mocks.loadUser.mockResolvedValue({ id: 'two', quota: { plan_slug: 'free' } });
        expect(await loadProxyPlan()).toMatchObject({ onboarding_required: true });
    });

    it('uses the period counter to calculate recent speed without crossing renewals or unlimited promotions', () => {
        const plan = { plan_slug: 'free', onboarding_required: false, used_bytes: 500_000, limit_bytes: 2_000_000, resets_at: '2027-01-01' };
        const before = proxyTrafficSample(plan, 100);
        expect(proxyTrafficRate(before, proxyTrafficSample({ ...plan, used_bytes: 1_000_000 }, 5100))).toBe(800_000);
        expect(proxyTrafficRate(before, proxyTrafficSample({ ...plan, resets_at: '2027-02-01' }, 5100))).toBeNull();
        expect(proxyTrafficSample({ ...plan, unlimited_until: '2026-12-31' }, 5100)).toBeNull();
    });

    it('opens the official plans page or the public checkout for the MidoriVPN product', () => {
        expect(proxyPlansURL('es', false)).toBe('https://vpn.astian.org/plans?lang=es');
        expect(proxyPlansURL('en', false)).toBe('https://vpn.astian.org/plans?lang=en');
        expect(proxyPlansURL('pt', false)).toBe('https://vpn.astian.org/plans?lang=en');
        expect(proxyPlansURL('es', true)).toBe('https://payments.astian.org/checkout?product=2&locale=es');
    });

    it('only offers a valid optional bonus on the chosen free plan', () => {
        const reward_offer = { extra_bytes: 1_000_000_000, duration_days: 7 };
        const plan = { plan_slug: 'free', onboarding_required: false, reward_offer };
        expect(availableProxyReward(plan)).toEqual(reward_offer);
        expect(availableProxyReward({ ...plan, onboarding_required: true })).toBeUndefined();
        expect(availableProxyReward({ ...plan, plan_slug: 'paid' })).toBeUndefined();
        expect(availableProxyReward({ ...plan, reward_offer: { ...reward_offer, extra_bytes: -1 } })).toBeUndefined();
    });

    it('starts the offer via VPN Core and accepts only the expected HTTPS origins', async () => {
        const url = 'https://ads.astian.org/offer?vpn_offer_ref=opaque';
        mocks.post.mockResolvedValue({ url });
        expect(proxyRewardOfferURL(await startProxyRewardOffer())).toBe(url);
        expect(mocks.post).toHaveBeenCalledWith('/api/v1/control/proxy-plan/reward-offer');
        expect(() => proxyRewardOfferURL('https://ads.astian.org.example.com/offer')).toThrow();
        expect(() => proxyRewardOfferURL('http://ads.astian.org/offer')).toThrow();
    });
});
