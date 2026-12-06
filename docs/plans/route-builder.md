# Route builder: tap to plan a run, then follow it

Status: proposed (2026-12-04). Nothing here is built yet.

The runner taps points on the map. Each tap adds a stop, and the app draws a
street-following path to it from the previous stop. A distance badge sits at
the end, and undo, redo, clear and done are always one tap away. A search box
adds a named place as a stop. Done saves the plan or starts a run with it. On
the run, the plan is the guide line: progress along it, a nudge when you leave
it, and "Route complete" at the end. A plan that closes back on its start is a
Turf loop, and the run claims ground the normal way.

## What already exists, and what doesn't

| Need                                  | Today                                                                                                                              | Gap                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Map, tap events, line layers, 3D/2D   | MapLibre RN, `MapSurface`, `LocalGeoJsonLayers`, the new 2D/3D toggle                                                              | Add a tap handler and stop markers                      |
| Drawing a route on the live run       | `RouteGuide` in `route-preview-model.ts`, drawn by `ActivityRecording` as a dashed reference                                       | Progress, off-route cue, completion                     |
| Route length, bounds, camera fit      | `route-draw-model.ts` (`routeLength`, `routeBounds`)                                                                               | None                                                    |
| **Street routing between two points** | **None.** Quest legs are straight lines (`quest-map-model.ts` says so), and `territory-recommendation.ts` notes there is no router | A pedestrian router: the core new dependency            |
| Place search                          | ADR-0004: curated place catalog plus server-proxied Nominatim. No search endpoint is wired up yet                                  | A proxied, cached search endpoint                       |
| Routing service                       | `infra/compose.yaml` has a pinned Valhalla 3.5.1 under the `routing` profile, with no tiles                                        | A tile build and a deployed instance                    |
| Claims from a loop                    | `territory-claim-routes.ts`, server-authoritative                                                                                  | None: a planned loop is claimed from the real GPS trace |

## Decisions to make first

1. **Router: self-hosted Valhalla (recommended), or a hosted API.**
   - _Valhalla, self-hosted beside the API._ It is already pinned in compose, has a
     good pedestrian costing model, and routes through several stops in one call.
     Runners' tapped points never leave our network: they are coordinates, and
     often of someone's home (see the privacy rules in CLAUDE.md and ADR-0014).
     It needs a tile build and a small always-on service (cost below).
   - _Hosted (OpenRouteService, GraphHopper, Stadia)._ No infrastructure and
     quick to start, but every tapped point goes to a third party, free tiers
     are capped (roughly 500 to 2,000 requests a day), and commercial use moves
     to paid plans. Mapbox and Google Directions are out: their terms tie
     results to their own maps, and we draw with MapLibre and OpenFreeMap.
2. **Saved plans: yes or no for v1.** Saving needs a table, an API, deletion
   under ADR-0012, and private-by-default visibility (ADR-0015). "Run it now"
   with no saving is about half the server work.
3. **Turn-by-turn voice cues: v1 or later.** `expo-speech` is a native module,
   so it needs a new app build rather than a JS-only update. A visual "next
   turn" line needs nothing native.
4. **Does finishing a plan earn anything?** Recommendation: not in v1. A
   planned route is a reference, like a suggested route
   (`route-preview-model.ts`: "a suggestion is a reference, never an
   instruction"). Claims and XP still come only from the real trace, on the
   server. If completion ever earns something, the server must check the trace
   against the plan; the client never decides it.

Write the outcome as **ADR-0019 (planned routes and street routing)**. It
updates the note in `territory-recommendation.ts` that the deployment has no
router, and it amends the cost forecast, as `docs/cost-model.md` requires
before Valhalla is enabled (ADR-0010 bands).

## Phase 1: routing service (about 2 to 3 days)

1. **Extract.** Cut the Mumbai Metropolitan Region from Geofabrik's _India,
   Western Zone_ extract with `osmium extract --bbox` (roughly 72.75–73.35 E,
   18.85–19.50 N). Expect tens of MB of PBF. OSM data is ODbL: the map already
   carries OpenStreetMap attribution, and the routing source gets the same
   credit on the about screen.
2. **Tiles.** Build with the pinned Valhalla image (`valhalla_build_tiles`) in a
   CI job or a one-off script under `infra/routing/`, producing a tar of a few
   hundred MB. Publish it to private object storage and point
   `VALHALLA_TILE_URLS` at it. Rebuild monthly: Mumbai's streets change, and a
   stale graph routes people into a closed lane.
3. **Deploy.** Run one Valhalla service on the API's private network, never
   publicly exposed (`infra/README.md` already says so). 1 GB RAM limit, as in
   compose; a `/status` health check; a three-second request timeout from the
   API.
4. **Costing.** Use `pedestrian` with ferries off, a preference for walkways
   and footpaths, and highways avoided. Check Mumbai specifics by hand:
   railway crossings must use foot over-bridges and subways (OSM tags them,
   but not everywhere), and gated societies are often tagged `access=private`.
   Keep a short list of known-bad legs as regression fixtures.

## Phase 2: API (about 3 days; 5 with saved plans)

Follow the usual route pattern: 503 without a database, `requireAccount`,
TypeBox schemas in `@runsphere/contracts`.

- `POST /v1/route-plans/legs`, with body `{ from: [lng, lat], to: [lng, lat] }`.
  Returns `{ path: [lng, lat][], distanceMetres, estimatedSeconds }`, the path
  simplified to roughly 5 m tolerance.
  - One leg per call. A new tap only routes its own leg, so undo is free and a
    long plan never re-routes from scratch.
  - Refuse points outside the MMR box, legs over 5 km and plans over 42 km,
    with copy that follows `docs/voice.md` ("That stop is too far from the
    last one. Try somewhere closer.").
  - Snap a tap on a building or water to the nearest walkable street
    (Valhalla's search radius). Answer 422 when there's nothing walkable
    nearby.
- **Rate limit** in `rate-limit.ts`: about 60 legs a minute per account,
  enough for fast tapping, and a cap per day.
- **Privacy:** add the request body's coordinates to `pinoRedactionPaths`.
  Never log or keep a leg request. Without saved plans, nothing is stored.
- **Place search:** `GET /v1/places/search?q=`, per ADR-0004. Search the
  curated catalog first, then a server-side Nominatim call that identifies the
  app, cached by query. Search only on submit, never as you type: Nominatim's
  usage policy forbids autocomplete and limits us to 1 request a second.
- **Saved plans (if chosen):** migration `NNN_route_plans.sql` (the next free number; `070` is taken by wearables) with
  `account_id`, `name`, a `geography(LineString)` path, stops as JSON,
  distance, closed-loop flag and timestamps. `ON DELETE CASCADE` from the
  account so ADR-0012 deletion covers it. Private by default; sharing follows
  ADR-0015 and privacy-zone trimming (ADR-0002) before anyone else sees it.
  CRUD endpoints with a cap of about 50 plans per account.

## Phase 3: builder screen (about 5 to 7 days)

`apps/mobile/src/screens/RouteBuilderScreen.tsx`, with all logic in
`route-builder-model.ts` and unit tests beside it.

- **Model.** The state is `stops[]` plus `legs[]`, where each leg is a path
  plus its distance. Edits are commands (add stop, remove stop, close loop,
  clear), so undo and redo are two stacks. The total distance is the sum of
  the legs.
- **Tapping.** `Map` `onPress` adds a stop. A dashed straight line shows at
  once. The leg request is sent with an `AbortController` so a fast second tap
  or an undo cancels the first. The routed path then replaces the dashed line.
  A failed leg keeps the stop, marks the leg as unrouted, and lets you tap to
  retry.
- **Drawing.**
  - The planned line in a new `world.route.planned` colour in both palettes. It
    must not be lime (lime is your trace and your turf); a violet or magenta
    at 3:1 or better on the ground, checked in `theme.test.ts`.
  - Direction arrows via a symbol layer with `symbol-placement: line`, plus a
    small arrow image registered with the map.
  - Numbered stop markers and a distance badge at the last stop.
- **Controls.**
  - Undo, redo and Done (✓) at the bottom.
  - Clear (✕), 2D/3D and recenter on the right. `MapSurface` already has
    the last two.
  - "Back to start" closes the loop. For Turf, show "Closed loop: this can
    claim ground" once it's closed.
  - Search adds a place as the next stop.
- **Accessibility.** A map isn't usable by screen reader, so a "Stops" sheet
  lists every stop with remove, move up and move down. The plan stays usable
  without touching the map.
- **Entry points.** "Plan a route" on the Run tab's pre-run screen, and from
  the Map tab. Done offers "Run it now" and, if saved plans exist, "Save".

## Phase 4: following it on a run (about 4 to 5 days)

- Hand the plan to `ActivityRecording` as a `RouteGuide`. It already draws as a
  dashed reference under your trace.
- **Progress.** Project each GPS fix onto the plan's line (pure function in
  `packages/domain` or the model) and show distance done and distance left.
  This is cheap: one projection per fix, a few hundred segments at most.
- **Off route.** If you're more than 40 m from the line for three fixes in a
  row, show a calm cue: "Your route is 120 m to your left." Offer "Re-plan from
  here", which requests one leg from where you are to the next unpassed stop.
  Never auto-reroute mid-run without asking.
- **Next turn.** Show a next-turn line from Valhalla's maneuvers. Voice is
  optional and needs `expo-speech` (see decision 3).
- **Completion.** "Route complete" when the trace has covered 90% or more of
  the plan within the corridor. It's shown in the run summary and is cosmetic
  only (see decision 4).

## Phase 5: QA and rollout (about 3 days)

- Unit tests for the builder model (undo/redo, cancel, closing the loop),
  projection and progress, and the API's validation and error mapping
  against a stubbed Valhalla.
- A PostGIS integration test for saved plans, if built.
- A small Valhalla fixture graph in CI, or a recorded-response stub.
- Copy checked against `docs/voice.md`; `voice-copy.test.ts` must pass.
- Device checks on a mid-range Android: tap latency and line drawing in both
  themes, in 2D and 3D.
- Ship behind a `ROUTE_BUILDER_ENABLED` flag in `launch-features.ts`, to the
  closed-test group first.

**Total: about 3 to 4 weeks for one developer.** Without saved plans and voice,
2.5 to 3 weeks.

## Overhead

| Area                   | Cost                                                                                                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Money                  | One Valhalla service: about 0.5–1 GB RAM, near-zero CPU at idle, a few hundred MB of disk. On usage-priced hosting like Railway, roughly ₹300–1,000 a month (check current pricing). Tile storage and egress are negligible. A hosted API is ₹0 up to its free cap, then a paid plan. |
| Budget process         | ADR-0010: an amended forecast before enabling Valhalla, as `docs/cost-model.md` requires. Likely still in the green band.                                                                                                                                                             |
| Ops                    | A monthly tile rebuild (scripted), a health check and an alert. One more service to watch.                                                                                                                                                                                            |
| API load               | A leg is about 10–50 ms of Valhalla CPU. Even 1,000 runners planning 3 routes a day with 10 taps each is about 30k small requests a day: trivial.                                                                                                                                     |
| App size               | Nothing new without voice cues. Voice adds `expo-speech` and a native build.                                                                                                                                                                                                          |
| Phone battery and data | Building: a few KB per leg. On the run: one line layer and one projection per GPS fix, so nothing measurable beside GPS itself.                                                                                                                                                       |
| Privacy                | Tapped points stay inside our network (with self-hosting) and are never logged. Saved plans are private by default, deleted with the account, and trimmed by privacy zones before sharing.                                                                                            |
| Data quality           | OSM in Mumbai is good on main roads and patchy on lanes, foot over-bridges and private colonies. Some legs will be wrong. The copy says the route is a suggestion, and the known-bad fixtures catch regressions.                                                                      |

## Risks

- **Bad legs in dense areas.** Mitigate with `access=private` handling, tested
  railway crossings, and a "report this leg" action later.
- **Safety after dark.** Out of scope, as with suggested routes. Don't claim a
  planned route is safe; the copy says it's a suggestion.
- **Cheating.** A plan earns nothing by itself. Claims and XP stay on the
  server and come from the real trace (`run-integrity.ts` still decides).
- **Router down.** The builder says "Can't plan routes right now" and
  everything else keeps working. Following an already-planned route needs no
  router.
