# Motion and feel: 10 UI/UX tips applied to TURFR mobile

Status: all 9 steps done (2026-12-05), plus haptics (`src/haptics.ts`: save, claim, End run; a Vibration switch in Settings). Haptics need an APK with `expo-haptics`; older builds stay silent. Step 7 reveals the run result numbers and the Turf claim card; achievements have no client-side unlock moment yet (the worker awards them later). Each step needs the owner's go-ahead.
Source: a short video of ten UI/UX tips (theecommguy, 2026-11-27). Tip 10 was held back in the video. The "frequency of
use" tip was shown at #7 and then replaced by Fitts's law, so this plan counts it as a tenth tip.

Fits with: ADR-0016 / ADR-0017 (design system, theme), `docs/plans/frontend-reconstruction.md`, `docs/voice.md`.
Motion tokens already exist: `motion = { fast: 120, base: 200, slow: 320 }` in `packages/ui`, and the
reduce-motion flag `useAppTheme().reduceMotion`. Reanimated 4 is installed.

## Celebration moments (2026-12-22, needs a device check)

Two moments get more than the ground rules above allow elsewhere. Both wait for the server's answer,
play once, block nothing, and are skipped under reduce motion.

- **Run counted** (`run-finish-model.ts`): the route draws itself, then distance and time count up, within 1.5 s.
- **Turf claimed** (`maps/ClaimSpread.tsx`): your colour grows over the new ground, covering a beaten holder's,
  while the area counts up. Ground off the screen is brought into view first.

`CountUp` is for moments like these, never lists or the live run. Next, if these feel right on a phone:
achievement reveals and moving up a board.

## Audit: what the app already does

| #   | Tip                                                              | Status in `apps/mobile` today                                                                                                                                                                                                                                    |
| --- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Pulse to confirm**: give a short pulse when an action succeeds | ❌ `PrimaryButton` (`components/primitives.tsx`) only dims to 0.8 opacity while pressed. It has no success state. Saves confirm with a `Toast` or nothing at all, and goal errors use `Alert`. No haptics anywhere.                                              |
| 2   | **Expand the same element** (shared layout)                      | ✅ The run card grows into the run detail and shrinks back into it (`RunDetailHost.tsx`, M9 9.16–9.17). It already honours reduce motion. Other card → detail opens (runner profile, quests, achievements) use a plain sheet or a screen swap.                   |
| 3   | **Crossfade icons** with scale and blur, instead of a hard swap  | ❌ Icon state changes are hard swaps: tab bar focused/unfocused (`navigation/TabBar.tsx`), the password show/hide toggle, and friend request state.                                                                                                              |
| 4   | **Rubber-band** past the edge, then spring back                  | 🟡 Lists use the platform default overscroll, which is fine. The run detail drag-to-close (`RunDetailHost.tsx` `PanResponder`) only checks on release: the view doesn't follow your finger and doesn't resist. `BottomSheet` has no drag at all.                 |
| 5   | **Reveal with masks**, not plain fades                           | ❌ Images and cards pop in or fade. Candidates: run route thumbnails, achievement and badge unlocks, and the hero on the Home dashboard.                                                                                                                         |
| 6   | **Stage the focus**: dim everything else                         | 🟡 `BottomSheet` has a strong scrim, and the tutorial overlay dims with a cut-out. But `BottomSheet` uses `Modal animationType="slide"`, so **the scrim slides up with the sheet** instead of fading in behind it.                                               |
| 7   | **Frequency of use**: the more it's used, the less it animates   | 🟡 Tab switches are already instant. Nothing above keeps that rule. Any new motion (tips 1, 3, 5) must skip high-frequency paths: tab bar, list scrolling, the live run HUD, and the Start/Pause/Lap controls.                                                   |
| 8   | **Fitts's law**: big, close targets                              | 🟡 Most controls meet 44–48 dp (`styles.ts`, `LoopCallout`). Only 3 `hitSlop`s exist, and small icon buttons (close ✕, back chevrons, info "i", settings cog) haven't been audited. The live run controls are the most important targets: sweaty thumbs, moving. |
| 9   | **Hick's law**: fewer choices, faster decisions                  | 🟡 Mostly fine. Check the runner profile sheet actions (add friend / block / report), Settings, and the end-of-run screen, so each shows one clear main action and puts rare ones (block, report, delete) behind "More".                                         |
| 10  | **Doherty threshold**: respond in under 400 ms                   | ❌ Social actions wait for the API before the UI changes. `FriendsScreen.tsx` sets `busy`, awaits `respondFriendRequest`, then disables every button. A slow Mumbai mobile network makes this feel broken. There are no optimistic updates anywhere in the app.  |

## Ground rules for every step

- **Reduce motion**: every new animation checks `reduceMotion`. With it on, use an instant change or a ≤120 ms opacity
  change only. Add a render test with `theme-mock` (it already sets `reduceMotion: true`).
- Durations come from `motion` tokens. Springs never overshoot on layout (as `RunDetailHost` does today). Add an
  `easing` / `spring` preset next to `motion` in `packages/ui` instead of inventing numbers in screens.
- **The server stays authoritative** (CLAUDE.md). Optimistic UI is only allowed for _social_ state (friend request,
  accept, follow, reactions). Never use it for XP, claims, awards, distance or run results. Roll back on failure and
  use `failureMessage()`.
- No new colours outside tokens (`theme.test.ts`). New copy follows `docs/voice.md` and passes `voice-copy.test.ts`.
- Logic goes in `*-model.ts` with unit tests. Animation components get a render test.

- **Choosing one of a few** (2026-12-22): two to four short options are a `SegmentedChoice`, always in view, with the
  background sliding to the pick. A long list opens a `ChoiceSheet`. Never expand options inside the page: that pushes
  everything below it. The live run HUD and the Turf map filters keep their own instant controls (tip 7).

## Steps (one at a time, each a small commit on its own branch from `main`)

### Step 1: Motion foundation (no visible change)

- `packages/ui`: add `spring` presets (`settle`: no overshoot; `pop`: small overshoot for the pulse only) and
  `easing` beside `motion`.
- `apps/mobile/src/components/motion.ts`: `useMotion()` returns tokens and `reduceMotion`, plus a helper that
  returns `undefined` for entering/exiting animations when reduce motion is on.
- Add `expo-haptics` (Expo SDK package, first-party) behind a small `haptics.ts` wrapper: `success()`, `select()`,
  `warn()`. It does nothing on web and in tests. Respect a future "Haptics" setting. Default on.
- Tests: the wrapper returns no-ops when reduce motion is on.

### Step 2: Stage the focus (tip 6): fix the BottomSheet scrim

- `components/BottomSheet.tsx`: `Modal animationType="none"`. The scrim fades in at `motion.base` while the sheet
  slides up on a `settle` spring with Reanimated. Close runs in reverse. With reduce motion, both only fade.
- This affects every sheet (Ghost Race, invite accept, report, runner profile). Update `BottomSheet.render.test.tsx`.

### Step 3: Pulse to confirm (tip 1)

- `PrimaryButton` gets an optional `state: 'idle' | 'busy' | 'done'`. `done` swaps the label for a ✓ and plays one
  scale pulse (1 → 1.04 → 1, `pop`) plus `haptics.success()`. It returns to idle after about 1.2 s.
- Use it on: goal save, profile/identity save, privacy settings save, Ghost Race accept, invite accept.
- Replace "Goal not saved" `Alert`s with an inline error under the button.
- **Never** use it on Start/Stop run (those already have their own flow; tip 7).

### Step 4: Doherty threshold (tip 10): optimistic social actions

- `friends-model.ts`: a pure reducer `applyOptimistic(state, action)` / `rollback(state, action)` with unit tests.
- `FriendsScreen`: accept/decline/add update the row at once and disable only _that_ row. On failure, the row rolls
  back and shows an inline `failureMessage`. The same applies to the runner profile sheet's add-friend.
- Anything that can't be optimistic (report, block, account actions) shows a pending state on the pressed button
  within 100 ms instead of freezing the whole screen.

### Step 5: Crossfade icons (tip 3)

- `components/Icon.tsx`: an `AnimatedIconSwap` that crossfades old → new with scale 0.8 → 1 and opacity. Blur is
  skipped on Android because `expo-blur` on small views is costly. Scale + opacity is enough.
- Use it on: the password show/hide toggle, friend request state (➕ → ✓ → clock), copy invite link (copy → ✓), and the
  follow/joined state. **Not** the tab bar (tip 7: it is used constantly, so it stays instant).

### Step 6: Rubber-band and drag-follow (tip 4)

- `RunDetailHost`: add `onPanResponderMove` so the detail follows the finger downward. Dragging upward past 0
  resists (`dy * 0.3`, rubber-band) and springs back on release. The close threshold logic (`shouldCloseOnDrag`)
  stays and keeps its tests.
- `BottomSheet`: a drag handle with the same follow-and-resist behaviour, and drag down to close.
- Keep the decision logic pure in a `drag-model.ts` (`rubberBand(dy, limit)`) with unit tests.

### Step 7: Reveal with masks (tip 5)

- `MaskReveal` component: a clip view whose height/width animates from 0 to full (Reanimated `overflow: hidden`
  container, no extra library). Used **once** per moment:
  - an achievement / badge unlock on the end-of-run screen,
  - the run route thumbnail the first time it loads in the run detail,
  - a Turf claim result.
- Not used on lists you scroll often (tip 7). With reduce motion, it fades.

### Step 8: Fitts's law audit (tip 8)

- A small dev-only script or test that renders key screens and fails when any `Pressable` / `accessibilityRole="button"`
  is smaller than 44×44 dp without `hitSlop` making it up. Start with: StepHeader/BackHeader back buttons, sheet close,
  `ProgressionBadge` info, `SettingsButton`, `LoopCallout` dismiss, and the live run controls.
- Live run: the main Pause/Resume target is at least 72 dp in the thumb zone. Stop needs a hold so it can't be hit by mistake.

### Step 9: Hick's law and frequency-of-use pass (tips 7 and 9)

- Runner profile sheet: one main action (Add friend / Message), and Block and Report go under "More".
- End-of-run screen: one main action (Done / Claim). Share and details become secondary.
- Write the "frequency of use" rule into `docs/plans/frontend-reconstruction.md` as a design rule. Remove any
  motion on the tab bar, list items or the live run HUD that is longer than `motion.fast`.

## Out of scope

- Admin console (`apps/admin`): this pass is mobile only.
- Map camera / Turf animations, except the claim moment above: they have their own rules (ADR-0017) and the
  pulse already in `TurfScreen`.
- Tip 10 of the video (it was held back).

## Order and effort

Recommended order: **1 → 2 → 3 → 4** (biggest feel win per hour, and step 4 fixes a real slow-network problem), then
5 → 6 → 7 → 8 → 9. Each step is about half a day to a day, with tests.
