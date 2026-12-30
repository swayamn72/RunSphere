# Deploying to one small server

The demo setup (2026-12-27), replacing Railway after its trial ended: PostGIS, API, worker and
Caddy (HTTPS) on one Linux server, from `infra/single-server/`. Live since 2026-12-27.

One server means a server failure takes everything down until it is restored. That is fine for a
demo; look at it again before public launch.

## Server

Amazon EC2 in Sydney (`ap-southeast-2`; the account's organisation rules refuse Mumbai): one
`t3.micro` (1 GB) with 2 GB of swap, Ubuntu 24.04, a 12 GB encrypted disk and a fixed address, all
tagged `project=turfr`. From India a request takes about 0.3 s once connected. Ports 80 and 443 are
open to everyone and 22 to the owner's address only (update the `turfr-demo` security group when that
address changes). Never open 5432. There are no backups yet: add them before real users.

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
   - `.env.api`: `AUTH_TOKEN_SECRET`, `APP_BASE_URL`, and the `LEGAL_*`, Google and `APPLE_*` variables
   - `.env.worker`: `APP_BASE_URL`, the email and push variables, and the same `APPLE_*` values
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
