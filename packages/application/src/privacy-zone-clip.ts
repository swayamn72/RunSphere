/**
 * Current privacy zones cut route lines, not only the GPS points inside them.
 *
 * Zone geometry is already the promised 200 m circle. Clipping from its centre
 * and declared radius avoids buffering that circle a second time, which would
 * silently expand protection to roughly 405 m.
 */
export const PRIVACY_ZONE_LINE_MARGIN_METRES = 5;

const zoneDistanceSql = (zone: string): string =>
  `${zone}.radius_meters + ${PRIVACY_ZONE_LINE_MARGIN_METRES}`;

/** True when `path` comes near an account's current privacy zones. */
export const nearPrivacyZoneSql = (path: string, accountId: string): string => `EXISTS (
  SELECT 1 FROM privacy_zones zone
  WHERE zone.account_id = ${accountId}
    AND ST_DWithin((${path})::geography, zone.center::geography, ${zoneDistanceSql('zone')})
)`;

/**
 * Cut `route` by an account's current zones. Arguments are SQL expressions,
 * supplied only by trusted callers as columns or bind placeholders.
 */
export const zoneClippedRouteSql = (route: string, accountId: string): string => `(
  SELECT CASE WHEN clipped IS NULL OR ST_IsEmpty(clipped) THEN NULL ELSE clipped END
  FROM (
    SELECT CASE WHEN inputs.cover IS NULL THEN inputs.route
      ELSE ST_Multi(ST_CollectionExtract(ST_Difference(inputs.route, inputs.cover), 2)) END AS clipped
    FROM (
      SELECT zone_route.route,
        (SELECT ST_Union(ST_Buffer(zone.center::geography, ${zoneDistanceSql('zone')}, 'quad_segs=16')::geometry)
         FROM privacy_zones zone
         WHERE zone.account_id = ${accountId}
           AND ST_DWithin(zone_route.route::geography, zone.center::geography, ${zoneDistanceSql('zone')})) AS cover
      FROM (SELECT ${route} AS route) zone_route
    ) inputs
  ) result
)`;
