# Loop mascot assets

## Provenance and ownership

Loop is an original RunSphere character created for this repository on 2026-08-28. It is built from an asymmetric trail-body, orbital path, north pointer, two eyes, and beacon node. It does not reproduce, trace, or incorporate any stock mascot, character, third-party illustration, font glyph, or AI-generated asset. RunSphere owns the source geometry and exports in this directory.

## Source and exports

- Editable vector sources and usable exports: `apps/mobile/assets/mascot/loop-<variant>-<theme>.svg`
- Variants: `home`, `loading`, `empty`, `gps-recovery`, `offline`, and `pending`. They are named, state-scoped export selections of one static Loop pose; no behavioural or celebratory pose is implied by a filename.
- Themes: `dark`, `light`
- Editable construction sources: `apps/mobile/assets/mascot/source/loop-construction-<theme>.svg`; state exports are maintained alongside them in `apps/mobile/assets/mascot/`.
- Native rendering: none since 2026-12-26. Home shows Rho and Mira where Loop stood.
- Tools: authored as hand-written SVG/XML. No external fonts or art tools are required.

## Usage boundaries

Loop is a restrained guide. Use one state-specific instance at a time for Home, loading/empty, GPS recovery, offline, or pending processing guidance. A meaningful instance must use concise non-duplicative accessibility text; decorative instances must be hidden from accessibility. Keep the static version when reduced motion is enabled.

Do not place Loop on a map canvas or use it as a person/location marker. It must not claim that an activity or checkpoint is valid, announce a reward, rank a person, celebrate territory/XP, represent another runner, diagnose cheating, pressure consent, or celebrate a rejected activity. Rejected states use neutral support copy without Loop.

## Crew mascots (Rho, Mira, Coda, Bram, Zuri, Kavi)

The crew was redrawn on 2026-12-26 (owner decision). They are glossy hexagon characters, after the tiles a
runner claims. The artwork was generated for TURFR with OpenAI Codex from prompts written for this project,
in the finish of the owner's Aegis mascots. It does not reuse the Aegis characters or logo.

- Files: `apps/mobile/assets/mascot/crew/<character>.png`, 480 px square and transparent, used in both themes.
  `src/crew-assets.ts` maps each one and marks the middle of its face for round crops.
- `CrewMascot` (`components/CrewMascot.tsx`): full body and still. Used in guidance callouts and empty states.
- `CrewAvatar` (same file): the face in a circle, always beside a name.
- `MovingMascot`: floats, waves, leans or cheers. Only in the picker and the guided tour, never in lists, on the
  map or during a run. With reduced motion it stands still.
- The soft colour behind each character is in `theme/crew-tints.ts`.

### Profile pictures

A runner picks a mascot, or their initials, in Pick your runner (`PickRunnerScreen`). The choice is saved with
`PUT /v1/profile` as `cosmetic.avatarKey`: `crew-<character>`, or `default` for initials. A key the app does not
know shows initials. Map pins have no room for initials, so a runner without a pick gets one of the four guides,
always the same one (`crewForAvatar`). A mascot can stand for the runner who picked it. It still never claims a
reward, a rank or a result (`isSafeMascotLabel`).

Rho, Mira, Coda and Bram speak in guidance (`guideCharacters`). Zuri and Kavi are pictures only.

### Replacing the artwork

Save a new 480 px transparent PNG under the same name, then check `face` in `crew-assets.ts`.
