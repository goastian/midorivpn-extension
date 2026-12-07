interface StoredBadgeState {
    store?: { state?: boolean };
    server?: { active?: { country_code?: string } };
}

const getBadgeAction = () => chrome.action ?? chrome.browserAction;

function badge(): void {
    chrome.storage.local.get(['store'], (rawStorage) => {
        const storage = rawStorage as StoredBadgeState;
        if (storage.store?.state) {
            void enableBadge();
        } else {
            disableBadge();
        }
    });
}

export const enableBadge = async (): Promise<void> => {
    const action = getBadgeAction();
    chrome.storage.local.get(['server'], (rawStorage) => {
        const storage = rawStorage as StoredBadgeState;
        if (storage.server?.active) {
            void action.setBadgeText({
                text: storage.server.active.country_code || 'ON',
            });
        }
    });
    await action.setBadgeBackgroundColor({ color: 'green' });
};

export const disableBadge = (): void => {
    void getBadgeAction().setBadgeText({ text: '' });
};

export const showFailureBadge = async (): Promise<void> => {
    const action = getBadgeAction();
    if (!action) return;
    await action.setBadgeText({ text: '!' });
    await action.setBadgeBackgroundColor({ color: '#E67B7B' });
};

export default badge;
