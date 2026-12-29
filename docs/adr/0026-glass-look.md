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
- **The runner picks the colour** in Settings: Grape (default), Lime, Ocean, Mint, Sunset or Gold. A colour
  sets the accent, the glows, the gradient, and "your" ground on the map. `src/theme/colour-themes.ts` holds all
  six. Sunset and Gold also move the rival and contested colours so the three stay easy to tell apart.
- **Gradients mark the main thing:** Turf points, first place, and the buttons for Pause, Resume, claiming and the
  welcome steps. Text on them is always ink.
- **Glass is a scope.** `GlassScreen`, `GlowPanel` and `SurfaceScope glass` hand see-through versions of the
  shared colour roles to whatever they wrap. Maps, their buttons and bottom sheets stay solid.
- `glass.test.ts` checks text against the brightest part of each glow, for all six colours in light and dark.
- **Dot-matrix headings** are drawings (`components/PixelLabel`), so Inter stays the only typeface. The card
  around one must say the words to screen readers.
- Home's "Start a run" is white on dark and near-black on light.

The live run map keeps its 3D/2D views, trail, return line and buttons. Only the panels over it become glass.

All screens moved over on 2026-12-29. The admin console and the app icon keep TURFR lime.
