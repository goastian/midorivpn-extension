export function sendBackgroundMessage(message) {
    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(message, (response) => {
            if (chrome.runtime?.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
            } else if (!response?.success) {
                reject(new Error(response?.error || 'Background request failed'));
            } else {
                resolve(response.data);
            }
        });
    });
}
