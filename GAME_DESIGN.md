# The Unseen — Gameplay Specification

## Core Loop: a tug-of-war over light
One or more friends join a private room. The host selects Hunt or Sandbox. Each map has wards: 5 in Research Facility, 6 in Hollow Lane, 4 in Ashgrove Manor. Two start lit, the two farthest from the Unseen's spawn. Humans carry flames from lit wards to unlit ones. The Unseen snuffs them. Light is the humans' only weapon: there are no guns.

## Win States (Hunt)
- **Binding Hour.** It begins when every ward is lit at once. The Unseen's veil is capped at 0.5 and it stays exposed. One bind wins the round for the humans. It ends if any ward is snuffed.
- **The Long Dark.** It starts when every ward is dark and no lantern is carried or lying on the floor. It cannot start in the first 60 s of a round. Humans then have 45 s to relight a ward, by kindling one or by picking a lantern back up. Otherwise the Unseen wins.
- **Dawn (timer).** When the round ends, humans win if 3 or more wards are lit. Otherwise the Unseen wins.
- **Caught.** With respawn off, the Unseen wins once every human is down at the same time (all are Echoes).
- Sandbox never ends. Wards, lanterns, binds and the Binding Hour all work there, but there is no Long Dark and no win.

## Humans
- Movement: sprint, crouch, jump. Configurable HP (default 100).
- **Use (E)**, in priority order: bind the unveiled Unseen > revive an Echo > place a lantern > take a flame > pick up a dropped lantern > grab a prop. Pressing E while holding a prop drops it.
- **Carry the flame.**
  - Taking a flame: E within 2.2 m of a lit ward gives you a lantern. The ward stays lit. Each ward hands out one flame per 8 s.
  - Placing a flame: E within 2.2 m of an unlit ward starts a 1 s kindle. It cancels if you are hit or move more than 1.2 m. On success the ward lights, every human gets +1 flare (max 3), and one ward noise sounds.
  - Carrying a lantern: you cannot sprint, you move at 90% speed, you have no focus beam, and you cannot hold props. The Unseen takes 0.10 veil/s for each lantern carrier within 5 m, unless that carrier is inside a blackout.
  - Dropping a lantern: you drop it if you are struck or downed, if a blackout lands on you, or if you press drop with no prop in hand. A dropped lantern gutters out after 10 s. Any living human can pick it up with E within 2 m.
- **Flashlight (F).**
  - The server owns its state, and it starts on. The battery drains fully in 90 s and recharges fully in 45 s while off.
  - At 0 the light goes out, and it cannot turn back on until the battery is above 15%.
  - Inside a lit ward's region (14 m), a lit flashlight slowly recharges (+0.004/s). In the dark, it drains 1.5x faster.
  - Blackouts force the light off without draining it.
- **Focus beam (hold right mouse).** Narrows the beam to a 10° half-angle and 14 m range, and drains the battery 4x. Each focused beam on the Unseen with clear line of sight burns 0.22 veil/s, and beams stack (3 beams take about 1.5 s). The normal beam (22°, 9 m) only exposes the Unseen: it is slowed to 80% and its hunger drains.
- **Stun flare (R).** 3 charges (unlimited in Sandbox), 8 s cooldown, 6 m range. A hit marks the Unseen for 5 s and burns 0.45 veil.
- **Motion detector (Q).** 2.5 s cooldown. Only you get the result: the nearest moving Unseen or decoy within 12 m, reported as "ahead/left/right/behind" relative to where you face, or "No motion". It never gives a position.
- **Bind.** When the Unseen is unveiled, E within 3 m starts a 2 s bind. It cancels beyond 3.5 m or when the unveil ends. In the Binding Hour a bind wins. Otherwise the Unseen staggers for 3 s (no movement or abilities), is pushed back 3 m, gets its veil reset to 1 with 3 s of burn immunity, and every human gets +1 flare.
- **Echoes and revive.** In Hunt with respawn off, a downed human becomes an Echo:
  - Echoes move at 1.2x and are bounded by walls. They cannot interact, use equipment or be attacked.
  - **Ping** (20 s cooldown): if the Unseen is within 18 m, every human receives its position rounded to 1 m. This is the only exact-position tool, and it has to be earned.
  - A living human revives an Echo with E within 2 m. This is a 3 s channel that cancels if the reviver moves more than 1.2 m, is hit, or picks up a prop. The Echo returns where it stands, at 40% of configured health.
- With respawn on, downed humans return at the next safe start. In Sandbox they recover after 1.5 s.

## The Unseen
- Fast movement and a jump boost. It is near-invisible, never fully invisible.
- **Veil (0..1).**
  - Burn sources: focused beams, flares, lantern carriers, and lit-ward light within 6 m (0.12/s, unless that ward is inside an active blackout).
  - Regen starts 3 s after the last burn at +0.08/s. It is +0.15/s inside a blackout, halved inside lit regions, and +50% in the dark.
  - At 0 the Unseen is **unveiled** for 8 s: fully visible, 60% speed, and unable to attack, blackout, decoy or snuff. If no bind happens, the veil returns at 0.3.
- **Attack (1).** 1.2 s cooldown, 2.6 m range, 35 damage. A hit makes the target drop their lantern and cancels any channel.
- **Hunger (0..1).** Rises 0.06/s within 12 m of a living human while not exposed, burned, marked or revealed. It drains while exposed or burned. When full, the next hit deals double damage, consumes the hunger, and gives a 1.5 s burst at 125% speed.
- **Ambush.** After crouching still for 2 s or more, the next attack within 1 s of rising (or while still crouched) deals +50% damage. This stacks with hunger.
- **Snuff (E).** E within 2 m of a dropped lantern snuffs it instantly. E within 2.2 m of a lit ward starts a 4 s snuff: the ward's progress drains from 1 to 0, and the ward ends unlit. The snuff cancels if a human beam or flare burns the Unseen, if it is unveiled or staggered, or if it moves more than 1.2 m. Ward light still burns it while it snuffs, so it must black out first or bait the humans away.
- **Blackout (F).** 20 s cooldown. Creates an 8 s, 10 m dark zone at the Unseen: flashlights inside go off, lantern carriers inside drop their lanterns, and lit wards inside stop burning.
- **Decoy (Q).** 15 s cooldown. Fake footsteps up to 10 m ahead on walkable floor, lasting 6 s. Motion detectors register them as movement.
- **Whisper (2)**, **Disturb (3)** and **Reveal (R)** are unchanged: a directional sound, a thrown prop, and a 2 s visible surge.

## Map
Three procedural maps share a 60 × 44 room envelope. Each has labeled areas, multiple routes, 14 interactive props, and wards spread across its regions. Every ward is reachable and clear of collision.

## Low-Stress Rules
- 10–20 minute Hunt rounds. Configurable respawn, health and friendly fire.
- Sandbox has no timer or elimination. Joining, leaving and role switching never need a server restart.

## Emergent Interactions
Players can grab, drop and throw props, and the Unseen can disturb unheld props. Thrown and disturbed props follow gravity and come to rest on the floor. Physical barricades and prop–player impacts are not simulated.

## Acceptance Guardrails
- The Unseen is never fully invisible or immune to detection.
- Equipment reveals behavior, not exact position. The Echo ping is the only exception, and it is earned and rounded.
- The server is authoritative for every rule above. Clients send only intent: input (including focus), interact (grab/drop/throw/use) and ability names.
