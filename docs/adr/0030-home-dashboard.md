# ADR-0030 — Home is a calm dashboard, with Start beside the tabs

Accepted 2026-12-30. Amends [ADR-0026](0026-glass-look.md) (Home's glow and gradient card) and
[ADR-0024](0024-run-map.md) (what Home's start button does).

The owner chose this Home from drawn options: they wanted a dashboard with real numbers and less gradient.

- **Less colour behind it.** Home's glow is about a third of the other screens', and Home has no gradient card.
- **One card for the week:** distance, one ring for the goal, and a bar each for time, distance and days. Each
  measure keeps its own colour in every theme (`measure` in `theme/glass.ts`). A bar or ring appears only for a goal the runner set.
- **The Turf card is a map of your own ground.** It is a still picture from MapLibre's snapshotter, so Home never
  keeps a map running. It frames the latest run that claimed ground and draws only your loops. Home doesn't ask
  for location to do it. Made-up streets stand in while it loads, offline, or before a first run.
- **Rank shows only when the city board's first page has you on it.** Past that the place isn't known.
- **No day streak.** The API has none, so Home shows the bell and this week's days.
- **Quests show a small map of where they are** until they have photos of their own.
- **Start sits beside the tab bar** on Home, Social and Profile, with a play icon. It begins getting ready for a
  run straight away, with the same checks and Cancel as Start on the run map. The Run tab opens that map without
  starting. Run has no second start button.
- The open tab keeps ADR-0026's soft pill, never solid white.
- Challenges and the friends board follow the quests, and are left out when there is nothing in them.
- **No rows of zeros.** Before a first run the week card shows the runner's mascot and one button, and the Turf card
  shows a loop about to close. In a week with no runs yet, a runner who has run before sees "A fresh week".
