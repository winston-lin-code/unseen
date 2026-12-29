# Repository Conventions

- Preserve the 30-second-onboarding goal: every control and objective must be readable in the HUD.
- The server is authoritative for position, health, inventory, roles, round state, and physics.
- Clients only send intent and validated interactions (input, grab, drop, throw, ability requests).
- Keep the Phase 1 vertical slice simple. Do not add progression, accounts, matchmaking, or paid services.
- Use TypeScript for server and client. Avoid adding dependencies unless they reduce a clear gameplay or networking problem.
- Use procedural Three.js geometry/materials for prototype visuals. Add licensed assets only with attribution.
- Update `PROGRESS.md` after implementation milestones and record known limitations honestly.
- Keep one shared protocol module in `shared/protocol.ts`.
- Never trust client health, position, inventory, cooldown, role, or reward fields.
- Keep room codes short and human-readable. Room state should be sandbox or hunt, restartable in place.
- Before changing an interface, update the protocol and both server/client consumers.
- Validation: unit tests for server rules, local multi-tab/WebSocket smoke testing, and browser visual inspection.
