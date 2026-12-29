import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

const gzipAsync = promisify(gzip);

/** Below this a gzip header and the extra work buy nothing. */
export const COMPRESS_MIN_BYTES = 1_024;

/** `gzip;q=0` means "not gzip", so naming it isn't enough. */
export const acceptsGzip = (header: string | string[] | undefined): boolean =>
  String(header ?? '')
    .split(',')
    .some((part) => {
      const [name, ...parameters] = part.trim().toLowerCase().split(';');
      return name === 'gzip' && !parameters.some((value) => /^\s*q=0(\.0*)?\s*$/.test(value));
    });

/**
 * Gzip for text responses. The Turf map is coordinates, which shrink several
 * times over, and runners load it on mobile data. Android and iOS ask for gzip
 * and unpack it themselves, so the app needs no change. `gzip` runs off the
 * main thread, so other requests aren't held up.
 */
export const registerResponseCompression = (app: FastifyInstance) => {
  app.addHook('onSend', async (request, reply, payload) => {
    if (typeof payload !== 'string' || payload.length < COMPRESS_MIN_BYTES) return payload;
    if (reply.hasHeader('content-encoding')) return payload;
    // Appended, never replaced: CORS sets `vary: Origin` on the same reply.
    const vary = reply.getHeader('vary');
    reply.header('vary', vary ? `${String(vary)}, Accept-Encoding` : 'Accept-Encoding');
    if (!acceptsGzip(request.headers['accept-encoding'])) return payload;
    const packed = await gzipAsync(payload, { level: 4 });
    reply.header('content-encoding', 'gzip');
    reply.removeHeader('content-length');
    return packed;
  });
};
