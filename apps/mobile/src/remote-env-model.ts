import { getApiBaseUrl } from './api-config.ts';

/**
 * The rules for pointing a development build at the deployed API
 * (`scripts/remote.mjs`). A deployed backend holds real accounts, so anything
 * that invents data on the phone is forced off rather than trusted to be unset:
 * Expo reads `apps/mobile/.env` as well, and that file holds local settings.
 */

/** Forced on every remote run. A synthetic trace would upload as a real run and could claim real ground. */
export const REMOTE_FORCED_ENV = {
  EXPO_PUBLIC_APP_ENV: 'production',
  EXPO_PUBLIC_SYNTHETIC_LOCATION: 'false',
  EXPO_PUBLIC_SYNTHETIC_LOCATION_NDJSON: '',
  EXPO_PUBLIC_HOME_PREVIEW: 'false'
} as const;

const MAP_KEYS = [
  'EXPO_PUBLIC_MAP_STYLE_URL',
  'EXPO_PUBLIC_MAP_STYLE_ORIGINS',
  'EXPO_PUBLIC_MAP_ATTRIBUTION'
] as const;

/** Which sign-in buttons the build shows (ADR-0018, ADR-0032). Unset hides them. */
const SIGN_IN_KEYS = [
  'EXPO_PUBLIC_APPLE_SIGN_IN',
  'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
  'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID'
] as const;

export interface RemoteEnv {
  /** What to hand to Expo. Empty strings count as set, so `.env` can't fill them back in. */
  env: Record<string, string>;
  apiBaseUrl: string | undefined;
  problems: string[];
}

const apiProblem = (value: string): string | undefined => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'EXPO_PUBLIC_API_BASE_URL is not a full URL, for example https://<api-domain>.';
  }
  if (url.protocol !== 'https:') return 'The deployed API address must use https.';
  if (
    url.hostname === 'example.com' ||
    url.hostname.endsWith('.example.com') ||
    value.includes('<')
  )
    return 'EXPO_PUBLIC_API_BASE_URL is still the placeholder. Put the Railway API domain there.';
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/')
    return 'EXPO_PUBLIC_API_BASE_URL must be the bare origin: no path, query or credentials.';
  return undefined;
};

export const buildRemoteEnv = (values: Readonly<Record<string, string | undefined>>): RemoteEnv => {
  const problems: string[] = [];
  const raw = values.EXPO_PUBLIC_API_BASE_URL?.trim();
  let apiBaseUrl: string | undefined;
  if (!raw) problems.push('EXPO_PUBLIC_API_BASE_URL is not set.');
  else {
    const problem = apiProblem(raw);
    if (problem) problems.push(problem);
    else apiBaseUrl = getApiBaseUrl(raw, 'production');
  }

  const map = MAP_KEYS.map((key) => [key, values[key]?.trim() ?? ''] as const);
  const mapSet = map.filter(([, value]) => value !== '').length;
  if (mapSet !== 0 && mapSet !== MAP_KEYS.length)
    problems.push(`Set all of ${MAP_KEYS.join(', ')}, or none of them.`);

  for (const key of ['EXPO_PUBLIC_SYNTHETIC_LOCATION', 'EXPO_PUBLIC_HOME_PREVIEW'] as const)
    if (values[key]?.trim() === 'true')
      problems.push(`${key} can't be true against the deployed backend.`);

  return {
    env: {
      ...Object.fromEntries(map),
      ...Object.fromEntries(SIGN_IN_KEYS.map((key) => [key, values[key]?.trim() ?? ''])),
      ...(apiBaseUrl ? { EXPO_PUBLIC_API_BASE_URL: apiBaseUrl } : {}),
      ...REMOTE_FORCED_ENV
    },
    apiBaseUrl,
    problems
  };
};
