# ADR-0033 — A run starts from the run map's own button

Accepted 2026-12-30. Amends [ADR-0030](0030-home-dashboard.md) (what the start button beside the tabs does) and
restores [ADR-0024](0024-run-map.md)'s rule for the Home shortcut.

The start button beside the tabs began getting ready straight away, so one tap from Home could start a recording.
The owner found that too sudden: they want to see the map first and start from there.

- **Every general "Start a run" opens the run map:** the button beside the tabs, Home's first-run card, the empty
  quest list, the last Turf story page and "Run here" on somebody's turf. None of them asks for location or records.
- **The map's own "Start a run" begins it,** with the same checks, GPS wait and Cancel as before.
- **A quest and a suggested route still start from their own page.** Those pages are already the second step, and a
  quest counts only when it is started from the quest.
- A run started this way returns to the run map when it ends or is cancelled.
