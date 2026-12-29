# Render Free Web Service Playtest

This configuration is for a small, single-instance online playtest. It is not a production or availability guarantee.

## Deploy

1. Push this repository to a Git provider that Render can access.
2. In Render, create a **Blueprint** from that repository and review the service described by `render.yaml`.
3. Deploy the `the-unseen-playtest` web service. Keep the service on the Free plan and do not add another instance.
4. Open the assigned HTTPS URL. The client and WebSocket endpoint share that origin; the browser connects to `wss://<render-host>/ws` automatically. Use the same HTTPS URL for every player.
5. Check `/health` for a basic HTTP health response, then create a room and invite players with its six-character code.

The build command explicitly includes development dependencies because TypeScript and Vite are build-time tools. It emits the client into `dist/` and compiled server/shared JavaScript into `dist-server/`. The start command runs that compiled JavaScript using Node; it does not depend on `tsx` being installed in production. Runtime packages (`express` and `ws`) remain regular dependencies.

## Runtime and playtest constraints

- Render supplies `PORT`; the server listens on that port and on `0.0.0.0` by default. Do not configure a fixed port or a separate WebSocket service.
- `/ws` is served by the same HTTP server as the client. A same-origin deployment is required; the local Vite-only port exception is not used in production.
- Room, player, and round state exists only in process memory. A restart, redeploy, crash, or free-service sleep loses every room and disconnects its players. There is no persistence or reconnection recovery.
- Free web services sleep after inactivity and can take time to wake. The first page load or WebSocket connection after sleeping may fail or be delayed; reload and reconnect once the service is awake. Do not use this tier for a time-sensitive scheduled event without a backup plan.
- Keep this as one instance. There is no shared state or cross-instance coordination, so scaling horizontally would split rooms and sessions. Render free-tier CPU and memory are constrained, and no load or capacity test has been performed. The game caps each room at eight players, but that is not a guarantee of how many concurrent rooms the service can sustain.
- This prototype has no authentication, moderation tools, persistence, or abuse protections intended for a public service. Share the URL and room codes only with the playtest group, and stop the service when the test ends.

## Voice (WebRTC)

Proximity voice and Mimic are peer-to-peer WebRTC between players' browsers; the game server only relays connection setup. By default clients use Google's public STUN server (`stun:stun.l.google.com:19302`), which sees players' IP addresses. Players behind strict NATs (some school/office networks, mobile hotspots) may fail to connect without a TURN relay; they still have text chat. To add one later, set `VOICE_ICE_SERVERS` to a JSON array of RTCIceServer objects in the service environment, for example `[{"urls":"turn:turn.example.com:3478","username":"u","credential":"c"}]`. Never commit TURN credentials. Microphones require HTTPS, which Render provides.

## Measured capacity (local, 2026-12-29)

On a desktop loopback test with scripted clients using every ability: one 8-player room used about 2% of one CPU core; three simultaneous 8-player rooms (24 clients) used about 8% of one core and 82 MB of memory. Render's Cloudflare edge strips WebSocket permessage-deflate (verified live 2026-12-29), so clients connect to `/ws?z=1` and receive each snapshot as a raw-DEFLATE binary frame instead, about 6x smaller (target ~24 KB/s per player, ~1.5 Mbit/s per full room; was 141 KB/s and 9.3 Mbit/s live). Live latency from the developer's machine to the Oregon instance was ~107 ms median. Render's free instance has a fraction of a CPU, so this is an estimate, not a guarantee; it has not been measured on Render itself.

## Local production-shaped check

After installing dependencies, run `npm run build` and then `npm start` from the repository root. The server serves the Vite output from `dist/` and exposes `/health` and `/ws` on the same listener. Locally, `npm run build` + `npm start` was verified to serve the client, `/health`, deep links and `/ws` from one port with up to 24 scripted clients. No Render deployment has been created yet.