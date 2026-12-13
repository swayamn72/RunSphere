/**
 * pnpm --filter @runsphere/api exec tsx ../../scripts/mobile-checksum-benchmark.ts
 * Copy this script unchanged to the comparison revision on the same machine.
 * Times the phone sync coordinator and API client, including serialization.
 * Synthetic samples, in-memory recorder and auth, no network or device I/O.
 * Each PUT and aggregate digest is checked against canonical JSON + Node SHA-256.
 *
 * Windows, Node 22.20.0. Median ms over 9 interleaved runs after 2 warmups
 * per version. Resume requests every other chunk. Device timings may differ.
 * Fixes   Upload    df6bb09   Reuse hashes   Sorted PUT keys   Include resumed chunks
 *  7200   fresh     102.005         57.386            42.573                  42.573
 *  7200   resume     64.173         46.455            37.651                  33.047
 * 28800   fresh     275.543        159.598           130.001                 130.001
 * 28800   resume    200.683        142.819           132.947                 112.820
 */
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { canonicalJson } from '../apps/mobile/src/activity-checksum.ts';
import type {
  ActivityRecorder,
  ActivitySession
} from '../apps/mobile/src/activity-recorder-core.ts';
import {
  createActivitySyncCoordinator,
  samplesToChunks
} from '../apps/mobile/src/activity-sync.ts';
import { MobileApiClient } from '../apps/mobile/src/api-client.ts';
import { createAuthStorage } from '../apps/mobile/src/auth-storage-core.ts';

const hash = (input: string) => createHash('sha256').update(input).digest('hex');
const report = async (count: number, resumed: boolean) => {
  const samples = Array.from({ length: count }, (_, i) => ({
    latitude: i / 100_000,
    longitude: Math.cos(i / 20) / 100_000,
    recordedAt: new Date(1_800_000_000_000 + i * 1_000).toISOString(),
    accuracy: i % 19 ? 8 : null,
    altitude: i % 13 ? 20 + (i % 9) : null,
    heartRateBpm: i % 5 ? 125 + (i % 15) : null,
    mocked: i % 197 === 0
  }));
  const session = {
    id: 'benchmark',
    accountId: 'runner',
    remoteId: 'remote',
    state: 'queued',
    uploadsAltitude: true
  } as ActivitySession;
  const recorder = {
    samples: async () => samples,
    transition: async () => true,
    get: async () => session,
    setRemoteStatus: async () => {}
  } as unknown as ActivityRecorder;
  const auth = createAuthStorage({
    getItemAsync: async () =>
      JSON.stringify({
        accessToken: `${btoa(JSON.stringify({ sub: session.accountId }))}.signature`,
        refreshToken: 'benchmark',
        expiresInSeconds: 900
      }),
    setItemAsync: async () => {},
    deleteItemAsync: async () => {}
  });
  const checksums = samplesToChunks(samples, true).map((chunk) => hash(canonicalJson(chunk)));
  const expected = hash(checksums.join(''));
  const missingSequences = checksums.map((_, i) => i).filter((i) => !resumed || i % 2 === 0);
  let uploaded = 0;
  const api = new MobileApiClient(
    'https://benchmark.invalid',
    async (url, init) => {
      if (init?.method === 'GET') return Response.json({ status: 'received', missingSequences });
      if (init?.method === 'PUT') {
        const sequence = missingSequences[uploaded++]!;
        assert.equal(new Headers(init.headers).get('x-chunk-checksum'), checksums[sequence]);
        return new Response(null, { status: 204 });
      }
      assert(String(url).endsWith('/finalize'));
      assert.equal(JSON.parse(String(init?.body)).checksum, expected);
      return Response.json({ status: 'derived' });
    },
    auth
  );
  const coordinator = createActivitySyncCoordinator(api, recorder);
  const elapsed: number[] = [];
  for (let i = -2; i < 9; i++) {
    uploaded = 0;
    const start = performance.now();
    const result = await coordinator.sync(session);
    if (i >= 0) elapsed.push(performance.now() - start);
    assert.equal(result.status?.status, 'derived');
    assert.equal(uploaded, missingSequences.length);
  }
  elapsed.sort((a, b) => a - b);
  console.log({ count, resumed, uploaded, medianMs: elapsed[4]!.toFixed(3) });
};

const main = async () => {
  for (const count of [7_200, 28_800])
    for (const resumed of [false, true]) await report(count, resumed);
};
void main();
