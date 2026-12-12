import { regionName } from '../i18n/popup';
import { countryCode } from './location-preferences';

export function serverDisplay(server, country = regionName(countryCode(server.country_code))) {
    const city = typeof server.location === 'string' ? server.location.trim() : '';
    const node = typeof server.name === 'string' ? server.name.trim() : '';
    const name = city || node || country || server.id;
    const displayedRegion = (city || node || country).split(',').at(-1).trim();
    const regionHint = displayedRegion.toLocaleLowerCase() === country.toLocaleLowerCase() ? '' : country;
    const hint = [...new Set([regionHint, node])].filter((value) => value && value !== name).join(' · ');
    return { name, hint };
}

export function countryFlag(value) {
    const code = countryCode(value);
    return code ? String.fromCodePoint(...Array.from(code, (letter) => letter.charCodeAt(0) + 127397)) : '';
}
