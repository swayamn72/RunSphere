/**
 * Privacy zones cut route lines, not only the GPS points inside them.
 *
 * Derivation drops every point within 200 m of a zone, but a line drawn
 * between two kept points on either side of a zone (after a GPS gap, say) can
 * still pass straight through it. And a zone added after a run was derived
 * never touched the stored route at all. ADR-0002 says zones apply before any
 * activity geometry is shared, so the line itself is cut: at derivation, and
 * again on every read that shows a route to anybody.
 *
 * The cover is a geography buffer, which PostGIS draws as a polygon inscribed
 * in the true circle. A few metres of margin over the 200 m point trim keep
 * the cut at least as wide as the trim.
 */
export const PRIVACY_ZONE_LINE_MARGIN_METRES = 205;

/**
 * SQL that is true when `path` comes near one of the account's current zones.
 * A timed ghost can't be cut in two, so the map and the race both treat such a
 * path as absent. One fragment, so the two can't disagree.
 */
export const nearPrivacyZoneSql = (path: string, accountId: string): string => `EXISTS (
  SELECT 1 FROM privacy_zones zone
  WHERE zone.account_id = ${accountId}
    AND ST_DWithin(zone.geometry::geography, (${path})::geography,
      ${PRIVACY_ZONE_LINE_MARGIN_METRES}))`;

/**
 * SQL for `route` with every part near one of the account's current zones
 * removed. NULL when nothing is left. Unchanged when no zone is near it, which
 * also keeps `ST_Union` over no rows (NULL) from erasing every route.
 *
 * Both arguments are SQL expressions, interpolated as written: pass column
 * names or bind placeholders, never user input.
 */
export const zoneClippedRouteSql = (route: string, accountId: string): string => `(
  SELECT CASE WHEN clipped IS NULL OR ST_IsEmpty(clipped) THEN NULL ELSE clipped END
  FROM (
    SELECT CASE WHEN inputs.cover IS NULL THEN inputs.route
      ELSE ST_Multi(ST_CollectionExtract(ST_Difference(inputs.route, inputs.cover), 2)) END AS clipped
    FROM (
      SELECT zone_route.route,
        (SELECT ST_Union(ST_Buffer(zone.geometry::geography,
            ${PRIVACY_ZONE_LINE_MARGIN_METRES}, 'quad_segs=16')::geometry)
         FROM privacy_zones zone
         WHERE zone.account_id = ${accountId}
           AND ST_DWithin(zone.geometry::geography, zone_route.route::geography,
             ${PRIVACY_ZONE_LINE_MARGIN_METRES})) AS cover
      FROM (SELECT ${route} AS route) zone_route
    ) inputs
  ) result
)`;
