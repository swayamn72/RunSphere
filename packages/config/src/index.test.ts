import { describe, expect, it } from 'vitest';
import {
  loadApiConfig,
  pinoRedactionPaths,
  redactUrlSecrets,
  requestLogSerializer
} from './index.js';

describe('API configuration', () => {
  it('uses local development defaults', () => {
    expect(loadApiConfig({})).toMatchObject({
      host: '0.0.0.0',
      port: 3001,
      allowedOrigins: ['http://localhost:4173']
    });
  });

  it('rejects malformed ports and origin allowlists', () => {
    expect(() => loadApiConfig({ PORT: 'not-a-port' })).toThrow('PORT must be an integer');
    expect(() => loadApiConfig({ CORS_ALLOWED_ORIGINS: 'not-a-url' })).toThrow(
      'CORS_ALLOWED_ORIGINS'
    );
  });
});

it('accepts an exact public admin preview origin', () => {
  expect(
    loadApiConfig({
      CORS_ALLOWED_ORIGINS: 'https://preview-admin.runsphere.test,https://admin.runsphere.test'
    }).allowedOrigins
  ).toEqual(['https://preview-admin.runsphere.test', 'https://admin.runsphere.test']);
});

describe('Pino redaction paths', () => {
  it('covers cookies, credential fields, and location payload fields without redacting request bodies wholesale', () => {
    expect(pinoRedactionPaths).toEqual(
      expect.arrayContaining([
        'req.headers.cookie',
        'req.headers["set-cookie"]',
        'res.headers["set-cookie"]',
        'req.body.password',
        'req.body.email',
        'req.body.*.accessToken',
        'req.body.coordinates',
        'req.body.geometry.coordinates',
        'req.body.points.*.latitude',
        'req.body.polyline',
        'req.body.placeId',
        'res.body.coordinates'
      ])
    );
    expect(pinoRedactionPaths).not.toContain('req.body');
    expect(pinoRedactionPaths).not.toContain('res.body');
  });
});

describe('URL secret redaction', () => {
  it('removes repeated and encoded location query values without changing other fields', () => {
    expect(
      redactUrlSecrets(
        '/v1/routes/suggest?latitude=PRIVATE_LAT&longitude=PRIVATE_LON&latitude=OTHER&limit=5'
      )
    ).toBe(
      '/v1/routes/suggest?latitude=[REDACTED]&longitude=[REDACTED]&latitude=[REDACTED]&limit=5'
    );
    expect(redactUrlSecrets('/v1/quests?%6Catitude=PRIVATE&LONGITUDE=PRIVATE&%74oken=SECRET')).toBe(
      '/v1/quests?%6Catitude=[REDACTED]&LONGITUDE=[REDACTED]&%74oken=[REDACTED]'
    );
    expect(redactUrlSecrets('/v1/routes?latitudeHint=keep&bad%ZZ=keep')).toBe(
      '/v1/routes?latitudeHint=keep&bad%ZZ=keep'
    );
  });

  it('removes invite capabilities from read and acceptance paths', () => {
    expect(redactUrlSecrets('/v1/invites/FAKE_CAPABILITY')).toBe('/v1/invites/[REDACTED]');
    expect(redactUrlSecrets('/v1/invites/FAKE%2FCAPABILITY/accept?token=FAKE')).toBe(
      '/v1/invites/[REDACTED]/accept?token=[REDACTED]'
    );
    expect(redactUrlSecrets('/v1/invites?limit=5')).toBe('/v1/invites?limit=5');
    expect(redactUrlSecrets('/v1/%69nvites/FAKE_CAPABILITY')).toBe('/v1/%69nvites/[REDACTED]');
    expect(redactUrlSecrets('/%761/inv%69tes/FAKE_CAPABILITY/accept')).toBe(
      '/%761/inv%69tes/[REDACTED]/accept'
    );
    expect(redactUrlSecrets('/v1/bad%ZZ/keep')).toBe('/v1/bad%ZZ/keep');
    expect(redactUrlSecrets('https://api.example/v1/invites/FAKE_CAPABILITY')).toBe(
      'https://api.example/v1/invites/[REDACTED]'
    );
    expect(redactUrlSecrets('http://api.example/v1/%69nvites/FAKE_CAPABILITY/accept')).toBe(
      'http://api.example/v1/%69nvites/[REDACTED]/accept'
    );
  });

  it('removes email-link tokens from logged URLs and keeps the rest', () => {
    expect(redactUrlSecrets('/reset-password?token=abc123')).toBe(
      '/reset-password?token=[REDACTED]'
    );
    expect(redactUrlSecrets('/unsubscribe?utm=x&Token=abc#top')).toBe(
      '/unsubscribe?utm=x&Token=[REDACTED]#top'
    );
    expect(redactUrlSecrets('/v1/activities?tokenish=1')).toBe('/v1/activities?tokenish=1');
  });

  it('redacts the sign-in code and state a watch brand sends back (ADR-0020)', () => {
    expect(redactUrlSecrets('/v1/wearables/polar/callback?code=abc&state=xyz&scope=a')).toBe(
      '/v1/wearables/polar/callback?code=[REDACTED]&state=[REDACTED]&scope=a'
    );
    expect(redactUrlSecrets('/v1/runs?codename=1&statement=2')).toBe(
      '/v1/runs?codename=1&statement=2'
    );
  });

  it('keeps map bounds, cursor values and unfamiliar query fields out of request logs', () => {
    const path = '/v1/territory/claims';
    const query = '?west=W&%73outh=S&EAST=E&north=N&cursor=C&unknown=SECRET';
    expect(redactUrlSecrets(path + query)).toBe(
      path +
        '?west=[REDACTED]&%73outh=[REDACTED]&EAST=[REDACTED]&north=[REDACTED]&cursor=[REDACTED]&unknown=SECRET'
    );
    for (const endpoint of [path, '/v1/runs', '/v1/territory/claims/clusters', '/v1/quests']) {
      expect(requestLogSerializer({ method: 'GET', url: endpoint + query }).url).toBe(endpoint);
    }
    expect(
      requestLogSerializer({ method: 'GET', url: '/v1/invites/PRIVATE/accept?limit=1' }).url
    ).toBe('/v1/invites/[REDACTED]/accept');
  });

  it('logs the same request fields as Fastify, with the URL redacted', () => {
    expect(
      requestLogSerializer({
        method: 'GET',
        url: '/verify-email?token=secret-value',
        host: 'api.example',
        ip: '203.0.113.7',
        headers: {},
        socket: { remotePort: 4000 }
      })
    ).toEqual({
      method: 'GET',
      url: '/verify-email',
      host: 'api.example',
      remoteAddress: '203.0.113.7',
      remotePort: 4000
    });
  });
});
