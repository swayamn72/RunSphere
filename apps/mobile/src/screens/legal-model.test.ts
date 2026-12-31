import { describe, expect, it } from 'vitest';
import { SIGN_UP_AGREEMENT, agreementParts, legalLinks } from './legal-model';

describe('legal links', () => {
  it('lists the privacy notice, terms and guidelines with their addresses', () => {
    const links = legalLinks((page) => `https://api.example.in/${page}`);
    expect(links.map((link) => link.label)).toEqual([
      'Privacy notice',
      'Terms of use',
      'Community guidelines'
    ]);
    expect(links[0]?.url).toBe('https://api.example.in/privacy');
  });

  it('shows nothing when the app has no API address to link to', () => {
    expect(legalLinks(() => undefined)).toEqual([]);
  });

  it('links all three pages from inside the sign-up sentence, without changing it', () => {
    const parts = agreementParts(legalLinks((page) => `https://api.example.in/${page}`));
    expect(parts.map((part) => part.text).join('')).toBe(SIGN_UP_AGREEMENT);
    expect(parts.filter((part) => part.link).map((part) => [part.text, part.link!.page])).toEqual([
      ['terms of use', 'terms'],
      ['community guidelines', 'communityGuidelines'],
      ['privacy notice', 'privacy']
    ]);
    expect(agreementParts([]).some((part) => part.link)).toBe(false);
  });
});
