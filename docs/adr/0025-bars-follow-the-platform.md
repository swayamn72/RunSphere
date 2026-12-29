# ADR-0025 — Bars follow the platform

Accepted 2026-12-26. The tab bar, the "never for cards" rule and Home's lime start button are replaced by
[ADR-0026](0026-glass-look.md). Adds to [ADR-0016](0016-design-system-light-default.md). Navigation stays as in
[ADR-0024](0024-run-map.md).

TURFR should feel at home on each phone. Colours, type, icons, content and order are the same everywhere.
The material and shape of bars and floating controls follow the platform.

- **iPhone:** a floating capsule of Liquid Glass (`expo-glass-effect`) on iOS 26 and later, and the system's
  frosted material (`expo-blur`) before that. The selected tab is a flat lime lozenge with no glow.
- **Android:** an opaque Material bar joined to the bottom edge, with a lime pill behind the selected icon.

Glass is for bars and floating controls only, never for cards or text people read while running. The system
turns it solid when Reduce Transparency is on.

Buttons over a map are circles on iPhone and rounded squares on Android (`components/FloatingSurface`,
`FloatingButton`). Cards over a map, such as Turf's claim card, are solid on both.

Short choices stay in view as one sliding control (`SegmentedChoice`), and long lists open in a sheet
(`ChoiceSheet`), on both phones. Switches are the phone's own (`ToggleSwitch`). Moving between choices gives a
light tick (`haptic('select')`); tabs and links stay silent.

Platform differences live in a `.ios.tsx` file beside the shared one (`navigation/TabBarFrame`), so screens
don't branch on the platform.

Lime buttons are kept for setting off: Home's "Start a run", the welcome steps and claiming turf, in both
themes, with ink on them (`text.onSelected`, `components/GoButton`). Every other primary button keeps ADR-0016's near-black on light.
