/**
 * The legal documents the API publishes and the app links to (M8 C.2).
 *
 * One version string covers all three, because sign-up records a single
 * `policyVersion` in `consent_history`. Bump it whenever any document's text
 * changes, so a consent record always names the exact text that was shown.
 * A `-draft` suffix makes the pages show a draft banner. The owner published
 * 2026-11-26 as the live text for launch; the lawyer review (C.7) follows, and
 * any change it brings is a new version that existing runners re-accept.
 */
// 2026-11-22b: others may see your runs and routes per your settings (M9 9.26, ADR-0015).
// 2026-11-26: friend board and Ghost Races named, what the export covers, processors and
// courts from config, app labels corrected. Published (no longer a draft) for launch.
// 2026-11-29: covers iPhone as well as Android, and says what run verification keeps.
// 2026-12-16: watch runs and heart rate from Health Connect and Polar (ADR-0020), the run
// notification, map location, watch keys and disconnecting. Published for 0.2.3.
// 2026-12-27: runs and heart rate from Apple Health on iPhone; one recording per safety share
// and what happens when a stop is offline.
// 2026-12-30: what Sign in with Apple and Google share with us, and ending Apple's access.
export const LEGAL_POLICY_VERSION = '2026-12-30';

export const LEGAL_PAGES = {
  privacy: '/privacy',
  terms: '/terms',
  communityGuidelines: '/community-guidelines'
} as const;

export type LegalPage = keyof typeof LEGAL_PAGES;

/**
 * Where a runner gets help: the support address both app stores ask for. Not a
 * legal document, so it isn't covered by the policy version.
 */
export const SUPPORT_PAGE = '/support';

export const isDraftPolicy = (version: string = LEGAL_POLICY_VERSION): boolean =>
  version.endsWith('-draft');

export const supportPageUrl = (apiBaseUrl: string): string =>
  `${apiBaseUrl.replace(/\/+$/, '')}${SUPPORT_PAGE}`;

/** The public address of a legal page, under the API origin the app already uses. */
export const legalPageUrl = (apiBaseUrl: string, page: LegalPage): string =>
  `${apiBaseUrl.replace(/\/+$/, '')}${LEGAL_PAGES[page]}`;
