import { api, getAuthSessionKey } from '../lib/api';
import log from '../utils/logger';

export interface UserProfile {
    id?: string;
    email?: string;
    display_name?: string;
    groups?: string[];
    quota?: { plan_slug?: string; plan_name?: string };
}

type UserResponse = UserProfile & { data?: UserProfile };
const USER_CACHE_TTL_MS = 60 * 60 * 1000;

export class UserManager {
    private account: string | null = null;
    private user: UserProfile = {};
    private expiresAt = 0;
    private pending: Promise<UserProfile> | null = null;

    async loadUser(): Promise<UserProfile> {
        const account = await getAuthSessionKey();
        if (this.account !== account) {
            this.account = account;
            this.user = {};
            this.expiresAt = 0;
            this.pending = null;
        }
        if (!account || this.expiresAt > Date.now()) return this.user;
        if (!this.pending) {
            const network = api.get<UserResponse>('/api/v1/control/me').then(async (response) => {
                if (await getAuthSessionKey() !== account || this.pending !== network) return {};
                this.user = response?.data || response || {};
                if (this.user.email) this.expiresAt = Date.now() + USER_CACHE_TTL_MS;
                return this.user;
            }).catch((error) => {
                log.error('user', 'Error loading user:', error);
                return {};
            }).finally(() => {
                if (this.pending === network) this.pending = null;
            });
            this.pending = network;
        }
        return this.pending;
    }

}

const userManager = new UserManager();
export default userManager;
