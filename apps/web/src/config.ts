/** Deploy-time addresses. Both are optional, and the page never links somewhere that isn't there. */
const clean = (value: string | undefined): string => (value ?? '').trim().replace(/\/+$/, '');

export const betaUrl = clean(import.meta.env.PUBLIC_BETA_URL);

const legalBase = clean(import.meta.env.PUBLIC_LEGAL_BASE_URL);

export const legalLinks = legalBase
  ? [
      ['Privacy', '/privacy'],
      ['Terms', '/terms'],
      ['Community guidelines', '/community-guidelines'],
      ['Support', '/support'],
      ['Delete your account', '/account/delete']
    ].map(([label, path]) => ({ label: label!, href: `${legalBase}${path}` }))
  : [];
