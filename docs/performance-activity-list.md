# Activity list performance

`GET /v1/activities` serves the 100 most recent uploads. The Home and map screens also
use it with `?season=current`. The benchmark measures the unfiltered endpoint.

## Running the comparison

Use a migrated, disposable PostgreSQL/PostGIS database on loopback named
`runsphere_test`. Set `DATABASE_URL` in the shell before running these commands
from the repository root. The benchmark rejects remote hosts and URL parameters.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm migrate
pnpm --filter @runsphere/api exec tsx scripts/benchmark-activity-list.ts
```

For a baseline, copy just the benchmark into the same path in a checkout of
`df6bb09`. Use the same dependencies and local database for both versions.
Each scenario creates its own account, generates synthetic 500-point chunks,
checks the response and deletes the account and its runs. Pending uploads have
chunks 0 and 2. The stress case declares the maximum allowed 10,000 chunks.
Run outside the first nine minutes of a new Kolkata month to keep the synthetic
derived runs entirely inside one season.

## Results

On Windows with Node 22.20.0, pnpm 10.12.1 and local PostGIS, each pass used
eight warm-ups and 41 sequential Fastify injections per scenario. Values are
medians of three passes per version in alternating order. Timings in milliseconds
include token verification, PostgreSQL round trips and response serialization.
Session checks, rate limits, request logging, network transit to the app and
client parsing are excluded. Host load varied between passes.

| Uploads                          | Queries before → after | p50 before → after | p50 decrease | p95 before → after |
| -------------------------------- | ---------------------: | -----------------: | -----------: | -----------------: |
| 20 derived                       |                  1 → 1 |      5.230 → 4.913 |         6.1% |      8.200 → 6.358 |
| 100 derived                      |                  1 → 1 |     13.226 → 6.635 |        49.8% |     16.270 → 8.437 |
| 20 pending                       |                 21 → 1 |     12.088 → 4.148 |        65.7% |     16.343 → 6.438 |
| 100 pending                      |                101 → 1 |     40.233 → 6.535 |        83.8% |     47.454 → 7.668 |
| 90 derived, 10 pending           |                 11 → 1 |     18.580 → 6.633 |        64.3% |     23.003 → 8.628 |
| 20 pending, 10,000 declared each |                 21 → 1 |   230.451 → 76.246 |        66.9% |   306.928 → 94.340 |

The 20-derived case varied from 5.162 to 6.569 ms before and 4.693 to 6.416 ms
after. The ranges overlap substantially, so the smaller gain here is uncertain.

## What changed

- A page of 100 pending uploads previously issued the list query plus 100
  separate queries. The list now reads received sequence numbers in the same
  database snapshot, using the existing unique index on activity and sequence.
  A bounded scan computes missing numbers for both list and sync responses.
  An unknown count omits the field. A complete upload returns an empty array.
- Derived runs have minimum and maximum recorded times. When both are on the
  same side of the Kolkata month boundary, the first point must be on that side
  too. This avoids decompressing the GPS chunk. Older rows without times and
  runs spanning midnight on the first still use the actual first point, which
  can differ from the minimum. Purged traces retain the client and upload
  time fallbacks. The boundary is calculated once per page.
- The script also reports the list statement's execution time and shared-buffer
  hits from a separate `EXPLAIN (ANALYZE, BUFFERS)`. Those numbers exclude the
  baseline's follow-up queries. The request measurements include them.
  On the 100-derived page, the median list statement dropped from 5.513 to
  0.617 ms and shared-buffer hits fell from 706 to 5.

Missing numbers still need to be serialized for the client. Very large incomplete
uploads can produce large responses. This change preserves the existing API
limit, data retention and response fields.
