# Progress

## Chase routes, character rigs and spatial sound (2027-01-01)

- Cut one permanent shortcut into each lobby map, dressed 57 openings and anchored the signs, lights and mechanical cues to the wall headers. Extended Sterling's baked light and shadow system to six maps. Hollow Lane uses its own porch bake. Thin doorframes and signs are decorative. The openings are shared level geometry. Incremented the door protocol so a stale browser cannot join with the old walls.
- Added rigged field gear for survivors and respirators for Purge soldiers. Added shoulder spines, jaw hooks, breathing, an asymmetric reach and moving distortion for the Unseen. First-person carry now responds to weapon weight, turn rate, lateral travel, sprint and firing. Preserved the reduced-motion option, shot timing, damage and reveal rules. Added directional filtering to single footsteps and map-based ventilation and pipe impacts.
- The first ferry opening ran into a divider. Moved the cut and checked both directions with the Sandbox route planner at play scale on every map. All 16 crossings cleared. Reviewed all eight entrances in software Chromium and moved a timetable and an animatronic clear of two approaches. Checked them again. The first character pass ran before deferred hand geometry finished. Waited for the meshes, lowered the Unseen's outstretched arms and reviewed 17 staged frames including sprint, firing, reload and swaps on the final build.
- Production build passed with Vite's existing large-chunk warning. All 1,002 tests across 72 suites passed, including multiplayer WebSockets, Sandbox bots, map clearance, audio and stale clients. Also reran 67 focused tests after the final pose and reflection adjustments. Check directional cues on headphones, the readability of the Unseen against moving players, chase balance and frame times in a group on real hardware.

## Sterling House lighting and lockdown details (2027-01-01)

- Concentrated the art pass on one map. Rebuilt the eight fixed partitions with weathered sector markings, intake grilles and emergency strips on both sides. Added pipe runs, loose cables, cubicle rails, desk notices and a drag trail around 03. Kept the streamers in the party room. Left collision, movement, door interactions and rules unchanged.
- Eight suspended lights share two cached shadow textures baked from static solids. The individual channels follow flicker, stutters and blackouts. Worn tiles catch the reflection of the three main hall lights. Reduced grain, colour separation and ambient fill. These lights shade the environment, with moving players and doors still using the existing lighting rig.
- The first shadow test used live coordinates on the compact test layout and the initial shader stub failed type checking. Switched the fixture to the full 1.6 layout and typed the compile hook. Production build passed with the existing Vite bundle warning. All 311 tests in the 14 focused suites passed, including map access, shadows, recovery, disposal, doors, chases and Sandbox bots.
- Checked hall, cubicles, garage and service wing in software Chromium under a scripted camera with and without flashlight. Spread out overlapping papers and checked seven moving views of the turn at 03. Directly changing shader power was overwritten by normal per-frame updates. Simulating the actual blackout state at 01 dimmed its light to 3% with the next pool still lit, then restored the light. Check spotting a moving hunter and GPU performance with friends before extending this style elsewhere.

## Close-up models for props, Merriweather and Ashgrove (2027-01-01)

- Rebuilt all five throwable designs around their existing floor contacts. Added upholstered seats and turned wood, plank bracing, flight case hardware, barricade lamps and capped glass bottles. Models share geometry and materials across instances and use two or three meshes per item. No collision, interaction, network or physics changes.
- Sculpted the Night Bite face around the tracking pupils, made jointed plush animals for the prize booths, and added robed figures and brass clockwork at the manor. Vertex shading survives the existing static merge.
- Production build passed with the existing bundle size warning. All 121 tests in ten focused suites passed, including eight new model checks for floor contact, finite data, shared resources, geometry budgets and shading. The live WebSocket checks covered pickup priority, throw events, chases and environmental reactions.
- Chromium with software rendering showed that a shelf obscured the initial staged prop lineup. Moved the test camera closer and inspected the lineup, case, booths, shrine and clock with the flashlight off and on. Checked a scripted chair tumble and camera pan across the eyes in separate frames. Frame rates in a crowded game on real hardware still need a playtest.

## Five new sets of landmarks (2027-01-01)

- Measured the eight maps at live scale. Built 45 new solid pieces in the five with the most exposed floor, using original scenery and the existing material and lettering batches. The layout audit estimates the share of walkable floor more than 5 m from sight-breaking cover dropped from 22% to 14% on Hollow Lane, 14% to 10% on the pier, 12% to 7% at the manor, 11% to 8% at the theater and 9% to 5% in the mall. The audit found no new single-width bottlenecks. Left the ferry, office and hotel unchanged.
- Hollow Lane has sealed field stations and abandoned gear. Merriweather Pier has Night Bite booths with tracking eyes and prize stands. Ashgrove Manor has tall clocks and funeral effigies. Orpheum Theatre has eclipse sets and popcorn stands. Starfall Galleria has After Hours Video, VHS racks and lockers. Its working television uses the existing distraction, mimic and breakage rules. Older browser builds must refresh before joining to avoid invisible solid scenery.
- New checks cover the actual 1.6 layout, including walking around all four sides of each piece, objective access, sign contact, finite mesh data, interaction reach and rejection of the previous layout version. In a separate two-player WebSocket run at live scale a survivor walked from spawn to the video kiosk, activated it, and both clients saw it turn on. Restart cleared the TV state.
- In Chromium the first pass looked too rectangular and the tape colors clumped. Added themed floor treatments, silhouettes, cables, ticket scraps, a better color distribution and eyes that follow the viewer. Inspected all five main exhibits again from two viewpoints with and without flashlight. This used software rendering and scripted cameras. Check crowded chases and low-end frame rates with friends.
- The first full run passed 963 of 965 tests. The east station blocked two straight paths from the woods to No. 9 despite both destinations remaining accessible. Moved it closer to the turnaround, rechecked the rendered location and repeated the layout audit. All 294 tests in the ten affected suites then passed, including both original failures and opening No. 9 without attacking. Production build passed with the existing large bundle warning.

## Sprint trails, decoys and door saves (2027-01-01)

- Studied sound bluffs in In Silence, positional cues in Hunt: Showdown and chase saves in Dead by Daylight. Used the game's existing footsteps, throwable props and doors so no new keys are required.
- Sprinting survivors leave a short-lived blue sound ring every 3 m of actual ground travel. The living Unseen sees nearby rings through walls. Walking stops the trail. A thrown prop plays three moving pairs of footsteps with matching rings on first impact. Hush suppresses both. The Sandbox hunter can follow a reachable lure after losing sight.
- Survivors can close an open door with E just before the Unseen reaches the threshold. A successful slam breaks disguise, interrupts the attack and staggers for 950 ms, with a 1.5 s reveal and 7 s protection from chained stuns. Bodies or props in the opening still block closing. Slams qualify for round highlights.
- The first full run caught a conflict with post-bind reveal and an E help entry overshadowing revive. Scoped the lockout to door stuns and restored the original help priority. All 958 tests then passed across 69 files. The two-client Purge test covered the moving lure, real sprint, disguise, stun, delayed smash, highlight and restart.
- During six-bot Sandbox testing a scared bot got stuck by the Galleria counter. Bots now look for space to complete a stride, including paths along walls. Confirmed the escape and real footfall pulses over WebSockets. The new regression initially used live coordinates on the compact test layout. With the live map scale, all five chase tests passed, along with the 10 related navigation and WebSocket tests.
- Production build passed with the existing Vite bundle warning. Earlier browser checks missed the target or timed out. With a jumpscare at round start, Chromium in a six-bot Sandbox received an actual sprint ring and displayed the Sprint or bait hint. The software-rendered check replayed the captured position to inspect the ring over several frames.
- Playtest with friends to judge how believable the false trail sounds in headphones and whether the door recovery window feels fair with network latency.

## Invisible door at No. 9 in Purge (2027-01-01)

- The recording shows the east side of No. 9 on Hollow Lane with no panels and no E prompt. Reproduced both symptoms by running the pre-door browser bundle (3b4b817) against a server with doors. All six closed doors arrived but the old game ignored them. The recording itself does not identify the bundle.
- Browser WebSocket connections now advertise support for the door state format. A browser without that support sees a refresh instruction on create or join, before entering the round. Non-browser simulation peers are unchanged. The server sends HTML with Cache-Control no-store, preserving normal caching for hashed assets.
- Verified a current Chromium client facing the entrance with a second WebSocket player in Purge. Observed the closed panels and E prompt, then both players received the swing and the collision cleared. An initial fixed-delay assertion ran before the compressed snapshot was processed under software rendering. Waiting for the actual Close prompt passed. The old browser displayed the refresh instruction on the updated server.
- Production build, TypeScript, focused door, multiplayer and compression tests passed. New live tests check incompatible tabs and walk from spawn through that exact doorway with the E action and no attack. Check in Brave after refreshing any existing tabs. No room code or player details from the clip are needed.

## Door visibility in dark passages (2027-01-01)

- In the Galleria, the remote E prompt appeared over panels that looked almost black at the Unseen spawn. Added a small amount of light to the door material based on the original paint and texture colours. Enlarged the pulls and added contrast rails on both faces. Kept depth, fog, flashlight response and one draw per leaf. Placements and collision rules are unchanged.
- Added ray tests against both halves from each side of all 63 closed doors, including the test facility. The 910 unit tests passed. After binding the ground mist uniforms, the final 30 focused tests including the two-client WebSocket test passed. Production build passed with the existing large bundle warning.
- Chromium WebGL checks with game lighting showed the Galleria metal and Ashgrove wood panels from both roles, with the survivor flashlight off and on, and the swinging and destroyed states. The first Sandbox pass loaded the earlier bundle while building. Repeated with the verified final bundle and a bot at 700 × 450. The door stands out against the adjacent wall and E changed Open to Close. The HUD still covers part of the lower door at that small size. Check contrast on real displays and in the other six maps during play.

## Swinging doors and survivor reactions (2027-01-01)

- A browser check with a bot at 700 × 450 showed the remote door prompt overlapping the key bar. Moved interaction prompts above the crosshair on short narrow windows. A Chromium fixture checked separation at 640 × 400, 700 × 450, 760 × 620 and 1366 × 768. Production build passed with the same bundle warning.

- Added 61 double doors across eight playable maps and two in the test facility. Aim and tap E within 2.6 m. The Unseen can swing one within sight up to 18 m or slash it up close to smash it until reset. Door motion, creaks and impacts follow room state. Closed panels block movement, sight and shots. Occupied thresholds stay open. Open leaves and falling debris are cosmetic.
- Survivors grunt on regular hits and damage-free Purge pounces, and cry out on hits of at least 45 damage or when downed. The victim hears a local voice. Others hear it from the victim's position. Human voice chat is separate.
- Tests found a blocked opening by a bed in Hollow Lane, a leap sticking to a moving door and a practice bot spawning out of sight. Removed that opening from the set, made doors non-grippable and checked practice placement against the current doors. Bots can route through and open them. All 40 live server tests passed including two-player swing, close, smash and restart. Two graphics tests timed out during a concurrent build and passed in isolation and in the final 901-test unit run. Production build passed with Vite's existing large chunk warning.
- Inspected the Starfall double doors closed, swinging, open and falling in a local WebGL scene. A Chromium Sandbox run with a bot and synthetic microphone scheduled one jumpscare clip at 130 ms. Still worth checking on real hardware with headphones and friends, particularly visibility in dark corners and the relative volume of cries.

## Survivor item descriptions and jumpscare audio (2027-01-01)

- Every survivor tool has a short description on the loadout card, G prompt and controls in Hunt and Sandbox. Sandbox shows unlimited uses and the med kit only offers a revive when enabled.
- The private jumpscare now has three synthesized takes of a sharp impact and scream. The sound and mask lunge share a 130 ms start. Normal volume, limiter and reduced-motion fallback still apply.
- 117 focused tests and all 884 unit tests passed. Production build passed with the existing bundle warning. Chromium showed all four descriptions on test lobby snapshots from 320 to 1280 px and a Sandbox G tip. Offline Web Audio measured the first 200 ms at about 9 dB louder than the prior attack sample in isolation. Check the subjective balance on headphones in a real match.

## Stalk, disguises and private scares (2027-01-01)

- Stalk tracks a living human within 30 m with server aim and visibility checks. Keep watching to build private cues at 3 and 6 seconds, then use T after 10 seconds for a hallucination or wait for the 15-second reveal. A cast costs the charge and starts a 20-second cooldown. Frozen bots can be used for practice. A failed bot escape test uncovered a pathfinding issue near furniture. Bots now pick an open escape lane.
- X borrows a living survivor's look, nameplate and footsteps for up to 12 seconds with a 30-second cooldown. The slight tilt and mirrors give it away. Attacking drops it with a 450 ms warning. Roles, voice identity, hit detection and objectives stay the same.
- Private encounters include a false friend, ceiling crawler, late reflection, silhouettes in missed photos, locker breathing, extra steps after stopping, silence, moving furniture, staggered light loss and all nine map scenes including the facility. The theatre uses live anonymous stand-ins, never a recording. The mall intercom is intentionally garbled synthesis with a readable feed line. Solo Sandbox cycles eleven previews on Y and plays one on U. Distant scenery can be staged nearby for practice.
- Throw release comes from a server event, including fast throws and Disturb. The rush follows the prop's position, and contact layers differ by material and speed. Tests cover dropping, stale inputs, quick release, follow and recovery.
- Chromium WebGL checks in separate scenes covered the visions, all map previews, copied avatar, hands and haunted photo. A Vite reload interrupted the first UI pass. Rechecked in a live room with a synthetic mic, rendering and audio stubbed for the HUD run. Checked all preview labels, the photo layer, disguise, a 15-second Stalk cast, bot pause/resume and restart. Server tests also exercised multiple clients, privacy, combat and role changes. Stalk acquired a practice bot on all eight lobby maps. Dark-match visibility, sound mix and ability balance still need human playtesting.
- Fixed map ID indexing after a TypeScript failure. Production build passed with the existing bundle-size warning. Full run passed 919 tests in 65 files. After the last UI and predicted slash adjustments, 94 focused tests passed, including the additional disguise footstep and attack regression.

## Camera, scenery, Hunt groups and Purge weapons (2027-01-01)

- Gave the instant camera a dedicated grip and shutter pose. Added frames, rails, posts, mounted wall decorations, doorway trim and soft floor shadows. Lifted Galleria light strands away from the lettering and opened the clown mouth at the Pier entrance. Routes and collision stay the same.
- In Hunt, three living humans within 4 m of each other and in line of sight get a 6 s warning. Then powered beams cost 1.75 times normal battery and cannot trickle-charge by a ward. Turning the flashlight off still recharges it. Separation clears the effect. Pairs, other modes, blackouts and the free light omen retain their behavior.
- Revised Purge weapon details and holding angles, recoil recovery, pump and slide motion, and crosshair feedback. Local burst prediction now keeps the server cadence instead of repeatedly spending jitter tolerance. Damage and server fire intervals are unchanged.
- Chromium WebGL inspection under neutral lighting covered camera and gun animation frames and sample map views. The first camera preview exposed a geometry check that failed across separately bundled Three.js modules. Fixed that, then checked grip placement, recovery and sign supports. Numeric tests checked all 64 signs at two map scales. Actual visibility in a dark match, perceived recoil and group tuning still need a party playtest.
- A real four-client Hunt check showed the same countdown on all three humans and immediate clearing on separation. A separate two-client check covered both roles and a restart with rendering and audio skipped for the HUD. The production build passed with the existing chunk-size warning. All 892 tests passed. The 51 focused tests passed again after the final Pier and Galleria changes.

## Hunt objectives and interaction help (2027-01-01)

- Added role-specific briefings and a visible ward count with the timer win condition. A compass and a gold minimap ring guide humans to a ready flame, dropped lantern or dark ward and the Unseen to a lit ward or lantern. They never mark an opponent.
- Hunt explains what the equipped G tool does, what E will do nearby and how long to stay still or close. The Long Dark explains relighting by hand. A bind prompt now requires an unveiled target in range, even in the Binding Hour. Prop prompts use the server's order and height checks. The rules are unchanged.
- In Chromium with a second WebSocket client, checked both roles and a restart. The first script tried to start through the end-of-round replay. The repeat closed the replay before starting again. Inspected the HUD at 1280×800 and 1024×640 with 3D and audio skipped. Simulated player and ward states exercised taking, placing, the countdown and the Binding Hour. Made the hidden ward label visible and removed duplicate instructions while placing a flame. Legibility on moving backgrounds still needs a human playtest.
- Production build passed with Vite's existing chunk-size warning. All 886 tests passed. After tightening the briefing and removing the repeated prompt, the 92 focused tests passed again.

## Sandbox practice bots (2027-01-01)

- Hosts choose up to seven bots in the Sandbox lobby, within the eight-player limit. Assign Unseen to a bot to practice as a human. B stops bot inputs and resumes them. While playing alone as the Unseen, Shift + 4 or 5 keeps self-preview available alongside targeted scares.
- Bots use normal movement, visibility, damage, cooldowns and Sandbox recovery. They have no voice peers. Restart keeps the roster, switching modes clears bots and only real players can inherit a room.
- Bots originally tried to walk through low furniture. Checking foot clearance separately from sight fixed the blocked routes in a simulation of 252 spawn-to-ward runs. The compiled server passed a one-bot hunt and a seven-bot freeze and restart on all eight lobby maps. A frozen human bot took damage and ran away from a jump scare after resuming.
- Inspected the lobby in Chromium. Automated checks with 3D rendering and audio skipped verified both roles, the freeze toggle, a self-preview with bots, no bot voice connections and a restart. Group difficulty and timing still need a human playtest.
- Production build and 881 tests passed. The first build with the new tests caught a malformed bot count passed through the typed test helper. That invalid input is now sent directly over the test socket.

## Chain leaps and automatic reloads (2027-01-01)

- The Unseen remembers a tap up to 140 ms before contact and can leap for 100 ms after stepping off a ledge. Launch within 600 ms of a catch to spend 16% stamina. A normal leap still costs 20%. The existing grip hint and stamina meter show the opportunity and chain count.
- The last round in a Purge magazine starts a normal reload from reserve. Swapping cancels it. Returning to an empty gun starts a fresh reload. Damage, fire rates and ammo totals are unchanged.
- Production build, 846 unit tests and 30 live-server tests passed across runs. The first run exposed an intermittent audio test. Counting breaths in two short intervals sometimes tied. Checking the time between breaths passed 24 randomized runs.
- Chromium checked solo previews, guest join and a room restart. The headless renderer was too slow to time a second jump from rendered frames. With rendering skipped and plain snapshots, two Space taps 169 ms apart showed Chain ×1 at 64% stamina. A separate WebSocket check confirmed the linked launch and stamina cost on the compiled game. A group playtest should check how the extra mobility feels against soldiers.

## Solo scares and fear audio (2027-01-01)

- A lone Sandbox player can use 4 and 5 immediately. Each key runs the same private effect and sound as a targeted scare. The HUD switches back to targeting when another player arrives. No new server messages or changes to combat cooldowns.
- Six variations of a pant, a paired heartbeat and a short response to a haunting. The response settles over eight seconds or follows existing fear if it stays high. The local mix does not change the server fear value, proximity warnings or the Unseen’s tracking sounds.
- Production build and all 841 unit tests passed. The two fear WebSocket tests also passed. An automated Chromium check used both keys, joined and removed another client, restarted the room and captured staged frames under software rendering. The browser audio render of rising and falling fear peaked at −11 dBFS with no clipping. Listen on speakers and headphones with voice chat to assess balance.

## Private hauntings (2027-01-01)

- Aim the Unseen toward a living human within 30 m, even through walls. The HUD names the target. Press 4 to send a whisper and a figure that can move closer once out of sight. Press 5 for a breath and a short masked lunge. Reduced Motion substitutes a stationary figure. Neither power deals damage.
- The server verifies bearing, range, role and the shared 20 s cooldown. Only the victim gets the phantom. The caster gets a private confirmation. The figure stays out of shared snapshots, hit detection and Polaroids.
- Production build and 866 tests passed. A restart test initially assumed the same player would stay the Unseen after Purge. It now explicitly reselects the caster. Two automated Chromium clients and a third WebSocket observer checked both keys across a restart on Ashgrove Manor. The first key test timed out. The repeat waited for server aim confirmation and verified the private deliveries. Staged frames under software rendering showed the mask during the rush and a clear view afterwards. Live timing, sound balance and the effect on friends still need a human playtest.

## Purge gunfire (2027-01-01)

- Firing refreshes a soldier's tracking mark. That used to trigger the flare effect on both clients. Only marks on the Unseen now trigger flare feedback. Gunfire still reveals the shooter and draws one sound cue for the Unseen.
- Shorter, smaller muzzle lights and no first-person tracer. Shot events now identify which pellets hit scenery before coordinates are rounded. Only confirmed surfaces get bullet holes and dust, with at most two puffs per shotgun blast.
- Production build passed. All 860 tests passed across 51 files. Replaying seven tracking updates went from seven false flare events per client to zero.
- Two automated Chromium clients on Hollow Lane verified a rifle burst, a pistol shot into the sky and a shotgun blast after a round restart. No persistent muzzle light or sky debris appeared. The first capture run timed out between weapons under software rendering. A repeat with fewer captures completed. A human check of brightness in a dark room at normal frame rates is still useful.

## Codex setup (2027-01-01)

- Updated `AGENTS.md` for the current modes and test projects. [Gunfire handoff](docs/codex-handoff.md) records an unverified visual report for a future playtest.
- Added `npm run dev:codex` for hosts that deny the IPC pipe used by `tsx watch`. Server edits require a restart. The regular dev, build and deployment commands are unchanged.
- Node 24 on Linux: clean dependency install, production build, compiled server health and index, fallback dev client and server health, and WebSocket connection checked. All 859 tests passed across 51 files, including the live WebSocket suite. Vite reports a large bundle. No graphical playtest in this setup pass.

## Polish pass: hands, Hollow Lane, sound, HUD (2026-12-31)

- **First-person Unseen** (`src/visual/clawHands.ts`): jointed hands that breathe, plant on the real wall or ceiling, crawl hand over hand, reach for the surface a leap will hit, catch on a slash and tremble before a stab. Input is not delayed. Leap, grip and landing shake became a small brace and dip. New setting: Camera motion (Full / Reduced).
- **Hollow Lane** (`src/visual/hollowLane/`): houses, vehicles, trees, street and horizon redrawn on the same collision boxes, with baked moon shadows and lamp pools. In the Unseen's eyes the street's surfaces are grey, so lamplit walls never look like people.
- **Sound**: 13 walking surfaces (was 5), landings, steeper distance and wall filtering, ambience at fixed places, lulls on a random clock. Blast, trip alarm and stab wind-up are much louder; a blast carries across the map.
- **HUD and rules**: main keys stand out, refusals share one line by the prompt, repeated feed lines merge. `shared/outcomes.ts` decides every won round on the server and writes the lobby, timer and how-to text; `tests/outcomes.test.ts` fails if they diverge. **Purge: when time runs out, the Unseen wins.** No released text said otherwise, but the README omitted the clock and the lobby and replay named the winners differently.
- **Merging**: reactive windows sit in the redrawn frames, a wrecked van also kills the baked light around it, a trip beam fades near your eye.

Measured on Hollow Lane at 1080p, AMD integrated graphics, before → after:

| Quality | GPU ms | CPU ms | fps | Draw calls | Triangles |
|---|---|---|---|---|---|
| low | 3.1 → 5.1 | | 58 → 57 | 113 → 95 | |
| medium | 4.6 → 7.1 | 1.8 → 2.2 | 57 → 57 | 114 → 96 | 92k → 357k |
| high | 9.2 → 11.8 | | 44 → 33–42 | | |

- **Checked**: 830 unit tests, all seven live-server files, a real browser fight (slash 100 → 70, stab kills), a trip alarm placed in the browser, fixed views of all eight maps, 2,900 random views of Hollow Lane without a white frame.
- **Unverified**: nobody has listened to the sounds; no human playtest; wrecking the van and most reactions were staged on the client for screenshots; other graphics cards.
- **Known limits**: Hollow Lane alone got the new look and reactive things. It costs about 2.4 ms more GPU time per frame and 0.9 s more on first load. Switching to high quality stalls for about half a second. Some thin things can be walked through (ajar car door, swings, sign posts). A hand can plant just past the edge of a low crate. The third-person climbing pose has its back to the wall. Other players' landings are silent. The walking test bot gets stuck beside the kitchen steps of Sterling House.

## The street answers back (2026-12-31)

- **21 reactive things on Hollow Lane** (`shared/reactive.ts`): car alarms, bus horn, the removal truck's roller door, televisions, doorbells, mailboxes, windows, the streetlight and pumpkins. The server decides; each snapshot carries only what is happening now, so late joiners see the same street, and a new round clears it. Other maps need only a list.
- **No new keys.** E when a hand has nothing better to do (props, wards, lantern, revive and machine come first); bullets, blasts and thrown props; and the Unseen's own abilities: Disturb wakes what it looks at (its key names it), Blackout cuts the power around it until it ends, a Decoy beside a front door rings the bell, a stolen voice thrown within 3 m of a working television comes out of it. Consent, privacy and retention of voices are unchanged.
- **Only information and mood**: no damage, no resources, no changed cooldowns. Each thing rests after it ran; glass stays broken for the round.
- **The great machine** stutters while it is being wrecked, dies in sparks, then stays dark and red with a loose wire until repaired.
- Checked: unit tests, real WebSocket clients (alarm seen alike by three players and a late joiner, abilities, television voice, gunfire, restart), and screenshots of each effect, most of them staged on the client.
- **Known limits**: Hollow Lane only. It has no garage, so the truck's door stands in. Doors and windows move for the eye only, never for collision. Sounds were not heard. Not played by real people.

## Climb anything, higher rooms, Purge closer to The Hidden (2026-12-31)

- **White screen fixed**: the flashlight's brightness became NaN beside ledges (`beamDim` in `src/visual/quality.ts`).
- **Climbing** (`shared/unseenMove.ts`, run alike by server and client): Space leaps where you look and sticks to walls and ceilings, WASD crawls, Space leaps off, C lets go. Stamina holds five leaps.
- **Higher walls and ceilings** on every map (`shared/maps/space.ts`).
- **Purge** is the opening mode: 4-minute rounds, no revives, a fragile Unseen (160 health + 50 per soldier) that slashes, winds up a killing stab, throws three pipe bombs, senses soldiers through walls while still, and heals on bodies. Soldiers place trip alarms. Whoever kills the Unseen plays it next; the next round starts by itself after 15 s.
- **Known limits**: balance is untested with real groups. `tools/balance/purge-sim.ts` still models the older rules. Not taken from The Hidden: ammo resupply, night vision, pinning bodies.

## Smooth movement, a visible mic, louder lies and three borrowed floor plans (2026-12-30)

- **Movement**: server and client now run the same rules (`shared/movement.ts`). Commands carry a number and a duration, the client replays what the server has not confirmed, and a client can only spend server time that has really passed (at most 300 ms saved up). Lantern, beam, burst and stagger speeds are predicted correctly, starts and stops ease over less than 0.1 s, stairs glide, head bob is weaker, and other players are drawn with a delay that adapts to the connection. `tests/movement.test.ts` simulates delay, jitter and loss.
- **Microphone row** above your own bars: a live level and a few words on who can hear you. It never says anything about anyone else.
- **Mimic**: the Unseen is told when it has stolen a voice, key 2 names the voice it will use, a card and a dim ring in the world show it playing, and every refusal has a reason. A voice aimed past the edge of the map lands short of it instead of failing.
- **Three maps** whose floor flow follows a well-known one, with everything else original: `sterling-house` (Counter-Strike's Office), `orpheum-theatre` (Kino der Toten) and `halcyon-ferry` (The Skeld). `tools/map-walk.ts` reached every goal on all eight maps.
- **Pickup sound**: the bell is gone; hands close on wood, glass or metal instead.
- **Lag**: unlit lights no longer cost anything, maps are drawn in 48 m chunks, every shader is compiled in the lobby, and the picture gets slightly softer within a second when a computer cannot keep up (before: about five). Medium at 1920x1080 on an integrated AMD chip: Starfall Galleria 11.4 to 4.6 ms, MS Halcyon 13.1 to 7.1 ms per frame. The freezes at the first shot, breaking glass and the first sight of the Unseen are gone; the start of a round still has one frame of roughly 60 to 140 ms. Switching to high quality costs a freeze of about 0.7 s, but the game never does that by itself. `shaderTuning.ts` patches three.js shader text and throws if an upgrade changes it.
- **Known limits**: nobody has judged the new sounds by ear or played the new maps with real people. Sterling House has much more cover than the other maps, and the ferry's hold and winch room are a long way apart; both may need balancing. Mimic was tested with recorded voices, not real microphones. Shots are rewound by at most 250 ms.

## Status (2026-12-29, integration of the polish + feature wave)
Playable locally. `npm test` passes 351/351 (26 files, including real-WebSocket suites) and `npm run build` succeeds. The compiled server was smoke-tested on loopback: `/health`, static client, deep links, `/ws`, 8-player rooms, 9th-player rejection, host handover on leave, late join. Browser-checked in the built-in browser on an AMD integrated GPU: all three maps render with the new lighting, 60 fps at 1920x1080 medium and at pane size with 7 players (p99 17 ms), HUD at 1280x720, ~700 px and 360x640. Not yet hosted online.

## Blows you can feel, hands that work (2026-12-30)

- **Combat**: everyone nearby now sees and hears a wound (before, most were silent and invisible: the server's hit event claimed the slot without a position). People grunt, the downed moan now and then, the Unseen cries out when shot. Blood sprays, stains floor and walls, pools under the fallen and drips from anyone below 35 health; it is dark and never glows. The hurt flinch. The Unseen's claws get a hit marker, red when someone goes down.
- **Hands** are sculpted as one skin (`src/visual/handSculpt.ts`): real grips on every gun and tool, and bonier claws with joints, tendons and veins for the Unseen. Built one at a time after page load.
- **Reloads** are worked by hand, step by step (`reloadMotion`), with the sounds on the same marks: magazine out, magazine in, slide or charging handle; shells one by one, then the pump.
- **Muzzle flash** light sits at the barrel (yours and teammates'), about 70 % dimmer, and is held 0.45 m back from walls.
- **Radio**: while V is held, a set in the hand (Hunt) with a lit lamp and a small card: on air, seconds left, your own level, or why nobody hears you (jammed, flat, mic off).
- **Throwing**: throws and landings are more than twice as loud and carry further, wall hits and landings on raised floors are no longer silent, and thrown bottles shatter on the first wall or floor. The server decides; a new bottle returns after 30 s once nobody is within 9 m.

Checked: unit and live-server suites; both roles in headless Edge against a real server, with wounds staged on the client.

Limits: none of the new sounds were judged by ear. Not played by real people. Thrown things still pass through players.

## A calmer HUD (2026-12-30)

- **One job per edge**, the same in play and paused: round at the top centre (clock, wards or boss health, its veil while it burns), map and one goal line on the left, you at the bottom left, your keys at the bottom right, news at the top right. Boxes, pills and the monospaced labels are gone.
- **Nothing is said twice.** The goal line now changes with the round (carrying the flame, Binding Hour, Long Dark). Flares are counted on their key. Cooldown seconds replace the picture, so the key and name stay readable. Humans standing shows in Hunt once somebody is down.
- **One pause card** (Esc) holds the full objective, controls, settings, End round and Leave room; it replaces six separate panels. H switches between three key controls and all of them.
- HUD styles live in `src/hud.css`, rewritten without the old layers of overrides.
- Checked in headless Edge against a real server, with states forced on the client: both roles in Hunt and Purge, 7 to 9 window sizes from 1920x1080 to 375x740 and 844x390, with an automatic overlap check; keys, chat, settings, confirm-to-end and leaving by real clicks. Not checked with people playing. Below about 620 px high the pause card scrolls.

## Open mic, full screen, cleaner steps (2026-12-30)

- **Voice is required.** The microphone opens on the way into a room and stays open; without one you cannot enter, and losing it mid-round pauses you behind a "turn it back on" screen (a second microphone is tried first). The tick boxes for the mic, Mimic, fear sensing and the host's Mimic switch are gone. The first screen says what happens to your voice before the browser asks. This is enforced in the browser only: the server cannot tell a silent microphone from a missing one.
- In the lobby everyone hears everyone, including whoever plays the Unseen next. In a round the Unseen's own voice is still never sent; it speaks through Mimic. V is still the long-range radio.
- Fixed: voice only connected while the tab was being drawn, so a host in another tab could not be heard by people joining.
- **Full screen**: `P` or the button. Esc frees the mouse without leaving it where the browser allows (Chrome, Edge).
- **Steps**: the Unseen's step was a 60-70 Hz boom lasting up to 0.22 s, heard as a second sound; it is now one soft 0.09 s footfall. Tile steps (the mall) carried a second tap in the recording; trimmed. The Unseen hears frightened hearts only while standing still.
- Checked: unit and live-server suites; voice between two browser tabs with generated tones; full screen and microphone capture in Edge with its fake microphone. Not checked: real voices, speakers causing echo, connections between strict home networks (no TURN relay), or how the steps sound.
- Limit: browsers allow microphones only on HTTPS or localhost, so plain `http://` LAN play no longer works.

## Places worth remembering (2026-12-29)

Review against comparable hide-and-hunt games found four gaps: every map was flat, long views ran end to end, nothing in a place could be operated, and six maps shared three sound characters.

- **Raised floors** (`MapRise`, `groundAt`, `canStandAt`): stages, balconies, terraces, stoops, a bandstand that sees over the hedge maze. Server-owned; ledges block walking, sight and bullets; steps are climbed, edges can be dropped off.
- **One great machine per map** (mall lights, ballroom lights, carousel, ice cream van, house generator): a human starts it with E, and for 25 s its light burns the Unseen and charges torches; then it cools for 55 s. The Unseen can wreck it for 70 s. It plays its own tune from where it stands.
- **Layouts reworked** on all five maps: new landmarks, staggered cover, second routes kept. `npx tsx tools/map-audit.ts`, before to after: exposed floor (as the audit tool defines it) mall 14 to 9 %, hotel 9 to 7 %, pier 23 to 14 %, lane 33 to 22 %, manor 14 to 12 %; 95th-percentile view 42 to 35 m on the pier, 54 to 44 m on the lane.
- **Relics moved** closer together in the mall, hotel and pier. Simulated human wins (3 / 5 people, mid skill): mall 25/14 to 63/36 %, hotel 19/8 to 56/51 %, pier 29/14 to 60/34 %; lane 53/38 and manor 60/61 are about as before. The simulation ignores the machine.
- **Room architecture** (`src/visual/wallDressing.ts`): panelling, wallpaper, cornices, neon, curtains, pictures, siding and litter chosen by the room each wall faces.
- **Own sound per map**: bed, reverb, ambient events, score notes. Fixed: three maps read another map's walls and floors for muffling and footsteps.
- **People, guns, the Unseen, hands, HUD, minimap** rebuilt: jointed bodies, new gun models, visible hands; muzzle light cut hard; the Unseen draws nothing at all when hidden and still. The minimap never shows humans the Unseen or its decoys.
- Fixed: the torch bleached near walls; a role change flashed as a wound; the replay stayed open over the next round.

Checked: unit and live-server suites; `tools/map-walk.ts` walks real sockets to every relic and raised floor and starts the machine on all five maps; each map played in the browser as a human with bots, Purge shooting included. Cost at 1920x1080 on an AMD integrated GPU: 19-20 ms high, 10-12 ms medium, 6.5-7.7 ms low.

Limits: no real people have played this; balance is simulated. Nothing was judged by ear, including the tunes. You cannot walk underneath a raised floor. The machine's light is drawn through walls but only burns in line of sight. The Unseen was not played by hand in this pass. Parity with commercial games is not claimed.

## Real places (2026-12-29)

- Three new maps, chosen in the lobby: **Starfall Galleria** (a dead mall on Christmas Eve 1986, the new default), **Grand Aspen Hotel** (snowbound hotel with guest corridors, kitchen, ballroom and an open-air hedge maze) and **Merriweather Pier** (fairground with a mirror maze, ghost train, big top, dodgems and a Ferris wheel). They nod to 1980s mall horror and haunted-hotel films; layouts, names, signs and patterns are our own. Hollow Lane and Ashgrove Manor stay. The research facility left the lobby but is kept in `MAPS` as a test range.
- Room-name signs are gone from every map: `labels` are never drawn. What hangs on walls is what the place would really have (shop neon, room numbers, a road-closed notice).
- Wayfinding moved to the HUD: each ward in the list has an arrow and a distance, for both roles.
- `src/visual/placeDressing.ts` draws `map.decor` and `map.signs` as a few merged meshes. Render only; collision is still the map's boxes.
- `shared/maps/kit.ts` builds walls with doors and seeded mazes; `npx tsx tools/map-plan.ts <mapId>` prints a floor plan.
- Fixed: "Most rattled" was wiped by the automatic return to the lobby; it now shows on the reveal and in the lobby.
- Checked: 558 unit and 24 live-server tests pass (routes, spawns, second routes, reachability); all five maps opened in the browser; 96-127 draw calls on the new maps against 92-97 on the old ones.
- Limits: not played by real people yet, so balance on the new maps is unknown. The mirror maze has three working mirrors; its other panels are metal with lit frames. The two moving rides are decoration.

## Real recordings and fear (2026-12-29)
Recordings were chosen by name, length, loudness and spectrum, not by ear.
- **Recordings**: 38 of the 71 sounds now use CC0 recordings (121 clips, about 750 KB): guns, reloads, footsteps, impacts, doors, creaks, glass, snarls, screeches, heartbeats. Sources in `src/soundscape/recordings/CREDITS.md`; cuts in `tools/audio/picks.json`; rebuild with `tools/audio/import-server.mjs`. Each matches the loudness of the synthesised clip it replaces, which stays as the fallback. Still synthesised: whispers, breaths, bells, choirs, thunder, owls, fire, wind and room beds.
- **Fear** (`shared/fear.ts`, server-owned, 0-1 per human): rises with whip-turns, stuttering sprints, a strained voice, being hurt, a friend going down, and being alone or in the dark; falls faster with a friend in the light. It never reads how near the Unseen is.
- **Voice strain** (`src/voice/nerves.ts`): the speaker's own browser compares loudness and pitch with their normal voice and sends only a number. Lobby tick box, on by default, only active with the mic on. A modified client can lie about it, so voice alone can never reach "terrified".
- **The Unseen** hears frightened hearts through walls and sees who is most afraid. Within 30 m of a terrified human, 2 puts the stolen voice (or a whisper) right behind them, and nobody else hears it.
- **Phantoms**: only the most frightened player gets footsteps, breath, whispers, knocks, or a teammate who is not there and vanishes when lit or approached (no false friends in Purge). The round result names the most rattled player.
- 511/511 tests pass. Not tested: the voice reading with a real microphone, a private Mimic between real voice connections, the balance of any of this with real players.

## Sound and atmosphere (2026-12-29)
Still fully synthesised: no recordings, licences or downloads. Levels were measured, not judged by ear; mix by listening before tuning further (`AUDIO_TUNING` in `src/audio.ts`).
- **Sound library** (`src/soundscape/`): 60+ clips with 1-6 takes each, built from modelled parts (heel + toe + grit, crack + body + mechanism, a jittered throat for the Unseen, stick-slip creaks) replace most oscillator beeps. Rendered once in a Web Worker (about 3 s of work, off the main thread). `npx tsx tools/audio/measure.ts` prints level, brightness and cost.
- **Rooms**: a generated reverb per map (tight facility, open lane with slap echoes, long dark manor); far and walled-off sounds arrive wetter.
- **Walls muffle** what is behind them (duller, about 2 dB quieter per wall). Gunshots are dulled less, so they still give the shooter away.
- **Footsteps** follow the floor (tile, wood, grass, gravel, concrete) and now sit above the ambience; before they were about 10 dB under it. Real and decoy steps share one path. The Unseen sounds the same on every floor.
- **Ambience**: stereo air per map (crickets and leaves, ventilation and transformer hum, a humming flue), 5-7 random distant events per map, sparse bowed notes that thicken with danger, a tension layer that is finally audible, and your own breathing when the heart races.
- **Visuals** (`src/visual/atmosphere.ts`): drifting ground mist, leaves outdoors and ash indoors, a redrawn sky, lightning before thunder, light sags in the facility. About 0.4 ms per frame at high quality. Low quality keeps only the leaves/ash; reduced motion turns off lightning and sags.
- All three maps checked in the browser with no shader or console errors.
- Limitations: distant events are cosmetic and differ per player; occlusion counts walls and ignores doors as openings; the Unseen itself gets no mist tint.

## Tuning swarm (2026-12-29)
Balance figures come from simulations (`tools/balance/`), not playtests.
- Hunt: slower flame supply and kindling, weaker flares and beams, light and snuff speed scaled by team size. Mid-skill humans went from about 100% wins to 39-79%. In the Long Dark a ward can now be relit by hand (E, 15 s); before, it was impossible to escape.
- Purge: Unseen health 500 for up to 2 soldiers, otherwise 100 + 320 each; feeding heals 35%; cling reach 1.2 m and only on walls tall enough. Squads of 3-7 win 46-65%, pairs about 52% (one seed).
- Server hardening: malformed messages no longer crash the process; per-socket rate limit; dead sockets dropped; roles locked mid-round; downed players cannot rejoin alive.
- Look and sound: custom tone mapping fixes crushed darks, taller rooms, weapon kick, smooth gunfire falloff. HUD: one-row keys, one prompt at a time, lobby picker above the fold, sensitivity slider.
- Tests: live-server waits count server ticks; the two known flakes are fixed.
- Open: an Unseen that only hides wins Purge on time; slashes pass through walls within 2.6 m; snapshots contain the Unseen's position (modified clients could cheat); every shot is sent separately, so a full Purge room may be too heavy for the free host; door headers do not stop bullets; no key puts a lantern down; audio not listened to.

## Wave 3 polish (2026-12-29)
- Hand-tested in the browser with bots: wall-cling (Space at a wall, 2.4 m up, 15 s), pounce off the wall (100 -> 66 and a knockdown), feeding in Purge (3 s channel, healed 472 -> 570, soldier out for good, round continues with soldiers left; with one soldier the round ends at once, by design).
- Shots now respect height: a collision only stops a bullet if the bullet is inside the height of its visual boxes, so you can shoot over sofas, counters, pews and low stacks (about 30 pieces each on Hollow Lane and Ashgrove Manor). Downward shots stop on the cover's top.
- Damage falloff: full damage out to 35% of a weapon's range, easing to half at max range (rifle: 14 to 21 m, 7 at 60 m). A clear 55 m sightline across the facility made long-range rifle kills too easy.
- First-person guns use matcap shading so they read in every room (the camera-mounted flashlight had blown top faces white and left sides black), sit a little smaller and lower, and gained details (rail, muzzle brake, ejection ports, side shells, bead and iron sights, hammer). Remote soldiers' guns keep scene lighting.
- HUD: in short and narrow windows (about 600x530) the keys get their own row, and the event feed is no longer squeezed into a 64 px sliver. The cling message now says Click, not "Attack".
- Performance: a 25-shot rifle burst adds about 1 ms per frame (11.8 -> 12.9 ms median render at 1280x720) and 12 draw calls. Measured by timing the renderer directly because the window was in the background.
- Open: a perfect-aim bot does about 127 damage per second with the rifle (a 570 HP Unseen dies in 4.5 s). Real players aiming at a near-invisible target will do far less, but rifle damage needs a real playtest. Cling needs you right up against the wall (0.8 m reach). The prop-physics websocket test still flakes under full parallel load (passes alone).

## Wave 3 (2026-12-29): Purge, cling, tools, omens, mirrors, reveal reel
Built by three parallel agents against a contract the lead wrote first (`shared/wave3.ts` + additive `shared/protocol.ts`), then integrated in `src/main.ts`. 464/464 tests pass (34 files); build clean.
- **Purge mode**: soldiers pick rifle or shotgun (+ pistol) in the lobby; limited ammo, reload (R), swap (Q); server-side hitscan with lag compensation (target rewound to the shooter's view time, max 250 ms); gunfire is a noise at the shooter. The Unseen has health (250 + 160 per soldier), heals by feeding on downed soldiers (hold E, 3 s; the soldier is out for good). Soldiers win by killing it; it wins by downing everyone or at time-out. 8-minute default.
- **Wall-cling + pounce** (the Unseen, every mode): Space at a wall clings (client only asks when a wall is in reach), Click while clinging pounces: knocks a human down for 1.4 s, 34 damage, drops their lantern.
- **Tools** (Hunt humans, chosen in the lobby, G): instant camera (flash marks the Unseen and burns veil; every player sees the polaroid, which shows the Unseen solid if it was in frame), scanner (direction + near/mid/far), med kit, spare battery.
- **Omens** every 70–120 s after 90 s: The Lights Stutter, Blood Moon, Cold Wind, The Hush, The Bell.
- **Mirrors** (2–3 per map) show only the Unseen. **Sound-sight**: the Unseen sees soft rings where noise was made.
- **Reveal reel**: after every Hunt/Purge round (including host-ended rounds) a top-down replay shows where the Unseen really was, with near-miss highlights.
- Integration fixes: reel playback holds players still across the server's skipped (unchanged) samples instead of gliding; host "End round" now sends the reel; soldier keycaps no longer overlap vitals in short narrow windows; the vitals bar uses the Unseen's Purge max health.
- Not verified yet: cling/pounce and feeding were tested over real sockets by tests only, not by hand in the browser; hitscan and line of sight are 2D (low cover blocks shots like a wall); weapon viewmodels are simple procedural shapes; polaroid rendering causes a brief GPU stall per photo; no balance playtest with real people yet.

## Online + feedback pass (2026-12-29)
- Hosted on Render (free plan, Oregon): https://the-unseen-playtest.onrender.com. Verified live: `/health`, HTTPS page, invite deep links, `wss://` with 8 scripted players (20 snapshots/s, 9th rejected, no errors), ~107 ms ping from the developer's machine.
- Render's Cloudflare edge strips WebSocket permessage-deflate, so snapshots are now deflated in-app (`/ws?z=1`, binary frames): live traffic fell from 141 to 26 KB/s per player (9.3 to 1.7 Mbit/s per full room).
- Maps felt small (60x44 m): every layout is now spread 1.6x at load (`shared/maps/scale.ts`) to 96x70 m. Walls, floors and buildings stretch while furniture, cars and crates keep real size; signs and wall fixtures stay on their walls. `tests/map-scale.test.ts` checks no wall joints open, everything stays reachable, and spawns, wards and props stay clear. Fog was thinned to match. Rule tests run on authored coordinates (`UNSEEN_LAYOUT_SCALE=1` in the test env).
- HUD felt cluttered: while the mouse is captured, the HUD keeps only the timer, light pips, a one-line objective, the wards that still need you ("Still dark" / "Still lit"), vitals and keys. Esc brings back the full objective, controls, chat input, volume and room buttons.
- Limitations: wall heights were not raised, so large indoor rooms can still feel low-ceilinged. Frame rate on the test laptop measured 44 fps in this pass for both the old and new builds (60 fps earlier in the day), so the larger maps were not the cause, but performance on other machines is unmeasured.

## Wave 2 (2026-12-29): look, feel, and the light tug-of-war
Built by coordinated agents with non-overlapping file scopes, then integrated and validated by the lead session.
- Originality: map ids that referenced existing games were renamed (`hollow-lane`, `ashgrove-manor`) and both layouts were redesigned as original spaces. Ward/heartbeat/perk mechanics were redesigned to avoid resembling Dead by Daylight's generator loop and terror radius.
- Visuals (`src/world.ts`, `src/visual/*`): procedural textures, per-map moods, merged map geometry, post-process (grade, vignette, grain, subtle aberration), refraction shimmer for the Unseen (never fully invisible), jointed human avatars with name tags, prop models, pooled effects, quality levels with auto-downgrade. Integration fixes: an albedo floor (map palettes were too dark to read), double-sided signs (no mirrored text), rendering continues when the window loses focus (it previously froze), spawns auto-face open space.
- HUD/lobby (`src/ui/*`, `src/style.css`): invite links (`?room=CODE`), copy code/link, role cards, how-to-play, collapsible controls (H), ward list and light meter, battery/flares/veil/hunger meters, channel bar, cooldown overlays from server cooldowns, motion toast, Binding Hour / Long Dark banners, Echo view, host "End round → lobby", narrow and short layouts, reduced motion.
- Feel/audio (`src/feel/*`, `src/audio.ts`): snapshot interpolation for remotes, local movement prediction with reconciliation, camera bob/roll/FOV, per-map procedural ambience, spatial one-shots, limiter, louder default mix (0.65), flashlight-flicker proximity warning (no heartbeat), lantern/ward/snuff/bind/Long Dark cues. Audio unlock now retries on any click/key.
- Server rules (`shared/features.ts`, `server/index.ts`): light tug-of-war (carry the flame between 4–6 wards, Unseen snuffs; Binding Hour; Long Dark; time-out by lit count), Veil/focus beam/flares/Unveil/Bind, battery (160 s drain, 1.25x in the dark), 3 flare charges, private motion bearing, flashlight exposure with LOS, hunger, blackout, decoy, ambush, revive, Echoes with ping, cooldowns in snapshots, structured round winner, input validation.
- Voice (`src/voice/*`, `server/voice.ts`, `shared/voiceProtocol.ts`): opt-in WebRTC proximity voice; the Unseen hears nearby humans; V walkie-talkie with server-owned battery and blackout jamming; Mimic (the Unseen replays stolen 3.5 s clips at its aim, key 2) with consent checkbox, host toggle, in-memory-only clips purged at round end; STUN by default, TURN via `VOICE_ICE_SERVERS`.
- Network: WebSocket permessage-deflate (about 22x less traffic), snapshots serialized once per audience, decoys masked as footsteps for humans, 64 KB message cap.

## Known Limitations (current)
- Voice has only been unit-tested; no real microphones, devices or NAT traversal have been tried. Mic needs HTTPS or localhost. No TURN relay is configured. Proximity rules are enforced client-side (a modified client could overhear).
- Audio has not been listened to by a person: loudness balance, flicker crackle, choir/stinger levels and Echo muffling need a listening pass.
- No full first-person traversal of every door/route in the browser; reachability is covered by grid flood-fill tests only. Stairs/balconies are visual only.
- The 60 s Long Dark grace, 45 s expiry and round timer are covered by pure tests, not over a socket.
- Render deployment config (`render.yaml`) is verified locally only; no online service exists yet. CPU/bandwidth were measured on a desktop, not on Render.
- Next wave (approved, not started): wall-cling + pounce, Purge mode (soldiers vs a killable Unseen), round-end reveal reel, instant camera, mirrors, Omens, sound-sight, per-player tools.


## Decisions
- Desktop-browser-first Vite + Three.js client.
- Authoritative custom WebSocket server instead of Colyseus for the prototype to reduce dependencies and room-runtime complexity.
- Custom deterministic physics uses server-owned props and facility AABBs rather than Rapier. This meets the prototype requirement and avoids a large engine dependency.
- Procedural audio and geometry keep the slice original and dependency-light.
- No accounts, persistence, progression, paid APIs or external AI. Public STUN (Google) is the only third-party service, used only for voice.

## Implemented
- Repository conventions and authoritative gameplay specification.
- Vite/TypeScript/Three.js client shell, lobby, HUD, pointer-lock controls, chat, and host controls.
- Procedural abandoned-facility map with reception, labs, security, containment, maintenance, break room, courtyard, vertical balconies, fog, shadows, flickering lights, signs, and 14 interactive props.
- Custom authoritative WebSocket server with 6-character rooms, 8-player room cap, role assignment, snapshots, server movement validation, walls, AABBs, props, cooldowns, health, round state, and disconnect cleanup.
- Human movement, flashlight, motion detector, stun flare, grab/drop/throw, and incapacitation.
- Entity near-invisibility, stronger movement, attack, whisper, disturb, reveal, and marked-state feedback.
- Procedural spatialized-style Web Audio, ambience, footsteps, impact, UI tones, and supernatural noise tones.
- Windows startup documentation and a shared protocol plus pure-rule unit tests.

## Known Issues
- Not yet validated: package availability, TypeScript compilation, browser rendering, WebSocket behavior, multi-client networking, input edge cases, and tests.
- Server movement has no client-side prediction/interpolation, so network feel under latency is not yet tuned.
- Physics is intentionally lightweight and prop-to-prop/player collisions are not implemented.
- Wall, floor, and ceiling attachment for the entity is represented by vertical jump boost and map balconies, not true ceiling traversal.
- The entity can reveal, but decoy silhouettes and possession are not yet implemented.
- Reconnection and room persistence are not implemented.
- No structured camera/equipment 3D model, animation rig, or licensed third-party asset attribution is needed because the prototype uses procedural assets.

## Static Correctness Pass
- Per-player movement now uses finite/clamped input and a per-player elapsed-time timestamp instead of room tick phase.
- Express 5 uses a catch-all middleware fallback; it does not rely on an Express 4-style wildcard route.
- Lobby and role HUD DOM are rebuilt only on structural role/settings changes, preserving chat focus and event history.
- Chat and event text are inserted through `textContent`; server names/chat are sanitized and player names are escaped in lobby markup.
- Keyboard game actions are suppressed in form fields and keys clear on blur/pointer-lock loss.
- WebSocket URLs use `wss/ws` same-origin in production and port 8080 when using Vite port 5173.
- Join codes are validated, generated room codes avoid collisions, role assignment enforces one entity, and disconnect handling transfers host/ends entity-less Hunt rounds.

## Map Integration Pass
- Added authoritative `mapId` to room snapshots and host map selection.
- Preserved the research facility as the default map.
- Integrated the suburban and manor grayboxes through the shared map registry.
- Server movement, prop physics, join/reset/respawn spawns, and bounds now resolve against the selected map.
- Client geometry, labels, fog, and procedural atmosphere cues switch with the selected map.
- Added focused source tests for map selection, role-aware spawns, collision bounds, and Hunt/Sandbox round transitions.

## Facility Walls and Spawn Allocation
- The 26 existing Research Facility wall boxes now live in `shared/maps/facility.ts`. Three.js draws the boxes and the server uses their derived horizontal footprints for movement, moving props and spawn checks. The previous private server rectangles are gone.
- Moved the courtyard spawn from (20, 12) to (23, 14) and the chair from (20, -10) to (20, -8) to clear visible partitions. Added three spare facility starts for crowded rooms.
- Round starts, restarts and map changes reserve the entity first and apply a complete set of placements together. Joins and Hunt respawns check current living players, including earlier respawns in the same tick.
- Spawn clearance is horizontal. Allies need one unit and opponents need seven, beyond the six-unit flare range. If every eligible start is covered, the server declines a join or retries a respawn on the next tick. Players can still move together after spawning.
- Added `tests/facility-walls.test.ts` and `tests/spawn-allocation.test.ts` for wall alignment, routes, clear starts, all entity assignments at 2–8 players, replacement joins, respawns and unavailable starts. Neither suite was run in this pass.

## Remaining Map Validation
- Check the build and tests, then walk the facility shell, reception partition, lab gaps and containment entrances from both sides. Decorative furniture and balconies remain visual-only.
- Visual traversal of house entrances, mansion loops, and flanks requires browser playtesting.
- Check 3/4/8-player rooms across all maps with a non-host entity, map changes, restarts, late joins and simultaneous respawns. Check sightlines and whether the seven-unit buffer feels sufficient.
- Graybox stair and balcony cues are visual-only; no vertical traversal is claimed.

## Sandbox Recovery and Prop Flight
- Flare hits refresh the mark in both modes. Only Hunt increments the containment counter and ends on hit four. Hunt retains its timer, elimination rules and optional next-tick respawn.
- Sandbox uses a server-only 1,500 ms recovery deadline independent of the respawn toggle. The first eligible tick restores configured health, spawn facing and grounded movement state. The server checks live occupancy again for each arrival. Deadlines are cleared on recovery, reset and departure.
- At the usual 50 ms tick, expect roughly 1.5–1.55 seconds before recovery. Server stalls can extend this. A capacity regression checks the three current maps for a free human start at the eight-player cap. If no safe position exists, the server retries each tick without relaxing spacing. This also applies if a downed player inherits the entity role.
- Free props use gravity of 18 units/s², horizontal drag and the existing map footprints and bounds. Elapsed simulation time is capped at 100 ms per tick with steps of at most 50 ms. Extended stalls slow simulation. Floor contact at y = 0 stops all velocity. Drop, incapacitation and disconnect ground held props immediately at their last horizontal position.
- Added real WebSocket coverage in `tests/gameplay-websocket.test.ts`. A separate server binds an OS-assigned loopback port, which the startup log now reports. Tests use normal player intents, ordered events and fresh snapshots for four distinct flare hits, both respawn settings in both modes, movement after recovery, throws, disturbance and carrier departure. The routes and prop selections depend on the current facility and suburban layouts.
- Added unit coverage for uneven ticks, vertical-only flight, held props, wall response, settling and human spawn capacity. No commands, tests or browser playchecks were run during this pass.

## Other Open Integration Work
- The host still needs an in-round restart control. Verify Sandbox recovery in a full room, host migration and role changes during incapacitation.
- Grab, carry and release still need wall and bounds checks. Flight uses horizontal collision footprints at all heights and a flat ground plane. There is no prop stacking, impact damage or collision with players. Other maps' prop placements and prop visuals after map switches need separate validation.
