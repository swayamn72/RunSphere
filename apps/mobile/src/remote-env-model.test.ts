import { describe, expect, it } from 'vitest';
import { buildRemoteEnv } from './remote-env-model';

const api = { EXPO_PUBLIC_API_BASE_URL: 'https://api.turfr.test' };

describe('deployed backend settings', () => {
  it('accepts an https origin and trims a trailing slash', () => {
    const result = buildRemoteEnv({ EXPO_PUBLIC_API_BASE_URL: 'https://api.turfr.test/' });
    expect(result.problems).toEqual([]);
    expect(result.env.EXPO_PUBLIC_API_BASE_URL).toBe('https://api.turfr.test');
  });

  it.each([
    [undefined, 'not set'],
    ['api.turfr.test', 'not a full URL'],
    ['http://api.turfr.test', 'https'],
    ['http://localhost:3001', 'https'],
    ['https://api.example.com', 'placeholder'],
    ['https://api.turfr.test/v1', 'bare origin'],
    ['https://user:pw@api.turfr.test', 'bare origin']
  ])('refuses %s', (value, reason) => {
    const result = buildRemoteEnv({ EXPO_PUBLIC_API_BASE_URL: value });
    expect(result.problems.join(' ')).toContain(reason);
    expect(result.apiBaseUrl).toBeUndefined();
  });

  it('forces fake data off, even when nothing mentions it', () => {
    const { env } = buildRemoteEnv(api);
    expect(env).toMatchObject({
      EXPO_PUBLIC_APP_ENV: 'production',
      EXPO_PUBLIC_SYNTHETIC_LOCATION: 'false',
      // Empty, not absent: Expo would otherwise take the local file's trace.
      EXPO_PUBLIC_SYNTHETIC_LOCATION_NDJSON: '',
      EXPO_PUBLIC_HOME_PREVIEW: 'false'
    });
  });

  it('says so when the remote file asks for fake data', () => {
    const result = buildRemoteEnv({ ...api, EXPO_PUBLIC_SYNTHETIC_LOCATION: 'true' });
    expect(result.problems.join(' ')).toContain('EXPO_PUBLIC_SYNTHETIC_LOCATION');
    expect(result.env.EXPO_PUBLIC_SYNTHETIC_LOCATION).toBe('false');
  });

  it('wants all three map settings or none', () => {
    expect(
      buildRemoteEnv({ ...api, EXPO_PUBLIC_MAP_STYLE_URL: 'https://maps.turfr.test/s.json' })
        .problems
    ).toHaveLength(1);
    expect(buildRemoteEnv(api).problems).toEqual([]);
  });
});
