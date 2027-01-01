# The Unseen — Phase 1 Prototype

## Windows Startup (after dependencies are approved and installed)

From PowerShell in this folder:

```powershell
npm install
npm run dev
```

Open `http://localhost:5173` in the first browser tab. Other tabs or PCs join at `http://<server-host-lan-ip>:5173` and enter the room code. The server must be reachable on port `5173` (HTTP/Vite) and `8080` (WebSocket). For local Windows testing, Windows Firewall may need to allow Node.js for Private networks. Browsers only allow microphones on HTTPS or `localhost`, and an open microphone is required to enter a room, so other PCs cannot play over plain `http://<lan-ip>`. Use the hosted HTTPS deployment, or a tunnel with HTTPS.

Useful scripts:

- `npm run dev` — Vite client and authoritative WebSocket server.
- `npm run build` — type-check and production build.
- `npm test` — unit and real-WebSocket tests (about 350).
- `npm start` — run the compiled server (run `npm run build` first).

Online playtest: https://the-unseen-playtest.onrender.com (Render free plan; the first visit after it sleeps takes about a minute). See [deployment instructions](docs/deployment.md).

## How to play (30 seconds)

One player is **the Unseen**, nearly invisible; everyone else works together against it. The HUD always shows your objective and keys; press **Esc** for the full list, settings and leaving.

**Purge** (the mode a new room opens in) is a squad with guns against one hunter. The soldiers win by killing the Unseen. The Unseen wins by taking every soldier or outlasting the clock.

- A round lasts 4 minutes unless the host changes it. Nobody is revived; the dead watch the rest of the squad.
- Soldiers pick a rifle or a shotgun, and carry a pistol and one trip alarm. Every shot is heard.
- The Unseen leaps between walls and ceilings, slashes, winds up a stab that kills, throws pipe bombs, and heals by feeding on bodies.
- Whoever kills the Unseen plays it next. If it wins with at least one kill it keeps the part. The next round starts by itself after 15 s.

**Hunt** is a tug-of-war over light. The humans win by binding the Unseen while every ward is lit or holding 3+ lit wards when time runs out. The Unseen wins by keeping every ward dark for 45 s, taking every human, or leaving fewer than 3 lit when time runs out.

- **Humans** carry the flame between wards (E at a lit ward takes a lantern, E at a dark ward places it). With every ward lit the **Binding Hour** starts: burn its veil with a focused beam (hold right-click) and flares until it is **Unveiled**, then press E next to it to **bind** it.
- **The Unseen** snuffs wards and dropped lanterns (E). Light burns its veil, so it blacks out lamps first.
- Downed humans become **Echoes**: ghosts who can ping the Unseen (Q) and wait for a revive (E). With respawn on they come back by themselves instead.

**Sandbox** has no timer and no winner. After each Hunt or Purge round the **reveal reel** replays it from above, showing where the Unseen really was.

## Controls

| Key | Human | The Unseen |
|---|---|---|
| WASD / Mouse / Shift / C | move / look / sprint / crouch | same; on a wall or ceiling C lets go |
| Space | jump | leap where you look; you stick to walls and ceilings |
| E | take/place flame, bind, revive, start the great machine, grab/drop | snuff ward or lantern, wreck the machine, grab/drop; Purge: feed on a body |
| Click | stun flare (or throw held prop); Purge: fire | slash (or throw) |
| Right-click | hold: focus beam, burns the veil, drains battery | Purge: stab |
| G | your lobby tool (camera, scanner, med kit, battery); Purge: trip alarm | Purge: pipe bomb |
| F | flashlight | blackout (lights die nearby) |
| Q | motion scan (direction only); Purge: swap weapon | decoy footsteps |
| R | stun flare; Purge: reload | reveal surge; Purge: sense soldiers through walls |
| 2 | motion scan | speak ahead in a stolen voice (or whisper) |
| 3 | flashlight | disturb what you look at (car alarm, window, television), or the nearest prop |
| 4 | — | aim at a human within 30 m to send a private apparition that moves closer when they look away |
| 5 | — | jump scare the targeted human. Both powers share a 20 s cooldown and work through walls |
| V (hold) | walkie-talkie | — |
| M / P | map size / full screen | same |
| Enter / H / Esc | chat / hide controls / free cursor | same |

**Chain leaps** — As the Unseen, tap **Space** again just before touching a wall or ceiling, or within 0.6 seconds after grabbing it. Aim where you want to go. Each quick launch costs 16% stamina instead of 20%. The stamina meter counts your chain until you touch down, drop, or hang too long.

**Purge reloads** — Fire the last round to start reloading from your reserves. Hold the rifle trigger to resume fire when ready. **R** still reloads early and **Q** interrupts a reload to switch weapons.

**Practice bots** — Create a room, choose **Sandbox**, then select **1–7 bots** in Host settings. Each bot uses one of eight player slots. Leave yourself as the Unseen to chase the bots and aim **4** or **5** at them to make them flee. To practice surviving, click **Unseen** beside one bot before starting. It will stalk, haunt and slash you. The host can press **B** to freeze or resume bot actions. End the round to change the count or turn bots off. Changing modes removes them.

**Solo Sandbox** — Start Sandbox alone with bots off and face an open space. Press **4** to see an apparition, then look away and back. Press **5** to preview the jump scare. Both previews include a racing heartbeat and heavy breathing that settle over eight seconds. Repeat immediately. If you're the Unseen playing with only bots, hold **Shift** while pressing **4** or **5** for the same self-preview. Reduced camera motion substitutes a stationary apparition for the lunge. When a friend joins, the keys resume targeting other players with the usual shared cooldown.

Your flashlight flickers when the Unseen is close. Voice is required: the microphone opens on entering a room and stays open (see the notice on the first screen about Mimic). Browsers only allow microphones on `https://` or `localhost`, so a plain `http://` LAN address can no longer be used to play.

## Multiplayer

Create or join a private room from the lobby. The host assigns roles and starts/restarts rounds. State such as health, position, inventory, and props is owned and validated by the server.

## Dependencies

Install the pinned packages with `npm install` if they are not present.

| Package | Version | Source |
|---|---:|---|
| three | 0.180.0 | npm: `three` |
| express | 5.1.0 | npm: `express` |
| ws | 8.18.3 | npm: `ws` |
| vite | 7.1.5 | npm: `vite` |
| typescript | 5.9.2 | npm: `typescript` |
| concurrently | 9.2.1 | npm: `concurrently` |
| tsx | 4.20.5 | npm: `tsx` |
| vitest | 3.2.4 | npm: `vitest` |
| @types/node | 24.3.0 | npm: `@types/node` |
| @types/ws | 8.18.1 | npm: `@types/ws` |
| @types/express | 5.0.3 | npm: `@types/express` |

Versions are pinned for reproducibility. Vite 7 expects Node.js 20.19+ or 22.12+.

## Scope Boundary

This is the Phase 1 prototype, not a public commercial service. It includes a playable facility, roles, gadgets, abilities, props, private-room networking, and host controls. It does not include profiles, progression, achievements, unlockables, matchmaking, public deployment, or persistent storage.

## Maps

The lobby host can select:

- Starfall Galleria (default): a mall that closed on Christmas Eve 1986.
- Grand Aspen Hotel: long carpets, a dead ballroom, a hedge maze.
- Merriweather Pier: an abandoned fairground with a mirror maze.
- Hollow Lane: a too-quiet suburban street of yards, fences and alleys.
- Ashgrove Manor: a decaying manor of long halls and galleries.
- Sterling House: a snowed-in office, hours after the Christmas party.
- The Orpheum: a shuttered picture palace with a deep stage.
- MS Halcyon: a night ferry adrift, all steel passages.

Layouts, models and textures are made in code; some sounds are CC0 recordings (`src/soundscape/recordings/CREDITS.md`). Stages, balconies and terraces are climbed by their steps; you cannot walk underneath them.
