import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import * as domain from '@runsphere/domain';
import { processMlFeatureExtraction } from './ml-feature-extractor-job.js';

vi.mock('@runsphere/domain', async (original) => {
  const actual = await original<typeof domain>();
  return { ...actual, extractMlRunFeatures: vi.fn(actual.extractMlRunFeatures) };
});

const trace = [0, 1, 2, 3].map((index) => ({
  latitude: 1 + index * 0.00003,
  longitude: 1,
  recordedAt: new Date(Date.UTC(2026, 10, 1, 6, 0, index)).toISOString(),
  accuracyMeters: 5
}));

/** Runs by id, with their points; `fail` throws for one run's feature insert or trace read. */
const fakeDb = (
  runs: Record<string, unknown[]>,
  fail: (sql: string, runId: string) => Error | undefined = () => undefined
) => {
  const skipped: string[] = [];
  const written: string[] = [];
  const query = vi.fn(async (sql: string, values: readonly unknown[] = []) => {
    if (sql.includes('FROM activity_submissions submission'))
      return {
        rows: Object.keys(runs).map((id) => ({ activity_id: id, verdict: null, upheld: false }))
      };
    const id = String(values[0]);
    const error = fail(sql, id);
    if (error) throw error;
    if (sql.includes('FROM activity_chunks')) return { rows: [{ payload: { points: runs[id] } }] };
    if (sql.includes('ml_features_skipped_at')) skipped.push(id);
    if (sql.includes('INSERT INTO ml_run_features')) written.push(id);
    return { rows: [] };
  });
  return { db: { query } as unknown as Database, query, skipped, written };
};
const pgError = (code: string) => Object.assign(new Error('value 19.0760 refused'), { code });

describe('extracting ML features', () => {
  it('reads only finished runs it has not already given up on', async () => {
    const { db, query } = fakeDb({});
    await processMlFeatureExtraction({ db });

    const sql = query.mock.calls[0]![0];
    expect(sql).toContain("submission.status = 'derived'");
    expect(sql).toContain("submission.status = 'rejected'");
    expect(sql).toContain('submission.ml_features_skipped_at IS NULL');
  });

  it('marks a run with no trace or nothing measurable, so it is not read again', async () => {
    const { db, skipped, written } = fakeDb({ empty: [], still: [trace[0]], good: trace });

    await expect(processMlFeatureExtraction({ db })).resolves.toEqual({
      scanned: 3,
      extracted: 1,
      skippedNoTrace: 1,
      skippedUnmeasurable: 1,
      failed: 0
    });
    expect(skipped).toEqual(['empty', 'still']);
    expect(written).toEqual(['good']);
  });

  it('carries on past a run the table refuses, and gives that one up', async () => {
    const { db, skipped, written } = fakeDb({ bad: trace, good: trace }, (sql, id) =>
      id === 'bad' && sql.includes('INSERT') ? pgError('22003') : undefined
    );
    const logger = { info: vi.fn(), error: vi.fn() };

    await expect(processMlFeatureExtraction({ db, logger })).resolves.toMatchObject({
      extracted: 1,
      failed: 1
    });
    expect(written).toEqual(['good']);
    expect(skipped).toEqual(['bad']);
    // The code only: the message can quote the trace.
    expect(logger.error.mock.calls).toEqual([
      ['worker.ml_feature_extraction_failed', { activityId: 'bad', code: '22003' }]
    ]);
  });

  it('gives up a trace the extraction itself breaks on', async () => {
    vi.mocked(domain.extractMlRunFeatures).mockImplementationOnce(() => {
      throw new RangeError('out of range');
    });
    const { db, skipped, written } = fakeDb({ bad: trace, good: trace });

    await processMlFeatureExtraction({ db });
    expect(skipped).toEqual(['bad']);
    expect(written).toEqual(['good']);
  });

  it('keeps a run for the next sweep when the database was the problem', async () => {
    // A dropped connection carries no SQLSTATE; a shutdown does.
    for (const error of [new Error('Connection terminated unexpectedly'), pgError('57P01')]) {
      const { db, skipped } = fakeDb({ run: trace }, (sql) =>
        sql.includes('INSERT') ? error : undefined
      );
      await expect(processMlFeatureExtraction({ db })).resolves.toMatchObject({ failed: 1 });
      expect(skipped).toEqual([]);
    }
  });

  it('carries on when even the marker cannot be written', async () => {
    const { db, written } = fakeDb({ empty: [], good: trace }, (sql) =>
      sql.includes('ml_features_skipped_at') ? new Error('gone') : undefined
    );
    await processMlFeatureExtraction({ db });
    expect(written).toEqual(['good']);
  });
});
