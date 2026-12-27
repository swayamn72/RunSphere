import { computeRunMetrics, type RunMetricsPoint } from '@runsphere/domain';
import type {
  ActivitySession,
  RecorderDatabase,
  SampleDisposition
} from './activity-recorder-core';

const RAW_SAMPLE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1_000;

// A remote ID alone can mean just one chunk made it. Older processed rows
// without a known outcome must wait for a refresh. Only use the last update
// as a conservative fallback when a legacy recording has no finish time.
const expired = `state = 'processed' AND remote_id IS NOT NULL
  AND remote_status IN ('derived', 'rejected', 'deleted')
  AND julianday(coalesce(completed_at, updated_at)) <= julianday(?)`;

type Run = Pick<ActivitySession, 'id' | 'accountId'>;

/** One run at a time, including on the first open after an upgrade (ADR-0025). */
export async function purgeExpiredSamples(database: RecorderDatabase, run?: Run): Promise<void> {
  const cutoff = new Date(Date.now() - RAW_SAMPLE_LIFETIME_MS).toISOString();
  const due = await database.getAllAsync<Run & { needsMetrics: number; marksPauses: number }>(
    `SELECT id, account_id AS accountId, upload_after_pause AS marksPauses,
       (remote_status = 'derived' AND device_metrics IS NULL) AS needsMetrics
     FROM recorded_activities WHERE ${expired}
       ${run ? 'AND id = ? AND account_id = ?' : ''}
       AND EXISTS (SELECT 1 FROM activity_location_samples
                   WHERE activity_id = recorded_activities.id)`,
    cutoff,
    ...(run ? [run.id, run.accountId] : [])
  );
  for (const { id, accountId, needsMetrics, marksPauses } of due) {
    if (needsMetrics) {
      // Older runs may have no server splits. Keep the same coordinate-free
      // result as the finish screen, with only the mean and peak heart rate.
      const rows = await database.getAllAsync<
        Omit<RunMetricsPoint, 'afterPause'> & { disposition: SampleDisposition }
      >(
        `SELECT recorded_at AS recordedAt, latitude, longitude, accuracy AS accuracyMeters,
                altitude AS altitudeMeters, heart_rate_bpm AS heartRateBpm, disposition
         FROM activity_location_samples WHERE activity_id = ? ORDER BY recorded_at`,
        id
      );
      if (!rows.length) continue;
      // The same pauses the upload marked, or these splits would differ (B38).
      const points = rows.map(({ disposition, ...point }): RunMetricsPoint =>
        marksPauses && disposition === 'resume-anchor' ? { ...point, afterPause: true } : point
      );
      await database.runAsync(
        `UPDATE recorded_activities SET device_metrics = ?
         WHERE id = ? AND account_id = ? AND ${expired}
           AND remote_status = 'derived' AND device_metrics IS NULL`,
        JSON.stringify(computeRunMetrics(points)),
        id,
        accountId,
        cutoff
      );
    }
    // Recheck eligibility in the delete itself. A crash after saving the
    // summary leaves the points for the next sweep, without losing splits.
    await database.runAsync(
      `DELETE FROM activity_location_samples WHERE activity_id IN (
         SELECT id FROM recorded_activities WHERE id = ? AND account_id = ? AND ${expired}
           AND (remote_status <> 'derived' OR device_metrics IS NOT NULL)
       )`,
      id,
      accountId,
      cutoff
    );
  }
}
