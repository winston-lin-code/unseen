# Implementation Plan

## Phase 1 — Gameplay Prototype

### 1. Foundation
- [ ] Vite Three.js client and TypeScript WebSocket server.
- [ ] Private room codes, lobby, names, role assignment.
- [ ] Shared protocol and server-authoritative state model.
- [ ] Windows scripts and startup documentation.

### 2. Movement and Rendering
- [ ] Pointer-lock first-person camera.
- [ ] Human sprint, jump, and crouch.
- [ ] Entity speed jump and reveal/stealth behavior.
- [ ] Compact stylized facility map with recognizable zones.
- [ ] Procedural materials, fog, flickering lights, and courtyard.

### 3. Multiplayer and Physics
- [ ] 20 Hz world snapshots.
- [ ] Client input prediction is deliberately omitted for prototype; server movement remains responsive.
- [ ] Server physics stepping for props and collision bounds.
- [ ] Grab, carry, drop, throw validation; disconnect cleanup.
- [ ] Host role switching and round restart.

### 4. Combat and Gadgets
- [ ] Human health/incapacitation and configurable respawn.
- [ ] Entity short-range attack.
- [ ] Flashlight and motion detector.
- [ ] Stun flare marks and damages entity.
- [ ] Entity whisper, disturb, and reveal abilities.

### 5. Presentation and Validation
- [ ] Atmospheric UI, lobby, HUD, role prompts, and audio controls.
- [ ] Spatialized procedural footsteps, impacts, doors, ambience, and audio cues.
- [ ] Automated server protocol/unit smoke tests.
- [ ] Multi-client browser validation in 3–8 tabs/devices.
- [ ] Final crash and synchronization review.

## Acceptance Criteria
- 3–8 clients join one code-based room.
- Human/entity movement is visibly distinct.
- Entity remains subtly visible and can stalk.
- Physics props synchronize and are throwable.
- Human gadget and entity abilities interact correctly.
- Role switch and restart work without server restart.
- Windows instructions reproduce startup.
- No known critical crashes or authoritative-state exploits.

## Remaining Scope by Milestone
- Phase 2: richer map and equipment, complete modes, lobby polish.
- Phase 3: animation, particles, stronger art/audio and optimization.
- Phase 4: randomized events, roleplay tools, additional equipment.
- Phase 5: profiles and unlocks only after playtest approval.
