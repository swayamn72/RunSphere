# TURFR website

The public one-page site: Astro, a Three.js hero and GSAP scroll effects. Static output, no backend,
no analytics.

```sh
pnpm install
pnpm --filter @runsphere/ui build      # the site's colours come from here
pnpm --filter @runsphere/web dev       # http://localhost:4321
pnpm --filter @runsphere/web build     # static files in apps/web/dist
```

## Settings

Copy `.env.example` to `.env`. `PUBLIC_BETA_URL` turns on the sign-up button;
`PUBLIC_LEGAL_BASE_URL` (the API's public address) adds the privacy, terms and support links.

## Deploying

Any static host. Install from the repository root, build with
`pnpm turbo run build --filter=@runsphere/web`, and publish `apps/web/dist`.

## Keeping it honest

- The copy states product rules (claim size, seasons, privacy defaults). When one changes, check
  `src/pages/index.astro` against `docs/territory-guide.md` and
  `services/api/src/legal-pages.ts`.
- The 3D ground and its loop are invented. Screenshots in `src/assets/screens` use sample data;
  never publish a real runner's route.
