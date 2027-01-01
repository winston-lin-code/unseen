# The Unseen handoff at b810cdd

The previous pass added articulated claws, Hollow Lane scenery, reactive
objects, surface audio and shared round outcomes. The Purge timeout
discrepancy is already resolved. See the top of `PROGRESS.md` for the
previous playtest limits. The setup change does not alter gameplay.

## First investigation if requested • gunfire in Purge

The reported symptom is unusual particles and lights when shooting.
The available recording is from the creature perspective. Reproduce the
soldier view before selecting a fix. Do not assume the report is a single bug.

1. Start a private Purge room on Hollow Lane. Use a soldier and a second
   client as the Unseen. Compare a pistol shot into the sky, a rifle burst
   beside a wall in darkness and a shotgun blast into the ground. Record
   the first-person view and the observer at the same moment.
2. Follow the shot through `src/feel/integration.ts` and the
   `fireLocal` and `onShot` methods of `src/world.ts`. Isolate the
   first-person sprite in `src/visual/viewmodel.ts`, the pooled effects
   and shared light in `src/visual/combat.ts`, and tuning in
   `src/visual/wave3Math.ts`. Do not globally dim other effects.
3. Check whether dust appears on a miss. At this revision, `onShot` calls
   `combat.dust` before checking the surface normal. An unknown normal
   alone does not prove a miss. Inspect the actual server endpoints.
   Check the orange impact burst separately from the muzzle light.
4. If rings are visible to the creature, distinguish intentional sound
   tracking in `src/visual/soundSight.ts` from duplicate event and
   snapshot cues. Preserve the tracking mechanic.

For a fix, verify that sky misses create no impact debris, close walls
stay readable, and sustained fire leaves no stale lights after stopping.
Preserve damage, ammo, recoil, sounds, hit feedback and server hit detection.
Add coverage for the reproduced failure. Start with these checks from the
repository root, then run the full suite and inspect both clients.

```sh
npm test -- tests/visual-wave3.test.ts tests/feel-wave3.test.ts tests/wave3-websocket.test.ts
npm run build
```
