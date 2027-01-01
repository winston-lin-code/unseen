import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { getMap } from '../shared/maps/registry';
import { restingMotion } from '../shared/unseenMove';
import { CameraFeel } from '../src/feel/camera';
import { UnseenPredictor } from '../src/feel/unseenPredictor';
import { clawMesh, ClawHands, clawWeights, STAB_AT, type CreatureMotion } from '../src/visual/clawHands';

const still = (over: Partial<CreatureMotion> = {}): CreatureMotion => ({ velocity: { x: 0, y: 0, z: 0 }, air: false, leaping: false, crouch: false, stamina: 1, reaches: 0, ...over });
let geometry: THREE.BufferGeometry;
beforeAll(() => { const job = clawMesh(); let step = job.next(); while (!step.done) step = job.next(); geometry = step.value; });

/** Runs the hands at 60 Hz. Returns where they are (view space: right, left). */
function rig() {
  const hands = new ClawHands(geometry, new THREE.MeshMatcapMaterial()), eye = new THREE.Vector3(0, 1, 0), view = new THREE.Quaternion();
  let time = 0;
  const groups = () => [hands.root.children[0], hands.root.children[2]].map((g) => g.position.clone());
  return {
    hands, eye, view, groups,
    world: () => groups().map((p) => p.applyQuaternion(view).add(eye)),
    run(seconds: number, body: CreatureMotion | ((t: number) => CreatureMotion)) {
      for (let t = 0; t < seconds; t += 1 / 60) { time += 1 / 60; hands.update(1 / 60, time, eye, view, typeof body === 'function' ? body(t) : body, 0, 1); }
      return groups();
    },
  };
}
/** A wall straight ahead, 0.38 m from the eye. */
const wall = { point: { x: 0, y: 1, z: -0.38 }, normal: { x: 0, y: 0, z: 1 } };

describe('claw skinning', () => {
  it('shares out every point among at most four bones, adding to one', () => {
    const w = geometry.getAttribute('skinWeight'), p = geometry.getAttribute('position');
    expect(p.count).toBeLessThan(40_000);
    for (let i = 0; i < p.count; i += 37) expect(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)).toBeCloseTo(1, 4);
  });
  it('leaves the palm to the palm, the claw to the last joint and the arm to the forearm', () => {
    expect(clawWeights(0, 0, 0.03)[0]).toEqual([0, 1]);
    expect(clawWeights(0.03, -0.03, 0.18)[0]).toEqual([1, 1]);
    // Point of the first claw: last joint of the first finger.
    expect(clawWeights(-0.078, -0.06, -0.19)[0]).toEqual([5, 1]);
  });
});

describe('claw hands', () => {
  it('never holds a strike back: the hand is up on the first frame', () => {
    const r = rig(), rest = r.run(1, still());
    r.hands.play('slash');
    const first = r.run(1 / 120, still()), side = r.hands.cutting > 0 ? 0 : 1;
    expect(first[side].y - rest[side].y).toBeGreaterThan(0.2);
  });
  it('alternates hands, and lets one recover while the other cuts', () => {
    const r = rig();
    r.hands.play('slash'); const a = r.hands.cutting; r.run(0.3, still());
    r.hands.play('slash'); expect(r.hands.cutting).toBe(-a);
    const both = r.run(1 / 120, still()), rest = rig().run(1, still());
    expect(both[a > 0 ? 0 : 1].distanceTo(rest[a > 0 ? 0 : 1])).toBeGreaterThan(0.1);
  });
  it('stops in the flesh when a hit lands', () => {
    const clean = rig(), caught = rig();
    for (const r of [clean, caught]) { r.hands.play('slash'); r.run(0.1, still()); }
    caught.hands.moment('catch');
    const side = clean.hands.cutting > 0 ? 0 : 1, free = clean.run(0.08, still())[side], held = caught.run(0.08, still())[side];
    expect(held.y).toBeGreaterThan(free.y + 0.05);
  });
  it('drives the stab in when the server lands it, not before', () => {
    const r = rig();
    r.hands.play('windup');
    const before = r.run(STAB_AT - 0.08, still())[0].z, after = r.run(0.16, still())[0].z;
    expect(after).toBeLessThan(before - 0.2);
  });
  it('plants both hands on the wall, and they stay put as the view turns a little', () => {
    const r = rig();
    r.hands.moment('grip', 1);
    r.run(0.8, still({ grip: wall }));
    const held = r.world();
    for (const p of held) expect(p.z + 0.38).toBeGreaterThan(0.02), expect(p.z + 0.38).toBeLessThan(0.09);
    r.view.setFromEuler(new THREE.Euler(0, 0.12, 0));
    r.run(0.1, still({ grip: wall }));
    r.world().forEach((p, i) => expect(p.distanceTo(held[i])).toBeLessThan(0.02));
  });
  it('goes hand over hand with the distance crawled: one planted hand never slides', () => {
    const r = rig();
    r.hands.moment('grip', 0);
    r.run(0.6, still({ grip: wall }));
    const speed = 3.8, stride = 0.95;
    let y = 1, planted = 0, frames = 0, last = r.world();
    r.run(1.5, () => {
      const now = r.world();
      if (frames > 20 && now.some((p, i) => p.distanceTo(last[i]) < 0.012)) planted++;
      last = now; frames++;
      y += speed / 60; r.eye.y = y;
      return still({ velocity: { x: 0, y: speed, z: 0 }, reaches: (y - 1) / stride, grip: { ...wall, point: { x: 0, y, z: -0.38 } } });
    });
    expect(planted / (frames - 20)).toBeGreaterThan(0.45);
    // Stops: both are down again at once, on the wall.
    r.run(0.5, still({ reaches: (y - 1) / stride, grip: { ...wall, point: { x: 0, y, z: -0.38 } } }));
    for (const p of r.groups()) expect(Math.abs(p.y)).toBeLessThan(0.3);
  });
  it('throws both arms ahead after a leap, and pushes down on landing', () => {
    const r = rig(), rest = r.run(1, still());
    r.hands.moment('leap');
    const flight = r.run(0.28, still({ air: true, leaping: true, velocity: { x: 0, y: 3, z: -12 } }));
    flight.forEach((p, i) => expect(p.z).toBeLessThan(rest[i].z - 0.06));
    r.run(0.6, still());
    const settled = r.run(0.6, still());
    r.hands.moment('land', 1);
    r.run(0.07, still()).forEach((p, i) => expect(p.y).toBeLessThan(settled[i].y - 0.04));
  });
});

describe('the leap seen ahead', () => {
  it('names the surface and the moment before the body gets there, without touching the real flight', () => {
    const predictor = new UnseenPredictor({ seq: 0 });
    predictor.setMap(getMap('research-facility'));
    const intent = { forward: 0, strafe: 0, sprint: false, crouch: false, jump: true, yaw: 0, pitch: 1.4 };
    predictor.reconcile({ x: 16, y: 0, z: 14.6 }, restingMotion(), 0, true);
    let now = 0, seen: ReturnType<UnseenPredictor['foresee']>, when = 0, caught = -1;
    predictor.onMoment = (m) => { if (m === 'grip') caught = now; };
    for (; now < 2000 && caught < 0; now += 1000 / 60) {
      predictor.step(now, 1 / 60, intent);
      if (!seen && (seen = predictor.foresee(intent))) when = now + seen.seconds * 1000;
    }
    expect(caught).toBeGreaterThan(0);
    expect(seen!.normal).toEqual(predictor.motion.grip);
    expect(Math.abs(when - caught)).toBeLessThan(90);
    // None of the flight's speed is left over to be taken for crawling.
    expect(Math.hypot(...Object.values(predictor.velocity))).toBeLessThan(0.2);
    expect(predictor.impact).toBeGreaterThan(4);
  });
});

describe('reduced camera motion', () => {
  it('leaves the eye level through running and a hard landing', () => {
    const camera = new CameraFeel(), base = { dt: 1 / 60, role: 'entity' as const, sprint: true, crouch: false, alive: true, health: 100, maxHealth: 100, marked: false, threat: 0, reducedMotion: true };
    for (let i = 0; i < 120; i++) {
      const o = camera.update({ ...base, time: i / 60, speed: 6, height: Math.max(0, 5 - i * 0.15) });
      expect([o.bobY, o.swayX, o.roll, o.pitchOffset].every((v) => Math.abs(v) < 1e-9)).toBe(true);
    }
  });
});
