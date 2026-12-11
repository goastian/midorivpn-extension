export function rotateUserAgent(userAgent: string, offset: number): string {
    const match = /(?:Firefox|Chrome)\/(\d+)/.exec(userAgent);
    if (!match) return '';
    const version = Number(match[1]);
    const replacement = String(Math.max(1, version - offset));
    return userAgent.replace(/((?:rv:|Firefox\/|Chrome\/|Edg(?:A|iOS)?\/))\d+(?=\.)/g,
        (token, prefix) => token === `${prefix}${version}` ? prefix + replacement : token);
}
