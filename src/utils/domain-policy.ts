export const DOMAIN_POLICY_KEY = 'midori_domain_policy_v1';
export const DOMAIN_RULE_LIMIT = 100;

export interface DomainRule {
  domain: string;
  includeSubdomains: boolean;
}

export interface DomainPolicy {
  version: 1;
  exclusions: DomainRule[];
}

export function normalizeDomain(value: unknown): string {
  if (typeof value !== 'string') return '';
  const input = value.trim();
  if (!input || /[\s/%:*?#@\\[\]]/u.test(input)) return '';
  try {
    const domain = new URL(`https://${input}`).hostname.replace(/\.$/, '');
    const labels = domain.split('.');
    if (domain.length > 253 || labels.length < 2 || !/[a-z]/.test(labels.at(-1) || '')) return '';
    return labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label)) ? domain : '';
  } catch {
    return '';
  }
}

export function readDomainPolicy(value: unknown): DomainPolicy {
  const exclusions: DomainRule[] = [];
  const policy = value as Partial<DomainPolicy> | null;
  if (policy?.version === 1 && Array.isArray(policy.exclusions)) {
    const seen = new Set<string>();
    for (const rule of policy.exclusions.slice(0, DOMAIN_RULE_LIMIT)) {
      const domain = normalizeDomain(rule?.domain);
      if (!domain || seen.has(domain) || typeof rule.includeSubdomains !== 'boolean') continue;
      exclusions.push({ domain, includeSubdomains: rule.includeSubdomains });
      seen.add(domain);
    }
  }
  return { version: 1, exclusions };
}

export function compileDomainPolicy(policy: DomainPolicy) {
  const exact = new Set(policy.exclusions.map(({ domain }) => domain));
  const subdomains = new Set(policy.exclusions.filter((rule) => rule.includeSubdomains).map(({ domain }) => domain));
  return (host: string): boolean => {
    const domain = host.endsWith('.') ? host.slice(0, -1) : host;
    if (exact.has(domain)) return true;
    if (!subdomains.size) return false;
    for (let dot = domain.indexOf('.'); dot !== -1; dot = domain.indexOf('.', dot + 1)) {
      if (subdomains.has(domain.slice(dot + 1))) return true;
    }
    return false;
  };
}

export function domainBypassList(policy: DomainPolicy): string[] {
  return policy.exclusions.flatMap(({ domain, includeSubdomains }) => [
    domain, `${domain}.`, ...(includeSubdomains ? [`*.${domain}`, `*.${domain}.`] : []),
  ]);
}
