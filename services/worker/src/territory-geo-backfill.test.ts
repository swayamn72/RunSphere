import { expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import { processTerritoryGeoTags } from './territory-geo-backfill.js';

it('moves past a full batch of unknown cells then wraps back to the beginning', async () => {
  const scans: unknown[] = [];
  const query = vi.fn(async (sql: string, values: unknown[]) => {
    if (!sql.includes('FROM territory_claims')) return { rows: [] };
    scans.push(values[1]);
    expect(sql).toContain('id > $2::uuid');
    return {
      rows:
        scans.length === 1
          ? Array.from({ length: 50 }, (_, i) => ({ id: String(i), latitude: 0, longitude: 0 }))
          : []
    };
  });
  const db = { query } as unknown as Database;
  for (let pass = 0; pass < 3; pass++) await processTerritoryGeoTags({ db });
  expect(scans).toEqual([null, '49', null]);
});
