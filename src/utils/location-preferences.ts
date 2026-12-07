export const LOCATION_PREFERENCES_KEY = 'midori_location_preferences_v1';
export const RECENT_LOCATION_LIMIT = 5;

export type StartupMode = 'resume' | 'connect' | 'off';

export interface LocationPreferences {
  startup: StartupMode;
  favorites: string[];
  rememberRecent: boolean;
  recents: string[];
}

export function countryCode(value: unknown): string {
  return typeof value === 'string' && /^[a-z]{2}$/i.test(value) ? value.toUpperCase() : '';
}

export function validLocationKey(value: unknown): value is string {
  return typeof value === 'string' && /^(?:country:[A-Z]{2}|server:[^\s]{1,128})$/.test(value);
}

export function readLocationPreferences(value: unknown): LocationPreferences {
  const saved = value as Partial<LocationPreferences> | null;
  const list = (items: unknown, limit: number) => Array.isArray(items)
    ? [...new Set(items.filter(validLocationKey))].slice(0, limit)
    : [];
  return {
    startup: saved?.startup === 'connect' || saved?.startup === 'off' ? saved.startup : 'resume',
    favorites: list(saved?.favorites, 150),
    rememberRecent: saved?.rememberRecent === true,
    recents: saved?.rememberRecent === true ? list(saved.recents, RECENT_LOCATION_LIMIT) : [],
  };
}
