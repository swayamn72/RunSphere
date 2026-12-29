import { gunzipSync } from 'node:zlib';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { acceptsGzip, registerResponseCompression } from './compress-responses.js';

const build = () => {
  const app = Fastify();
  registerResponseCompression(app);
  app.get('/large', async (_request, reply) => {
    reply.header('vary', 'Origin');
    return { text: 'रन '.repeat(2_000) };
  });
  app.get('/small', async () => ({ ok: true }));
  return app;
};

describe('response compression', () => {
  it('packs a large answer that unpacks to the same JSON', async () => {
    const response = await build().inject({
      url: '/large',
      headers: { 'accept-encoding': 'gzip' }
    });
    expect(response.headers['content-encoding']).toBe('gzip');
    expect(response.headers.vary).toBe('Origin, Accept-Encoding');
    expect(Number(response.headers['content-length'])).toBe(response.rawPayload.length);
    expect(JSON.parse(gunzipSync(response.rawPayload).toString())).toEqual({
      text: 'रन '.repeat(2_000)
    });
  });

  it('leaves small answers, and clients that did not ask, alone', async () => {
    const app = build();
    const small = await app.inject({ url: '/small', headers: { 'accept-encoding': 'gzip' } });
    const plain = await app.inject({ url: '/large' });
    expect(small.headers['content-encoding']).toBeUndefined();
    expect(small.json()).toEqual({ ok: true });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.json()).toEqual({ text: 'रन '.repeat(2_000) });
  });

  it('reads the header as written, including a refusal', () => {
    expect(acceptsGzip('br, gzip;q=0.8')).toBe(true);
    expect(acceptsGzip('gzip;q=0, br')).toBe(false);
    expect(acceptsGzip(undefined)).toBe(false);
  });
});
