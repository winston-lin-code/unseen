# Procedural Hunt Grayboxes

These map definitions are procedural grayboxes integrated into The Unseen. All fit the 60 × 44 room-unit envelope and use original box geometry, flat floor regions, in-world signs, set dressing, and atmosphere metadata. The layouts are original designs for asymmetric hide-and-hunt play. Where an entry below says so, the floor flow follows a well-known game map; everything else in it is ours. They contain no downloaded or licensed assets.

## Maps

- `starfall-galleria.ts` — a dead mall, Christmas Eve 1986 (default map). Shops, a cinema, bowling lanes and a food court around a concourse, with a service corridor behind the north shops.
- `grand-aspen.ts` — a snowbound hotel: guest corridors, lobby, kitchen, ballroom, and a hedge maze under open sky.
- `merriweather-pier.ts` — a fairground over the sea: mirror maze, midway stalls, big wheel, carousel, ghost train, big top, dodgems.
- `sterling-house.ts` — a snowed-in insurance office after its Christmas party. The floor flow (yard, garage and front way in, two parallel halls, open office, projector room, offices at the far end) is modelled on Counter-Strike's Office; everything else is original. The rear wing stands 0.8 m up.
- `halcyon-ferry.ts` — an overnight ferry adrift at night. The arrangement of rooms, loops and dead ends is modelled on The Skeld from Among Us; the ship, art, props and wording are original. Mess, lookout, open deck with the searchlight, bridge, winch room, radio room, hold, office, switch room, two engine rooms, boiler room, cameras and sick bay. Its set dressing is in `src/visual/shipDressing.ts`.
- `kit.ts` — helpers for walls with doors, seeded mazes, signs and decor. `npx tsx tools/map-plan.ts <mapId>` prints a floor plan.
- `hollow-lane.ts` — a dead-end cul-de-sac at night. A closed lane (ROAD CLOSED barricade, stalled sedan, parked pickup, fallen tree, roadwork barricade) runs east into a turnaround with the single working STREETLIGHT on its island. North of the lane sit three dissimilar lots: NO. 7 (three doors, kitchen partition), THE FRAME (a half-built house: low sill footprints with see-through studs and trusses), and NO. 9 (front, back and side doors), all backing onto a fenced BACKYARDS band whose fences have broken gates. A TOOL SHED with two openings hides in the north-east woods. South of the lane: the PLAYGROUND (swings, slide, merry-go-round, open west verge, two fence gaps), NO. 4 (front, back and west doors), and an earth berm pierced by the CULVERT that leads down to the drainage channel and RAVINE edge. Main loops: lane ↔ side lanes ↔ backyards ↔ house back doors; lane ↔ playground ↔ back gardens ↔ channel ↔ culvert ↔ turnaround.
- `ashgrove-manor.ts` — a sealed, decaying ground floor. The SERVANTS' PASSAGE wraps the north and west sides, the LONG GALLERY runs along the south, and the glass CONSERVATORY (planters, ferns, dry fountain, potting wall) closes the east side, so the whole house is one outer loop. Inside: the CHAPEL (pews either side of an aisle, altar), MUSIC ROOM (piano, folding screen), NURSERY, a CELLAR STAIR hall (balustraded stairwell, visual only — no descent), STUDY, the central collapsed BALLROOM (rubble, fallen chandelier, broken beam, dais), BILLIARD ROOM, ENTRANCE HALL (barred front door) and KITCHEN. Every room has at least two doors, giving the entity flanking options through the service passage.
- `orpheum-theatre.ts` — a shut picture palace. The floor flow is modelled on Kino der Toten (Call of Duty Zombies); the measurements, rooms, art, props and names are our own. A two-level lobby at the west end, a stage at the east end, a way round on each side (upper hall, lounge, dressing room, scene dock; tea room, yard, lane, workshop, vestibule) and a curtained aisle door through the middle. The projection booth and the lounge's box let you drop into the stalls but not climb back.
- `types.ts` — shared data contract. Geometry boxes use center position plus full dimensions. Collision footprints are horizontal axis-aligned rectangles, independent of rendering. `collisionId` is omitted on visual-only pieces. Spawn yaw is in radians; atmosphere cues are descriptive inputs, not runtime behavior. Label `facing` names the side readers stand on (north = +z, south = −z, east = +x, west = −x).

Both layouts distribute 8+ human-capable spawn points plus dedicated entity spawns on one ground plane. The entity's first-choice start is the cul-de-sac woods edge (Hollow Lane) and the conservatory's north end (Ashgrove Manor).

## Integration status

1. Rooms default to `DEFAULT_MAP_ID` (Starfall Galleria) and snapshot the authoritative `mapId`.
2. Hosts can select any of `MAP_IDS` in the lobby. The research facility is kept as a test range only.
3. The server resolves the selected shared map, validates role-aware spawns, applies shared bounds/collision footprints to player movement and props, and resets room state using the selected map.
4. The client switches to matching procedural floors, boxes, signs, set dressing, fog, and atmosphere lights; no external assets are loaded.

## Design and manual test notes

For each selected map, test with 3, 4, and 8 players in first person, with both teams starting from every intended spawn group:

- Traverse every labeled space and both primary loops without jumping, clipping, or being trapped. Verify doors, house entries, flank paths, and the mansion cross-gallery remain open after collision integration.
- Check every spawn is inside bounds, outside solid collision, separated from other simultaneous spawns, and not immediately exposed to an unavoidable long-range attack.
- On Hollow Lane, walk every house door, every backyard fence gate, the playground gaps, the side path beside No. 4 and the culvert. Confirm the lane has useful cover and is not a single dominant sightline, and that the half-built frame reads as see-through but solid at its sills.
- In the manor, run the outer servants' passage → long gallery → conservatory loop in both directions, and every inner door. Confirm the cellar stairwell reads as a railed hole (not an invisible wall) and does not promise a working cellar.
- Play short human/entity hunts with sprint, crouch, jump, flashlight, motion detector, flare, and object interactions. Check that hiding spots offer concealment without creating unreachable safe pockets and that the entity has viable alternate routes.
- Area labels are data for tests and are never drawn: no sign may simply name the room it is in. Keep key controls and objectives in the HUD rather than relying on map signage.
- Audit data before runtime: IDs are unique per map; each `collisionId` resolves; each footprint is within map bounds; door openings and intended routes are not covered by footprints; all spawn positions are clear.

`tests/maps.test.ts` automates the data audit: unique IDs, resolved `collisionId`s with no invisible footprints, clear in-bounds spawns, the 14 server prop placements clear of footprints, a 0.25-unit grid flood fill at a 0.8-unit player radius proving every spawn and every label's reading position is mutually reachable, and a second-route check that seals a 3-unit band along the shortest path between key area pairs and requires another route to remain. Browser traversal and 3/4/8-player smoke testing remain pending.

Known limitation: `src/world.ts` still adds a few hard-coded per-map decorations (straight road dashes along z = 0 and lamp heads at x = ±19 on Hollow Lane; a chandelier at the origin, a rug decal at z ≈ 5 and four portraits on the manor). The new layouts were placed so these land on the lane/turnaround, over the ballroom and its south doorway, and on existing walls, but they should eventually be driven by map data.
