import type { ProxyPlan } from '../service/proxy-plan';

export function proxyRewardOfferURL(value?: string): string {
    const url = new URL(value ?? '');
    const allowed = ['astian.org', 'ads.astian.org', 'vpn.astian.org', 'accounts.astian.org'];
    if (url.protocol !== 'https:' || !allowed.includes(url.host) || url.username || url.password || url.hash) {
        throw new Error('Invalid reward destination');
    }
    return url.href;
}

export function availableProxyReward(plan?: ProxyPlan | null): ProxyPlan['reward_offer'] {
    const offer = plan?.reward_offer;
    if (plan?.plan_slug === 'free' && !plan.onboarding_required && offer && offer.extra_bytes > 0 &&
        Number.isSafeInteger(offer.extra_bytes) && Number.isInteger(offer.duration_days) &&
        offer.duration_days >= 1 && offer.duration_days <= 30) return offer;
}

export function proxyPlansURL(locale: string, directCheckout: boolean): string {
    if (directCheckout) {
        const url = new URL('https://payments.astian.org/checkout');
        url.searchParams.set('product', '2');
        url.searchParams.set('locale', locale);
        return url.href;
    }
    const url = new URL('https://vpn.astian.org/plans');
    url.searchParams.set('lang', locale === 'es' ? 'es' : 'en');
    return url.href;
}

export function hasProxyUsage(plan?: ProxyPlan | null): plan is ProxyPlan & { limit_bytes: number; used_bytes: number } {
    return !!plan && plan.usage_available !== false &&
        typeof plan.limit_bytes === 'number' && Number.isSafeInteger(plan.limit_bytes) && plan.limit_bytes > 0 &&
        typeof plan.used_bytes === 'number' && Number.isSafeInteger(plan.used_bytes) && plan.used_bytes >= 0;
}

interface TrafficSample {
    bytes: number;
    period: string;
    sampledAt: number;
}

export function proxyTrafficSample(plan: ProxyPlan | null, sampledAt: number): TrafficSample | null {
    if (!hasProxyUsage(plan) || !plan.resets_at || plan.unlimited_until || plan.used_bytes >= plan.limit_bytes) return null;
    return { bytes: plan.used_bytes, period: plan.resets_at, sampledAt };
}

export function proxyTrafficRate(previous: TrafficSample | null, current: TrafficSample | null): number | null {
    if (!previous || !current || previous.period !== current.period || current.bytes < previous.bytes) return null;
    const elapsed = current.sampledAt - previous.sampledAt;
    return elapsed > 0 ? (current.bytes - previous.bytes) * 8000 / elapsed : null;
}
