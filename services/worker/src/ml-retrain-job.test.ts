import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import {
  ANTICHEAT_RETRAIN_INTERVAL_DAYS,
  createMlRetrainRunner,
  processAnticheatRetrain,
  processQuestRecommendRetrain,
  readMlTrainerConfig
} from './ml-retrain-job.js';

const NOW = new Date('2026-10-01T00:05:00.000Z');

/**
 * A database that answers each read by the fragment it recognises, so a test
 * says what the world looks like rather than what order the job asks in.
 */
const fakeDb = (world: {
  lastProposalDaysAgo?: number;
  featureRows?: number;
  /** What the live model scored, and how many of those came out below zero. */
  scoredByLive?: number;
  belowZero?: number;
  interactions?: number;
}) => {
  const writes: { sql: string; values: readonly unknown[] | undefined }[] = [];
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    if (sql.includes('INSERT INTO ml_models')) {
      writes.push({ sql, values });
      return { rows: [] };
    }
    if (sql.includes('JOIN ml_models live'))
      return {
        rows: [{ total: String(world.scoredByLive ?? 0), flagged: String(world.belowZero ?? 0) }]
      };
    if (sql.includes('FROM ml_models')) {
      return world.lastProposalDaysAgo === undefined
        ? { rows: [] }
        : {
            rows: [
              { proposed_at: new Date(NOW.getTime() - world.lastProposalDaysAgo * 86_400_000) }
            ]
          };
    }
    if (sql.includes('FROM ml_run_features'))
      return { rows: [{ count: String(world.featureRows ?? 0) }] };
    if (sql.includes('FROM quest_interactions'))
      return { rows: [{ count: String(world.interactions ?? 0) }] };
    return { rows: [] };
  });
  return { query, writes, database: () => ({ query }) as unknown as Database };
};

const trainer = { url: 'http://trainer', timeoutMs: 1_000 };

const trainerAnswering = (body: unknown, ok = true) =>
  vi.fn(() => Promise.resolve({ ok, status: ok ? 200 : 500, json: () => Promise.resolve(body) }));

describe('proposing an anti-cheat model', () => {
  it('does nothing when no training service is configured', async () => {
    const db = fakeDb({ featureRows: 50_000 });

    expect(await processAnticheatRetrain({ db: db.database() }, NOW)).toEqual({
      reason: 'not_configured'
    });
    expect(db.query).not.toHaveBeenCalled();
  });

  it('waits a month between proposals', async () => {
    const db = fakeDb({ lastProposalDaysAgo: ANTICHEAT_RETRAIN_INTERVAL_DAYS - 1 });

    expect((await processAnticheatRetrain({ db: db.database(), trainer }, NOW)).reason).toBe(
      'not_due'
    );
  });

  it('proposes when a month has passed, without waiting for the 1st', async () => {
    // State-driven like the season jobs: a worker that was down on the 1st
    // still proposes when it comes back, instead of skipping the month.
    const db = fakeDb({
      lastProposalDaysAgo: ANTICHEAT_RETRAIN_INTERVAL_DAYS + 3,
      featureRows: 12_000,
      scoredByLive: 1_000,
      belowZero: 40
    });
    const fetchLike = trainerAnswering({
      version: 'anticheat_v2',
      trained_on_runs: 12_000,
      flag_rate: 0.031,
      metrics: { contamination: 0.03 }
    });

    const outcome = await processAnticheatRetrain(
      { db: db.database(), trainer, fetchLike: fetchLike as never },
      NOW
    );

    expect(outcome.reason).toBe('proposed');
    expect(outcome.proposed).toMatchObject({ kind: 'anticheat', version: 'anticheat_v2' });
    // The baseline is the live model's own rate, stored beside the candidate's.
    expect(db.writes[0]?.values?.slice(2, 4)).toEqual([0.031, 0.04]);
  });

  it('stores what the trainer measured untouched, with the advice beside it', async () => {
    // The service checks its file against this hash before serving it.
    const db = fakeDb({ featureRows: 12_000 });
    const metrics = { artifact_sha256: 'a'.repeat(64), holdout: { rows: 10 } };
    await processAnticheatRetrain(
      {
        db: db.database(),
        trainer,
        fetchLike: trainerAnswering({
          fitted: true,
          version: 'v',
          trained_on_runs: 12_000,
          flag_rate: 0.03,
          metrics
        }) as never
      },
      NOW
    );

    const stored = JSON.parse(String(db.writes[0]?.values?.[4]));
    expect(stored).toEqual({ ...metrics, promotable: true, advice: db.writes[0]?.values?.[5] });
  });

  it('never promotes what it proposes', async () => {
    // `ml.md` key constraint 4. The insert names no promotion columns at all,
    // so the row lands unpromoted and a reviewer has to act.
    const db = fakeDb({ featureRows: 12_000 });
    const fetchLike = trainerAnswering({
      version: 'anticheat_v2',
      trained_on_runs: 12_000,
      flag_rate: 0.031
    });

    await processAnticheatRetrain(
      { db: db.database(), trainer, fetchLike: fetchLike as never },
      NOW
    );

    expect(db.writes).toHaveLength(1);
    expect(db.writes[0]?.sql).not.toContain('promoted_at');
    expect(db.writes[0]?.sql).not.toContain('promoted_by_account_id');
  });

  it('records the advice a reviewer will read, rather than acting on it', async () => {
    const db = fakeDb({ featureRows: 12_000 });
    const fetchLike = trainerAnswering({
      version: 'anticheat_bad',
      trained_on_runs: 12_000,
      // `ml.md`'s worked example: a model that suddenly flags 30%.
      flag_rate: 0.3
    });

    const outcome = await processAnticheatRetrain(
      { db: db.database(), trainer, fetchLike: fetchLike as never },
      NOW
    );

    // Still proposed — refusing to record it would hide the degradation.
    expect(outcome.reason).toBe('proposed');
    expect(outcome.proposed?.promotable).toBe(false);
    expect(String(db.writes[0]?.values?.[5])).toContain('describing the fleet, not the fraud');
  });

  it('does not train below the training-set floor', async () => {
    const db = fakeDb({ featureRows: 500 });
    const fetchLike = trainerAnswering({});

    expect(
      (
        await processAnticheatRetrain(
          { db: db.database(), trainer, fetchLike: fetchLike as never },
          NOW
        )
      ).reason
    ).toBe('below_floor');
    expect(fetchLike).not.toHaveBeenCalled();
  });

  it('counts what the trainer trains on: no fraud, and its own window', async () => {
    const db = fakeDb({ featureRows: 500 });
    await processAnticheatRetrain({ db: db.database(), trainer }, NOW);

    const count = db.query.mock.calls.find(([sql]) => sql.includes('FROM ml_run_features'))!;
    expect(count[0]).toContain("label <> 'fraud'");
    expect(count[1]).toEqual(['180 days']);
  });

  it("takes the trainer's own below-floor answer as that, not as an outage", async () => {
    const db = fakeDb({ featureRows: 12_000 });
    const outcome = await processAnticheatRetrain(
      {
        db: db.database(),
        trainer,
        fetchLike: trainerAnswering({
          fitted: false,
          reason: 'below_floor',
          rows: 1_990,
          floor: 2_000
        }) as never
      },
      NOW
    );

    expect(outcome.reason).toBe('below_floor');
    expect(db.writes).toHaveLength(0);
  });

  it('proposes nothing for an anti-cheat model with no flag rate', async () => {
    // Read as zero, it would be advised as safe to promote.
    const db = fakeDb({ featureRows: 12_000 });
    const outcome = await processAnticheatRetrain(
      {
        db: db.database(),
        trainer,
        fetchLike: trainerAnswering({ version: 'v', trained_on_runs: 12_000 }) as never
      },
      NOW
    );

    expect(outcome.reason).toBe('trainer_unavailable');
    expect(db.writes).toHaveLength(0);
  });

  it('proposes nothing when the trainer cannot be reached', async () => {
    const db = fakeDb({ featureRows: 12_000 });

    const outcome = await processAnticheatRetrain(
      { db: db.database(), trainer, fetchLike: trainerAnswering({}, false) as never },
      NOW
    );

    expect(outcome.reason).toBe('trainer_unavailable');
    expect(db.writes).toHaveLength(0);
  });

  it('proposes nothing for an answer with no version in it', async () => {
    const db = fakeDb({ featureRows: 12_000 });

    const outcome = await processAnticheatRetrain(
      {
        db: db.database(),
        trainer,
        fetchLike: trainerAnswering({ trained_on_runs: 12_000 }) as never
      },
      NOW
    );

    expect(outcome.reason).toBe('trainer_unavailable');
  });
});

describe('proposing a quest recommender', () => {
  it('declines while nobody has taken on a quest', async () => {
    const db = fakeDb({ interactions: 0 });

    expect(
      (
        await processQuestRecommendRetrain(
          { db: db.database(), trainer, fetchLike: trainerAnswering({}) as never },
          NOW
        )
      ).reason
    ).toBe('below_floor');
  });

  it('proposes once the fleet has enough interactions', async () => {
    const db = fakeDb({ interactions: 900 });
    const fetchLike = trainerAnswering({
      version: 'recommend_v1',
      trained_on_runs: 900,
      metrics: { factors: 64 }
    });

    const outcome = await processQuestRecommendRetrain(
      { db: db.database(), trainer, fetchLike: fetchLike as never },
      NOW
    );

    expect(outcome.proposed).toMatchObject({ kind: 'quest_recommend', version: 'recommend_v1' });
    expect(db.writes[0]?.sql).not.toContain('promoted_at');
  });

  it('waits a week between proposals', async () => {
    const db = fakeDb({ lastProposalDaysAgo: 3, interactions: 900 });

    expect((await processQuestRecommendRetrain({ db: db.database(), trainer }, NOW)).reason).toBe(
      'not_due'
    );
  });
});

describe('trainer configuration', () => {
  it('is absent without a URL', () => {
    expect(readMlTrainerConfig({})).toBeUndefined();
  });

  it('allows minutes, because fitting is not a request', () => {
    expect(readMlTrainerConfig({ ML_TRAINER_URL: 'http://t' })?.timeoutMs).toBe(300_000);
  });
});

describe('running beside the worker loop', () => {
  /** A trainer that answers only when told to, or when the request is aborted. */
  const heldTrainer = () => {
    let release = () => undefined as void;
    const fetchLike = vi.fn(
      (_url: string, init: { signal?: AbortSignal }) =>
        new Promise((resolve, reject) => {
          release = () => resolve({ ok: false, status: 500, json: async () => ({}) });
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    return { fetchLike, release: () => release() };
  };
  // Only the anti-cheat model is due and big enough.
  const world = { featureRows: 12_000, interactions: 0 };

  it('starts without waiting for the trainer, and one pass at a time', async () => {
    const db = fakeDb(world);
    const { fetchLike, release } = heldTrainer();
    const runner = createMlRetrainRunner({
      trainer: () => trainer,
      fetchLike: fetchLike as never
    });

    expect(runner.start({ db: db.database(), now: NOW })).toBe(true);
    await vi.waitFor(() => expect(fetchLike).toHaveBeenCalledTimes(1));
    expect(runner.start({ db: db.database(), now: NOW })).toBe(false);

    release();
    await runner.idle();
    expect(fetchLike).toHaveBeenCalledTimes(1);
    expect(runner.start({ db: db.database(), now: NOW })).toBe(true);
    await runner.stop();
  });

  it('gives the trainer up on shutdown, and is done with the database when stopped', async () => {
    const db = fakeDb(world);
    const { fetchLike } = heldTrainer();
    const runner = createMlRetrainRunner({
      trainer: () => trainer,
      fetchLike: fetchLike as never
    });
    runner.start({ db: db.database(), now: NOW });
    await vi.waitFor(() => expect(fetchLike).toHaveBeenCalledTimes(1));

    await runner.stop();
    const queries = db.query.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(db.writes).toHaveLength(0);
    expect(db.query.mock.calls).toHaveLength(queries);
  });

  it('does nothing without a trainer', async () => {
    const db = fakeDb(world);
    const runner = createMlRetrainRunner({ trainer: () => undefined });

    expect(runner.start({ db: db.database(), now: NOW })).toBe(false);
    await runner.stop();
    expect(db.query).not.toHaveBeenCalled();
  });

  it('logs a database failure instead of leaving it unhandled, and tries the other model', async () => {
    const logger = { info: vi.fn(), error: vi.fn() };
    const query = vi.fn(async () => {
      throw Object.assign(new Error('password=hunter2'), { code: '57P01' });
    });
    const runner = createMlRetrainRunner({ trainer: () => trainer });
    runner.start({ db: { query } as unknown as Database, logger, now: NOW });
    await runner.idle();

    expect(logger.error.mock.calls).toEqual([
      ['worker.ml_retrain_failed', { kind: 'anticheat', code: '57P01' }],
      ['worker.ml_retrain_failed', { kind: 'quest_recommend', code: '57P01' }]
    ]);
  });
});
