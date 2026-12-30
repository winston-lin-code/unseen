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

One player is **the Unseen**; everyone else is **human**. The HUD always shows your objective and keys; press **Esc** for the full list, settings and leaving.

- **Humans:** carry the flame between wards (E at a lit ward takes a lantern, E at a dark ward places it). Light every ward to start the **Binding Hour**, then burn the Unseen's veil with a focused beam (hold right-click) and flares until it is **Unveiled**, and hold E next to it to **Bind** it. Having 3+ wards lit when time runs out also wins.
- **The Unseen:** snuff wards and dropped lanterns (E). If every ward is dark for 45 s (**the Long Dark**), or fewer than 3 are lit at time-out, you win. Light burns your veil, so black out lamps first.
- **Purge** (pick it in the lobby): humans are soldiers with a rifle or shotgun plus a pistol. Kill the Unseen before it downs everyone; gunfire gives you away and it heals by feeding on the downed.
- After each round the **reveal reel** replays the match from above, showing where the Unseen really was.
- Downed humans (respawn off) become **Echoes**: ghosts who can ping the Unseen's position (Q) and wait for a revive (E).

## Controls

| Key | Human | The Unseen |
|---|---|---|
| WASD / Mouse / Shift / C / Space | move / look / sprint / crouch / jump | same (crouch still 2 s = ambush) |
| E | take/place flame, bind, revive, grab/drop | snuff ward or lantern, grab/drop; feed on a downed soldier (Purge) |
| Space | jump | at a wall: cling / let go (otherwise jump) |
| G | use your lobby tool (camera, scanner, med kit, battery) | — |
| Click | stun flare (or throw held prop); Purge: fire | slash (or throw); while clinging: pounce |
| Right-click (hold) | focus beam: burns the veil, drains battery | — |
| F | flashlight | blackout (lights die nearby) |
| Q | motion scan (direction only); Purge: swap weapon | decoy footsteps |
| R | stun flare; Purge: reload | reveal surge |
| 2 | — | speak ahead in a stolen voice (or whisper) |
| 3 | — | disturb nearest prop |
| V (hold) | walkie-talkie | — |
| Enter / H / Esc | chat / hide controls / free cursor | same |

Your flashlight flickers when the Unseen is close. Voice is required: the microphone opens on entering a room and stays open (see the notice on the first screen about Mimic). Browsers only allow microphones on `https://` or `localhost`, so a plain `http://` LAN address can no longer be used to play. `P` toggles full screen.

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

- Research Facility — labs, tunnels and a sealed containment chamber (5 wards).
- Hollow Lane — a dead-end cul-de-sac at night: a half-built house frame, playground, culvert and ravine (6 wards).
- Ashgrove Manor — a decaying manor loop: conservatory, chapel, collapsed ballroom and a servants' passage (4 wards).

All maps are original procedural layouts with no downloaded assets, played at 96x70 m (authored on a 60x44 grid and spread out at load). Stages, balconies and terraces are climbed by their steps; you cannot walk underneath them.
