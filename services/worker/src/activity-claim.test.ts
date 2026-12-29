import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';

const processActivity = vi.fn(async () => undefined);
vi.mock('@runsphere/application/activity', () => ({ processActivity }));

const { processNextActivity } = await import('./worker.js');

describe('claiming a finalized run', () => {
  it('closes the event of a run derived before a crash instead of leaving it queued', async () => {
    // The derivation committed, then the worker stopped before marking the
    // event processed. The run is no longer `validating`, so the claim must
    // not depend on that status, or nothing ever picks the event up again.
    const queries: { sql: string; params: unknown[] }[] = [];
    const db = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        return sql.includes('RETURNING id, aggregate_id, attempts')
          ? { rows: [{ id: 'event-1', aggregate_id: 'run-1', attempts: 1 }] }
          : { rows: [] };
      })
    } as unknown as Database;

    await expect(processNextActivity(db)).resolves.toBe(true);

    expect(queries[0]!.sql).not.toContain("status = 'validating'");
    expect(processActivity).toHaveBeenCalledWith(db, 'run-1');
    expect(queries.at(-1)).toEqual({
      sql: 'UPDATE outbox_events SET processed_at = now() WHERE id = $1',
      params: ['event-1']
    });
  });
});
