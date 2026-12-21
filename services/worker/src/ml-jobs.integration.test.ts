import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import { ML_TRAINING_SET_FLOOR } from '@runsphere/domain';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { processMlFeatureExtraction, processMlLabelRefresh } from './ml-feature-extractor-job.js';
import { processAnticheatRetrain } from './ml-retrain-job.js';

/**
 * The ML worker jobs against real PostgreSQL: which runs get features, what
 * their labels become, and what a proposal counts. Other suites share this
 * database, so these runs are created older than any real one: the extractor
 * takes the oldest first.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
let account = '';

beforeAll(async () => {
  if (!enabled) return;
  await migrate(db);
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`ml-jobs-${randomUUID()}@example.test`]
  );
  account = created.rows[0]!.id;
});
const clear = async () => {
  await db.query('DELETE FROM territory_claims WHERE account_id = $1', [account]);
  await db.query('DELETE FROM activity_submissions WHERE account_id = $1', [account]);
  await db.query("DELETE FROM ml_models WHERE version LIKE 'jobtest_%'");
};
beforeEach(async () => {
  if (enabled) await clear();
});
afterAll(async () => {
  if (enabled) {
    await clear();
    await db.query('DELETE FROM accounts WHERE id = $1', [account]);
  }
  await db.end();
});

const at = (second: number, year = 2026) =>
  new Date(Date.UTC(year, 10, 1, 6, 0, second)).toISOString();
const goodTrace = Array.from({ length: 60 }, (_unused, index) => ({
  latitude: 1 + index * 0.00003,
  longitude: 1,
  recordedAt: at(index),
  accuracyMeters: 5
}));

const makeRun = async (
  options: { status?: string; reason?: string; points?: unknown[]; createdAt?: string } = {}
): Promise<string> => {
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, status,
       rejection_reason, request_fingerprint, created_at)
     VALUES ($1, $2, 'run', $3, $4, 'fixture', $5) RETURNING id`,
    [
      account,
      randomUUID(),
      options.status ?? 'derived',
      options.reason ?? null,
      options.createdAt ?? '2000-01-01T00:00:00Z'
    ]
  );
  const id = inserted.rows[0]!.id;
  const points = options.points ?? goodTrace;
  if (points.length)
    await db.query(
      `INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash, encoding,
         compressed_bytes, uncompressed_bytes)
       VALUES ($1, 0, $2::jsonb, 'fixture', 'identity', 1, 1)`,
      [id, JSON.stringify({ sequence: 0, points })]
    );
  return id;
};
const featuresOf = async (id: string) =>
  (
    await db.query<{ label: string; label_source: string }>(
      'SELECT label, label_source FROM ml_run_features WHERE activity_submission_id = $1',
      [id]
    )
  ).rows[0];
const isSkipped = async (id: string) =>
  (
    await db.query<{ skipped: boolean }>(
      `SELECT ml_features_skipped_at IS NOT NULL AS skipped FROM activity_submissions
       WHERE id = $1`,
      [id]
    )
  ).rows[0]!.skipped;

describePostgis('ML feature extraction', () => {
  it('waits for an upload to finish before reading its trace', async () => {
    const uploading = await makeRun({ status: 'received' });
    const validating = await makeRun({ status: 'validating' });
    const derived = await makeRun();
    const rejected = await makeRun({ status: 'rejected', reason: 'duplicate' });
    const tooLong = await makeRun({ status: 'rejected', reason: 'too_long' });

    await processMlFeatureExtraction({ db });
    expect(await featuresOf(derived)).toBeDefined();
    expect(await featuresOf(rejected)).toBeDefined();
    for (const id of [uploading, validating, tooLong]) {
      expect(await featuresOf(id)).toBeUndefined();
      expect(await isSkipped(id)).toBe(false);
    }

    await db.query("UPDATE activity_submissions SET status = 'derived' WHERE id = $1", [uploading]);
    await processMlFeatureExtraction({ db });
    expect(await featuresOf(uploading)).toBeDefined();
  });

  it('gets past a full batch of runs it can do nothing with', async () => {
    const stuck: string[] = [];
    for (let index = 0; index < 24; index += 1) stuck.push(await makeRun({ points: [] }));
    stuck.push(await makeRun({ points: goodTrace.slice(0, 1) }));
    // 126 years in one run: more seconds than the column holds, so the insert fails.
    const refused = await makeRun({
      points: [{ ...goodTrace[0], recordedAt: at(0, 1900) }, ...goodTrace]
    });
    const newer = await makeRun({ createdAt: '2000-01-02T00:00:00Z' });

    await processMlFeatureExtraction({ db });
    await processMlFeatureExtraction({ db });

    expect(await featuresOf(newer)).toBeDefined();
    for (const id of [...stuck, refused]) {
      expect(await featuresOf(id)).toBeUndefined();
      expect(await isSkipped(id)).toBe(true);
    }
  });
});

describePostgis('refreshing ML labels', () => {
  const claimWith = async (activityId: string): Promise<string> =>
    (
      await db.query<{ lineage_id: string }>(
        `WITH ground AS (SELECT ST_SetSRID(ST_MakeEnvelope(1, 1, 1.002, 1.002), 4326) AS boundary)
         INSERT INTO territory_claims (account_id, activity_id, boundary, centroid, area_sqm,
           distance_metres, duration_seconds, capture_count, lineage_id, season_month)
         SELECT $1, $2, boundary, ST_Centroid(boundary), 40000, 1200, 600, 1,
           gen_random_uuid(), '2000-01' FROM ground RETURNING lineage_id`,
        [account, activityId]
      )
    ).rows[0]!.lineage_id;
  const review = (lineage: string, outcome: string | null) =>
    db.query(
      `INSERT INTO territory_trade_flags (lineage_id, exchanges, pair_share, first_at, last_at,
         reviewed_at, review_outcome)
       VALUES ($1, 3, 0.9, now(), now(), CASE WHEN $2::text IS NOT NULL THEN now() END, $2)`,
      [lineage, outcome]
    );

  it('follows what staff and the integrity rules decided after extraction', async () => {
    const [upheld, dismissed, open, flagged, clean] = [
      await makeRun(),
      await makeRun(),
      await makeRun(),
      await makeRun(),
      await makeRun()
    ] as [string, string, string, string, string];
    await processMlFeatureExtraction({ db });
    expect(await featuresOf(upheld)).toEqual({ label: 'legitimate', label_source: 'rule_based' });

    const lineages = [await claimWith(upheld), await claimWith(dismissed), await claimWith(open)];
    try {
      await review(lineages[0]!, 'upheld');
      await review(lineages[1]!, 'dismissed');
      await review(lineages[2]!, null);
      for (const id of [upheld, flagged])
        await db.query(
          `INSERT INTO run_integrity_flags (activity_id, account_id, verdict, peak_speed_mps,
             average_speed_mps, distance_metres, straightness) VALUES ($1, $2, 'review', 1, 1, 1, 1)`,
          [id, account]
        );

      await processMlLabelRefresh(db);
      const expected = [
        [upheld, 'fraud', 'staff_review'],
        [dismissed, 'legitimate', 'rule_based'],
        [open, 'legitimate', 'rule_based'],
        [flagged, 'suspicious', 'rule_based'],
        [clean, 'legitimate', 'rule_based']
      ] as const;
      for (const [id, label, label_source] of expected)
        expect(await featuresOf(id)).toEqual({ label, label_source });

      expect(await processMlLabelRefresh(db)).toBe(0);
    } finally {
      await db.query('DELETE FROM territory_trade_flags WHERE lineage_id = ANY($1::uuid[])', [
        lineages
      ]);
    }
  });
});

describePostgis('proposing an anti-cheat model from real counts', () => {
  const addFeatures = (
    count: number,
    options: { label?: string; ageDays?: number; version?: string; score?: number } = {}
  ) =>
    db.query(
      `WITH runs AS (
         INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, status,
           request_fingerprint)
         SELECT $1, gen_random_uuid()::text, 'run', 'derived', 'fixture'
         FROM generate_series(1, $2::int) RETURNING id)
       INSERT INTO ml_run_features (activity_submission_id, label, label_source, extracted_at,
         ml_model_version, ml_anomaly_score)
       SELECT id, $3, CASE WHEN $3 = 'fraud' THEN 'staff_review' ELSE 'rule_based' END,
         now() - make_interval(days => $4::int), $5, $6 FROM runs`,
      [
        account,
        count,
        options.label ?? 'legitimate',
        options.ageDays ?? 0,
        options.version ?? null,
        options.score ?? null
      ]
    );

  it('counts the rows the trainer would use, and compares like with like', async () => {
    const others = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ml_run_features
       WHERE label <> 'fraud' AND extracted_at > now() - interval '180 days'`
    );
    // The live model, and one it replaced whose scores must not count.
    await db.query(
      `INSERT INTO ml_models (kind, version, trained_on_runs, proposed_at, promoted_at,
         promoted_by_account_id, retired_at)
       VALUES ('anticheat', 'jobtest_old', 1, now() - interval '90 days',
           now() - interval '90 days', $1, now() - interval '40 days'),
         ('anticheat', 'jobtest_live', 1, now() - interval '40 days',
           now() - interval '40 days', $1, NULL)`,
      [account]
    );
    await addFeatures(1, { version: 'jobtest_live', score: -0.1 });
    await addFeatures(3, { version: 'jobtest_live', score: 0.1 });
    await addFeatures(5, { version: 'jobtest_old', score: -0.9 });
    await addFeatures(20, { label: 'fraud' });
    await addFeatures(20, { ageDays: 200 });
    const missing = ML_TRAINING_SET_FLOOR - Number(others.rows[0]!.count) - 9;
    expect(missing).toBeGreaterThan(1);
    await addFeatures(missing - 1);

    const fetchLike = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        fitted: true,
        version: 'jobtest_new',
        trained_on_runs: ML_TRAINING_SET_FLOOR,
        flag_rate: 0.03,
        metrics: { artifact_sha256: 'b'.repeat(64) }
      })
    }));
    const deps = { db, trainer: { url: 'http://trainer', timeoutMs: 1_000 }, fetchLike };
    expect((await processAnticheatRetrain(deps)).reason).toBe('below_floor');
    expect(fetchLike).not.toHaveBeenCalled();

    await addFeatures(1);
    expect((await processAnticheatRetrain(deps)).reason).toBe('proposed');
    const stored = await db.query(
      `SELECT baseline_flag_rate, promoted_at, metrics->>'artifact_sha256' AS sha
       FROM ml_models WHERE version = 'jobtest_new'`
    );
    expect(stored.rows[0]).toEqual({
      baseline_flag_rate: 0.25,
      promoted_at: null,
      sha: 'b'.repeat(64)
    });
  });
});

describe('the PostGIS gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
