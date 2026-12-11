function storageCallback<T>(operation: (callback: (value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    operation((value) => {
      const error = chrome.runtime?.lastError;
      if (error) reject(new Error(error.message));
      else resolve(value);
    });
  });
}

export function readStorage(area: chrome.storage.StorageArea, keys: string | string[] | null): Promise<Record<string, unknown>> {
  return storageCallback(callback => area.get(keys, callback));
}

export function writeStorage(area: chrome.storage.StorageArea, values: Record<string, unknown>): Promise<void> {
  return storageCallback(callback => area.set(values, callback));
}

export function removeStorage(area: chrome.storage.StorageArea, keys: string | string[]): Promise<void> {
  return storageCallback(callback => area.remove(keys, callback));
}
