# The Unseen

This is an existing multiplayer browser game. Continue from the checked-out
branch. Read the newest relevant entries in `PROGRESS.md`, then inspect the
code and tests for the requested change. Early plans describe older builds.
Check `git status --short --branch` first and preserve unrelated local edits.
Keep fixes scoped to the request. Avoid adding accounts, progression,
matchmaking, dependencies or paid services unless the task calls for them.

## Local development

- Use Node 22.12+ (Render pins 22.12.0) and npm. Run `npm ci --include=dev`
  on a fresh checkout or after the lockfile changes. Keep dependency versions pinned.
- `npm run dev` starts both the TypeScript server and Vite. Open
  http://localhost:5173 and check http://localhost:8080/health.
  Free ports 5173 and 8080 first. If Vite falls back to 5174, the client
  will look for WebSockets on the wrong port (see `shared/network.ts`).
- If `tsx watch` fails with `listen EPERM` on its IPC pipe, use
  `npm run dev:codex` and open http://127.0.0.1:5173. This keeps Vite
  hot reload and avoids the server watch process. Restart after server edits.
- Joining a room requires microphone access. Use localhost or HTTPS.
  For automated tests, use a synthetic mic in an isolated browser profile.
  Preserve the voice notice, capture lifecycle and cleanup.
- `npm run build` checks TypeScript, compiles the server and builds the client.
  `npm start` serves the compiled game and WebSocket endpoint on the same port
  (8080 by default). Keep generated output and secrets out of Git.

## Where to work

- `server/index.ts` owns rooms, the game loop and gameplay validation.
  Clients send intent. Never trust client positions, roles, health, inventory,
  physics, cooldowns or rewards. Keep short room codes and in-place restarts.
- `shared/protocol.ts` is the wire contract. Update it, both endpoints and
  regression tests together when messages change. Keep shared logic usable
  by both Node and the browser.
- Modes are Purge, Hunt and Sandbox. Keep win rules and player-facing text
  aligned through `shared/outcomes.ts` and `tests/outcomes.test.ts`.
  In Purge the Unseen wins on timeout.
- `src/main.ts` handles input, networking and UI integration.
  `src/feel/integration.ts` reconciles local feedback with server events.
  Avoid playing effects twice when a predicted action is confirmed.
- `src/world.ts` connects the Three.js scene to `src/visual/`.
  Keep map visuals aligned with collision data in `shared/maps/`.
  Reuse procedural assets and attribute licensed additions.
- Preserve quick onboarding. Keep controls and objectives readable in the HUD.
  When changing input, check role-specific bindings and help text.

## Verification

- For the reported Purge gunfire effects, see [the reproduction notes](docs/codex-handoff.md).
- Run focused tests first, e.g. `npm test -- tests/outcomes.test.ts`.
  `npm test` runs Vitest unit tests followed by real WebSocket server tests.
  Use `npm test -- --project live-server` for the latter alone.
- For code changes, run the build and relevant regression suite. For multiplayer
  changes, test two clients in one private room, both roles and a round restart.
  For rendering changes, inspect the actual browser output in motion.
- Update `PROGRESS.md` for implementation milestones. Record what ran, what
  failed and what still needs a human playtest. Separate visual observations
  from automated assertions. Leave publishing and deployment to the owner
  unless requested.
