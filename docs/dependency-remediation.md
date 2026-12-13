# Dependency remediation

This document records the dependency completion work based on the 2026-12-07
audit evidence. The lockfile audit, rather than this plan, is the release gate.

## Compatibility boundary

- Expo stays in SDK 57 at `57.0.34`; React Native stays `0.86.3` and React
  stays `19.2.3`.
- The committed Android and iOS projects remain hand-maintained. Do not run
  `expo prebuild` as part of a dependency refresh.
- MapLibre (`11.3.7`), Health Connect (`4.1.3`), BLE (`3.5.1`), and every
  product launch gate remain unchanged.
- Native Expo packages follow the published Expo `57.0.34`
  `bundledNativeModules.json` matrix. This updates only SDK-57 patches.

## Remediation policy

Direct tooling versions are refreshed to Vite `8.2.4`, Vitest `4.1.12`, tsx
`4.22.3`, and typescript-eslint `8.73.0`. The SDK 57 update supplies the
compatible Expo CLI/config/config-plugin/Metro parent patches, including the
supported glob, xcode, UUID, and zod dependency routes.

Root pnpm overrides retain the existing `fast-uri` entries and constrain only
the patched major lines identified in the audit: brace-expansion 1/5,
cross-spawn 7, node-forge 1, shell-quote 1, compression 1, source-map-js 1,
terser 5, and ws 7/8. They intentionally do not force a newer major on other
parents.

`@expo/fingerprint@0.20.17` still declares `minimatch ^10.2.6`, whose version
line has two moderate advisories without a patched v10 release. The explicit
parent-scoped `@expo/fingerprint>minimatch` override selects `11.0.10`; it is
not a global minimatch override. `pnpm verify:fingerprint-minimatch` verifies
the installed fingerprint and minimatch versions and exercises its ignore
matching semantics for parent paths, negation, and POSIX paths. It also loads
Expo's path helper with its Windows platform branch to verify that a backslash
path is normalized before ignore matching. This is a helper-level regression
check, not a claim of native Windows runtime coverage. The initial compatibility
probe also generated the same mobile fingerprint hash with minimatch 10 and 11.

The compatible minimatch 11 parent lines are constrained to `11.0.10` as
well. This fixes the patched v11 advisory route used by Expo CLI's glob 14 and
typescript-eslint without changing minimatch 3 or 10 consumers.

`eslint-plugin-react-hooks@7.0.1` explicitly accepts `zod ^3.25.0 || ^4.0.0`.
Its parent-scoped Zod override therefore selects patched `4.6.6` without
changing Zod consumers elsewhere. Its `zod-validation-error ^3.5.0 || ^4.0.0`
dependency resolves to the compatible v4 line as well.

CI runs both dependency compatibility verifiers. The React Hooks verifier also
lints one valid and one intentionally invalid fixture, requiring the latter to
be rejected by `react-hooks/rules-of-hooks`.

## Required verification after lock regeneration

1. Review the lockfile diff and run both `corepack pnpm audit --prod --json`
   and `corepack pnpm audit --json` against that exact lockfile. Do not add
   audit ignores or describe the graph as clean if any advisory remains.
2. Run `corepack pnpm install --frozen-lockfile`, peer/engine checks,
   `pnpm verify:fingerprint-minimatch`, `pnpm verify:maplibre`, focused
   toolchain tests, the admin production build, and Android Expo export.
3. Preserve native project edits and validate Android/iOS builds separately;
   neither package installation nor Expo export substitutes for native smoke
   coverage.

## December release check

The mobile SVG dependency reaches css-what through css-select 5. The scoped
override pins css-what to 8.1.0. Verify the selector adapter and the Android
Metro export after dependency updates. Keep the lockfile audit enabled.
