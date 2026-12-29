# ADR-0026 — Glass look, dark by default

Accepted 2026-12-29. Amends [ADR-0016](0016-design-system-light-default.md) and
[ADR-0025](0025-bars-follow-the-platform.md). Navigation stays as in [ADR-0024](0024-run-map.md).

The owner chose a dark glass style for the whole mobile app: soft colour glows, translucent cards and one
bright gradient card.

- **Dark is the default** in the mobile app. Light and Match device stay in Settings, and a saved choice is
  kept. The admin console keeps its light default.
- **One tab bar on both phones:** a floating capsule with icons only. A soft see-through pill and a filled icon
  mark the open tab, never solid white or lime. Profile shows the runner's mascot once they have picked one.
  Every tab keeps its name for screen readers.
- **Glass cards** (`components/GlassCard`) are translucent tints over `components/GlowBackdrop`. There is no
  live blur behind cards, or behind the bar on Android, because it costs frames on cheaper phones. iPhone's bar
  keeps the system's own glass.
- **One gradient card per screen**, always with ink text.
- **Colours** live in `src/theme/glass.ts`. `glass.test.ts` checks text against the brightest part of each glow.
- **Dot-matrix headings** are drawings (`components/PixelLabel`), so Inter stays the only typeface. The card
  around one must say the words to screen readers.
- Home's "Start a run" is white on dark and near-black on light. Lime buttons stay for the welcome steps and
  claiming turf.

The live run map keeps its 3D/2D views, trail, return line and buttons. Only the panels over it become glass.

Screens move over one at a time. Until its turn, a screen keeps its solid background under the new bar.
