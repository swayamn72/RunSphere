import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import { buildApp } from './app.js';
import { createAccessToken } from './auth.js';
import { createQuestRecommender, readQuestRecommenderConfig } from './quest-recommender.js';

const input = { interactions: [{ questId: 'done', weight: 2 }], questIds: ['a', 'b'] };
const answering = (body: unknown, ok = true) =>
  vi.fn(() => Promise.resolve({ ok, status: ok ? 200 : 500, json: () => Promise.resolve(body) }));

describe('configuring the recommender', () => {
  it('is unconfigured without its own URL, whatever the scorer has', () => {
    expect(readQuestRecommenderConfig({ ML_SCORER_URL: 'http://ml' })).toBeUndefined();
    expect(readQuestRecommenderConfig({ ML_RECOMMENDER_URL: ' ' })).toBeUndefined();
  });

  it('shares the scorer token and waits 800 ms by default', () => {
    expect(
      readQuestRecommenderConfig({ ML_RECOMMENDER_URL: 'http://ml', ML_SCORER_TOKEN: 'secret' })
    ).toEqual({ url: 'http://ml', token: 'secret', timeoutMs: 800 });
    const timeout = (value: string) =>
      readQuestRecommenderConfig({
        ML_RECOMMENDER_URL: 'http://ml',
        ML_RECOMMENDER_TIMEOUT_MS: value
      })?.timeoutMs;
    expect(timeout('250')).toBe(250);
    expect(timeout('soon')).toBe(800);
  });
});

describe('asking the recommender', () => {
  it('sends the contract the service reads', async () => {
    const fetchLike = answering({ scores: { a: 0.4 }, model_version: 'recommend_v1' });
    const recommend = createQuestRecommender(
      { url: 'http://ml/', token: 'secret', timeoutMs: 800 },
      fetchLike as never
    );

    await expect(recommend(input)).resolves.toEqual(new Map([['a', 0.4]]));
    const [url, init] = fetchLike.mock.calls[0] as unknown as [
      string,
      { body: string; headers: Record<string, string> }
    ];
    expect(url).toBe('http://ml/recommend');
    expect(init.headers.authorization).toBe('Bearer secret');
    expect(JSON.parse(init.body)).toEqual({
      interactions: [{ quest_id: 'done', weight: 2 }],
      quest_ids: ['a', 'b']
    });
  });

  it('keeps only numbers, and only for quests it asked about', async () => {
    const recommend = createQuestRecommender(
      { url: 'http://ml', timeoutMs: 800 },
      answering({ scores: { a: 'high', b: -0.1, elsewhere: 1 } }) as never
    );

    await expect(recommend(input)).resolves.toEqual(new Map([['b', -0.1]]));
  });

  it('reads every failure as no scores', async () => {
    const config = { url: 'http://ml', timeoutMs: 10 };
    const failures = [
      answering({ scores: { a: 1 } }, false),
      answering(null),
      answering({ scores: null }),
      answering({ detail: 'nope' }),
      vi.fn(() => Promise.reject(new Error('ECONNREFUSED'))),
      // Never answers: ended by the timeout.
      vi.fn(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) =>
            init.signal.addEventListener('abort', () => reject(new Error('aborted')))
          )
      )
    ];
    for (const fetchLike of failures)
      await expect(createQuestRecommender(config, fetchLike as never)(input)).resolves.toEqual(
        new Map()
      );
  });
});

describe('GET /v1/quests/recommended, wired from the environment', () => {
  const SECRET = 'quest-recommender-test-secret';
  const ME = '00000000-0000-4000-8000-00000000000a';
  const NEAR = '00000000-0000-4000-8000-000000000001';
  const LIKED = '00000000-0000-4000-8000-000000000002';
  const quest = (id: string, away: number, seen = false) => ({
    id,
    title: 'Loop',
    distance_meters: 3_000,
    estimated_active_minutes: 20,
    accessibility: 'step-free',
    away_metres: away,
    seen
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const ask = async (options: { url?: string; interactions: number; allSeen?: boolean }) => {
    vi.stubEnv('ML_RECOMMENDER_URL', options.url ?? '');
    const fetched = answering({ scores: { [LIKED]: 0.9 } });
    vi.stubGlobal('fetch', fetched);
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM published_quest_versions'))
        return {
          rows: [quest(NEAR, 100, options.allSeen), quest(LIKED, 5_000, options.allSeen)]
        };
      if (sql.includes('FROM quest_interactions'))
        return {
          rows: Array.from({ length: options.interactions }, (_unused, index) => ({
            quest_version_id: `done-${index}`,
            weight: 1
          }))
        };
      return { rows: [] };
    });
    const app = buildApp({ db: { query } as unknown as Database, authSecret: SECRET });
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/quests/recommended?latitude=19&longitude=72',
        headers: { authorization: `Bearer ${createAccessToken(ME, SECRET)}` }
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as { basis: string; data: { id: string }[] };
      return { fetched, basis: body.basis, ids: body.data.map((entry) => entry.id) };
    } finally {
      await app.close();
    }
  };

  it('ranks by the model once there is enough history, and still shows the rest', async () => {
    const { fetched, basis, ids } = await ask({ url: 'http://ml', interactions: 3 });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fetched.mock.calls)).not.toContain(ME);
    expect({ basis, ids }).toEqual({ basis: 'model', ids: [LIKED, NEAR] });
  });

  it('makes no call when unset, below the cold-start floor, or with nothing left to rank', async () => {
    for (const options of [
      { interactions: 10 },
      { url: 'http://ml', interactions: 2 },
      { url: 'http://ml', interactions: 10, allSeen: true }
    ]) {
      const { fetched, basis } = await ask(options);
      expect(fetched).not.toHaveBeenCalled();
      expect(basis).toBe('proximity');
    }
  });
});
