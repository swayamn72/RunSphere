#!/usr/bin/env node
/**
 * Publishes reviewed running loops, which is what route suggestions are drawn
 * from. `curated_routes` ships empty (migration 041): every loop has to be one
 * a person checked on the ground, so this imports reviews and never generates a
 * route.
 *
 * Usage:
 *   DATABASE_URL=... REVIEWER_EMAIL=... node scripts/data/import-reviewed-routes.mjs routes.json
 *
 * `REVIEWER_EMAIL` is the account that signs for the review. The file:
 *   { "routes": [ {
 *       "key": "bandra-reclamation-3k",        // stable across re-imports
 *       "name": "Reclamation loop",
 *       "familyKey": "bandra-reclamation",     // one suggestion per family
 *       "coordinates": [[lng, lat], ...],      // closed: first equals last
 *       "surface": "paved" | "track" | "trail" | "mixed",
 *       "lit": true,
 *       "trafficExposure": "none" | "low" | "moderate",
 *       "accessibility": "step-free" | "mixed" | "unknown",
 *       "cityTag": "Mumbai", "countryTag": "IN",
 *       "reviewedAt": "2026-12-01T00:00:00.000Z",
 *       "reviewNote": "optional",
 *       "provenance": { "source": "walked by the reviewer" }
 *   } ] }
 *
 * A review lasts 30 days (`product.md`): after that the loop stops being
 * suggested until it's imported again with a newer `reviewedAt`. A withdrawn
 * loop comes back only with a review made after it was withdrawn.
 */
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const REVALIDATE_DAYS = 30;
const { Client } = pg;

const [input] = process.argv.slice(2);
const reviewerEmail = process.env.REVIEWER_EMAIL?.trim().toLowerCase();
if (!input || !process.env.DATABASE_URL || !reviewerEmail) {
  console.error(
    'Usage: DATABASE_URL=... REVIEWER_EMAIL=... node scripts/data/import-reviewed-routes.mjs <routes.json>'
  );
  process.exit(1);
}
const payload = JSON.parse(await readFile(input, 'utf8'));
if (!Array.isArray(payload.routes) || payload.routes.length === 0)
  throw new Error('Expected { routes: [...] } with at least one route.');

const isPoint = (value) =>
  Array.isArray(value) &&
  value.length === 2 &&
  Number.isFinite(value[0]) &&
  Number.isFinite(value[1]) &&
  Math.abs(value[0]) <= 180 &&
  Math.abs(value[1]) <= 90;

/** Everything a reviewer has to have an opinion on, checked before any write. */
const problemWith = (route) => {
  for (const field of ['key', 'name', 'familyKey', 'cityTag', 'countryTag'])
    if (typeof route[field] !== 'string' || !route[field].trim()) return `${field} is missing`;
  const points = route.coordinates;
  if (!Array.isArray(points) || points.length < 4 || !points.every(isPoint))
    return 'coordinates must be at least four [longitude, latitude] pairs';
  const [first, last] = [points[0], points[points.length - 1]];
  if (first[0] !== last[0] || first[1] !== last[1])
    return 'the loop is not closed: the last point must equal the first';
  if (!['paved', 'track', 'trail', 'mixed'].includes(route.surface)) return 'surface is invalid';
  if (typeof route.lit !== 'boolean') return 'lit must be true or false';
  if (!['none', 'low', 'moderate'].includes(route.trafficExposure))
    return 'trafficExposure is invalid';
  if (!['step-free', 'mixed', 'unknown'].includes(route.accessibility))
    return 'accessibility is invalid';
  if (!route.provenance || typeof route.provenance !== 'object') return 'provenance is missing';
  const reviewedAt = Date.parse(route.reviewedAt);
  if (!Number.isFinite(reviewedAt)) return 'reviewedAt is missing';
  if (reviewedAt > Date.now()) return 'reviewedAt is in the future';
  if (reviewedAt < Date.now() - REVALIDATE_DAYS * 86_400_000)
    return `the review is more than ${REVALIDATE_DAYS} days old`;
  return undefined;
};

for (const route of payload.routes) {
  const problem = problemWith(route);
  if (problem) throw new Error(`Route ${route.key ?? '<unknown>'}: ${problem}.`);
}

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query('BEGIN');
  const reviewer = await client.query(
    'SELECT id FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL',
    [reviewerEmail]
  );
  if (!reviewer.rows[0]) throw new Error('No account has the REVIEWER_EMAIL address.');

  for (const route of payload.routes) {
    const saved = await client.query(
      `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($4), 4326) AS path)
       INSERT INTO curated_routes AS existing
         (stable_key, name, family_key, path, start_point, distance_metres, city_tag, country_tag,
          surface, lit, traffic_exposure, accessibility, provenance, reviewed_by_account_id,
          reviewed_at, review_note, status, published_at, revalidate_after)
       SELECT $1, $2, $3, line.path, ST_StartPoint(line.path), ST_Length(line.path::geography),
         $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13::timestamptz, $14, 'published', now(),
         $13::timestamptz + make_interval(days => $15)
       FROM line
       ON CONFLICT (stable_key) DO UPDATE SET name = EXCLUDED.name,
         family_key = EXCLUDED.family_key, path = EXCLUDED.path,
         start_point = EXCLUDED.start_point, distance_metres = EXCLUDED.distance_metres,
         city_tag = EXCLUDED.city_tag, country_tag = EXCLUDED.country_tag,
         surface = EXCLUDED.surface, lit = EXCLUDED.lit,
         traffic_exposure = EXCLUDED.traffic_exposure, accessibility = EXCLUDED.accessibility,
         provenance = EXCLUDED.provenance,
         reviewed_by_account_id = EXCLUDED.reviewed_by_account_id,
         reviewed_at = EXCLUDED.reviewed_at, review_note = EXCLUDED.review_note,
         status = 'published', published_at = now(), withdrawn_at = NULL,
         withdrawn_reason = NULL, revalidate_after = EXCLUDED.revalidate_after
       WHERE existing.withdrawn_at IS NULL OR existing.withdrawn_at < EXCLUDED.reviewed_at
       RETURNING round(distance_metres) AS distance_metres`,
      [
        route.key,
        route.name,
        route.familyKey,
        JSON.stringify({ type: 'LineString', coordinates: route.coordinates }),
        route.cityTag,
        route.countryTag,
        route.surface,
        route.lit,
        route.trafficExposure,
        route.accessibility,
        JSON.stringify(route.provenance),
        reviewer.rows[0].id,
        route.reviewedAt,
        route.reviewNote ?? null,
        REVALIDATE_DAYS
      ]
    );
    if (!saved.rows[0])
      throw new Error(`Route ${route.key} was withdrawn after this review. Review it again.`);
    console.log(`  ${route.key}: ${saved.rows[0].distance_metres} m`);
  }
  await client.query('COMMIT');
  console.log(`Published ${payload.routes.length} reviewed route(s).`);
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
