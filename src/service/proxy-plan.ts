import { APIError, api } from '../lib/api';
import { readStorage, writeStorage } from '../lib/extension-storage';
import user from './user';

const PLAN_PATH = '/api/v1/control/proxy-plan';

export interface ProxyPlan {
    plan_slug: string;
    plan_name?: string;
    limit_bytes?: number;
    used_bytes?: number;
    usage_available?: boolean;
    onboarding_required: boolean;
    resets_at?: string;
    unlimited_until?: string;
    reward_offer?: { extra_bytes: number; duration_days: number };
}

export async function startProxyRewardOffer() {
    const offer = await api.post<{ url: string }>(`${PLAN_PATH}/reward-offer`);
    return offer?.url;
}

async function requestPlan(chooseFree: boolean): Promise<ProxyPlan | null> {
    try {
        const plan = chooseFree
            ? await api.post<ProxyPlan | undefined>(`${PLAN_PATH}/free`)
            : await api.get<ProxyPlan | undefined>(PLAN_PATH, { signal: AbortSignal.timeout(10_000) });
        return plan?.plan_slug ? plan : null;
    } catch (error) {
        if (error instanceof APIError && error.status === 404) return null;
        throw error;
    }
}

export async function loadProxyPlan(chooseFree = false): Promise<ProxyPlan | null> {
    const plan = await requestPlan(chooseFree);
    if (plan) return plan;

    const { id, quota } = await user.loadUser();
    if (!id || !quota?.plan_slug) return null;
    const free = quota.plan_slug === 'free';
    const key = `midori_proxy_plan_free_v1:${id}`;
    let chosen = false;
    if (free) {
        const area = chrome.storage.local;
        if (chooseFree) await writeStorage(area, { [key]: true });
        chosen = chooseFree || (await readStorage(area, key))[key] === true;
    }
    return {
        plan_slug: quota.plan_slug,
        plan_name: free ? undefined : quota.plan_name,
        onboarding_required: free && !chosen,
        usage_available: false,
    };
}
