/** Walking times on each map with the server's speeds and collisions, at the old (1.0) and live (1.6) spread.
 *  npx tsx tools/balance/hunt-travel.ts */
import { loadGame } from './hunt-load.js';
import { Nav } from './hunt-nav.js';

const live = await loadGame();
const authored = await loadGame({}, 1);
const speed = (role: 'human' | 'entity', sprint: boolean) => {
  const d = live.gameRules.calculateMovementDelta({ forward: 1, strafe: 0, sprint, crouch: false, jump: false, yaw: 0 }, role, 1000, 1100);
  return Math.hypot(d.dx, d.dz) / d.dtSeconds;
};
const walk = speed('human', false), run = speed('human', true), unseen = speed('entity', true), carry = walk * live.features.LANTERN_SPEED;
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const f1 = (n: number) => n.toFixed(1);
console.log(`speeds m/s: human walk ${f1(walk)}, sprint ${f1(run)}, lantern ${carry.toFixed(2)}, Unseen ${f1(speed('entity', false))}/${f1(unseen)}`);
console.log('map | spread | ward-ward m mean (min-max) | carry s mean | nearest-ward carry s | Unseen sprint s | human spawn->nearest start-lit ward: m, sprint s | first kindle s');
for (const id of live.registry.MAP_IDS) for (const [name, game] of [['1.0', authored], ['1.6', live]] as const) {
  const map = game.registry.getMap(id);
  const nav = new Nav(game, map, 0.4);
  const pairs: number[] = [], nearest: number[] = [], spawns: number[] = [], first: number[] = [];
  for (const a of map.wards) {
    const others = map.wards.filter(b => b !== a).map(b => nav.smoothed(a.position, b.position));
    pairs.push(...others); nearest.push(Math.min(...others));
  }
  const entity = map.spawns.find(s => s.team === 'entity')!;
  const lit = new Set(game.features.initialLitWardIds(map.wards, entity.position));
  for (const s of map.spawns.filter(s => s.team === 'human')) {
    const toLit = map.wards.filter(w => lit.has(w.id)).map(w => ({ w, d: nav.smoothed(s.position, w.position) })).sort((a, b) => a.d - b.d)[0];
    const onward = Math.min(...map.wards.filter(w => !lit.has(w.id)).map(w => nav.smoothed(toLit.w.position, w.position)));
    spawns.push(toLit.d); first.push(toLit.d / run + onward / carry + 1);
  }
  console.log(`${id} | ${name} | ${f1(mean(pairs))} (${f1(Math.min(...pairs))}-${f1(Math.max(...pairs))}) | ${f1(mean(pairs) / carry)} | ${f1(mean(nearest) / carry)} | ${f1(mean(pairs) / unseen)} | ${f1(mean(spawns))}, ${f1(mean(spawns) / run)} | ${f1(mean(first))}`);
}
