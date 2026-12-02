import browser from 'webextension-polyfill';
import { getConnectionPresentation } from './connection-state';

let pending = Promise.resolve();

function badge(snapshot) {
    const update = pending.catch(() => {}).then(async () => {
        if (!snapshot) {
            const { store } = await browser.storage.local.get('store');
            snapshot = store;
        }
        const status = getConnectionPresentation(snapshot);
        await browser.action.setBadgeText({ text: status.badgeText });
        await browser.action.setBadgeBackgroundColor({ color: status.badgeColor });
        await browser.action.setTitle({ title: `MidoriVPN — ${status.label}` });
    });
    pending = update;
    return update;
}

export const disableBadge = () => badge();

export default badge;
