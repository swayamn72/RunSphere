# Deploying to one small server

The demo setup (2026-12-27), replacing Railway after its trial ended: PostGIS, API, worker and
Caddy (HTTPS) on one Linux server, from `infra/single-server/`. Tried on a local Docker machine with
15 demo claims loaded: about 250 MB of memory in use while idle. Not yet run on AWS.

One server means a server failure takes everything down until it is restored. That is fine for a
demo; look at it again before public launch.

## Server

Amazon Lightsail in Mumbai (`ap-south-1`), Ubuntu, 1 GB plan with a public IPv4 address, plus 2 GB
of swap. Open ports 80 and 443 to everyone and 22 to your own address only. Never open 5432. Attach a
static IP. Turn on automatic snapshots once the data matters (billed separately).

## Address

Phones require HTTPS, which needs a name. With no domain yet, `<ip-with-dashes>.sslip.io` resolves
to the server and Caddy can get a certificate for it. Move to an own domain before real users:
the address is built into the app, so changing it means a new build.

## Steps

1. Build here, not on the server: `docker build -f Dockerfile.api -t turfr-api .` and the same for
   `Dockerfile.worker` / `turfr-worker`. Send them with `docker save … | gzip | ssh … docker load`.
2. Copy `infra/single-server/` over and write three files beside it (never in git), each secret
   generated and different (see [deploy-railway.md](deploy-railway.md) for the full lists):
   - `.env`: `POSTGRES_PASSWORD`, `SITE_ADDRESS`
   - `.env.api`: `AUTH_TOKEN_SECRET`, `APP_BASE_URL`, and the `LEGAL_*` and Google variables
   - `.env.worker`: `APP_BASE_URL`, and the email and push variables
3. `docker compose up -d`. Migrations run first; the API and worker start only if they succeed.
4. Check `https://<address>/ready`.

## Demo turf

15 claims, five each in Mumbai, Bangalore and Delhi. Open a tunnel to the database
(`ssh -L 55432:127.0.0.1:5432 …`), then in `services/api`:

```sh
NODE_ENV=test DATABASE_URL=… npx tsx scripts/seed-turf-cities.ts runs
# wait for the worker to derive them
NODE_ENV=test DATABASE_URL=… npx tsx scripts/seed-turf-cities.ts claims
```

Remove them before public launch: accounts with an email like `turfdemo.%@example.test`.
