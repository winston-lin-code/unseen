import { describe, expect, it, vi } from 'vitest';
import type { PlayerState, RoomSnapshot } from '../shared/protocol';
import { type PhotoEvent } from '../shared/wave3';
import { createFeelController, type FeelAudio, type FeelWorld } from '../src/feel/integration';

function player(id: string, extra: Partial<PlayerState> = {}): PlayerState {
  return { id, name: id, role: 'human', position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra };
}
function snapshot(serverTime: number, players: PlayerState[], extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return { roomCode: 'ROOM01', mode: 'purge', phase: 'playing', hostId: 'me', roundEndsAt: 0, serverTime, players, props: [], noises: [], settings: { roundLength: 900000, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'research-facility', ...extra };
}
function fakes() {
  const world = {
    updatePlayers: vi.fn(), updateProps: vi.fn(), setCameraPosition: vi.fn(), setCameraPose: vi.fn(), playEffect: vi.fn(),
    shatter: vi.fn(), wound: vi.fn(), onShot: vi.fn(), onPhoto: vi.fn(), fireLocal: vi.fn(), playWave3Effect: vi.fn(), resetWave3: vi.fn(),
  } satisfies FeelWorld;
  const audio = {
    footstep: vi.fn(), setListener: vi.fn(), setHeartbeat: vi.fn(), setTension: vi.fn(), setAmbienceMap: vi.fn(), update: vi.fn(),
    playCue: vi.fn(), impact: vi.fn(), noise: vi.fn(), roundTransition: vi.fn(), pickup: vi.fn(), ui: vi.fn(),
    footstepTrail: vi.fn(), wardPulse: vi.fn(), motionPing: vi.fn(), containment: vi.fn(), reviveRelief: vi.fn(), roundEnd: vi.fn(),
    setChannel: vi.fn(), setHunger: vi.fn(), setExposed: vi.fn(), setMuffle: vi.fn(), setFocus: vi.fn(), setPain: vi.fn(),
    setLightBalance: vi.fn(), setBindingHour: vi.fn(), setLongDark: vi.fn(), setEcho: vi.fn(), setPresence: vi.fn(), pingBell: vi.fn(), snuffed: vi.fn(), setFlicker: vi.fn(), setFireSources: vi.fn(),
    hurt: vi.fn(), moan: vi.fn(), landed: vi.fn(), shatter: vi.fn(),
    shot: vi.fn(), dryFire: vi.fn(), reload: vi.fn(), weaponSwap: vi.fn(), pounce: vi.fn(), pounceLand: vi.fn(), clingScrape: vi.fn(),
    cameraFlash: vi.fn(), scanner: vi.fn(), medkit: vi.fn(), batterySwap: vi.fn(), feed: vi.fn(), deathWail: vi.fn(), bell: vi.fn(), omen: vi.fn(), setOmen: vi.fn(),
  } satisfies FeelAudio;
  return { world, audio };
}
const idle = { forward: 0, strafe: 0, sprint: false, crouch: false, yaw: 0, pitch: 0 };
const soldier = (extra: Partial<PlayerState> = {}) => player('me', { weapon: { primary: 'rifle', equipped: 'rifle', ammo: { rifle: { mag: 30, reserve: 90 }, pistol: { mag: 12, reserve: Infinity } } }, ...extra });

describe('FeelController wave 3', () => {
  it('lets a solo Sandbox host preview both powers immediately with normal motion preferences', () => {
    const {world,audio} = fakes();
    const showHaunt = vi.fn(), phantom = vi.fn();
    const feel = createFeelController({...world,showHaunt},{...audio,phantom});
    const me = player('me',{role:'entity',position:{x:16,y:0,z:16}});
    feel.onSnapshot(snapshot(1000,[me],{mode:'sandbox'}),'me',0);
    feel.previewHaunt('apparition', Math.PI/2, 100);
    feel.previewHaunt('jumpscare', Math.PI/2, 200);
    expect(showHaunt.mock.calls.map(c=>c[0])).toEqual(['apparition','jumpscare']);
    expect(showHaunt.mock.calls[0][1].x).toBeLessThan(me.position.x);
    expect(phantom.mock.calls.map(c=>c[0])).toEqual(['apparition','jumpscare']);
    feel.setReducedMotion(true);
    expect(feel.previewHaunt('jumpscare', Math.PI/2, 300)).toContain('Camera motion');
    expect(showHaunt).toHaveBeenLastCalledWith('apparition',expect.anything(),300);
    expect(phantom).toHaveBeenLastCalledWith('apparition',expect.anything());
    // Receiving a remote phantom as the Unseen is still disallowed.
    feel.onPhantom({kind:'jumpscare',position:me.position},400);
    expect(showHaunt).toHaveBeenCalledTimes(3);
  });

  it('disables local previews as soon as a friend joins and outside an active solo Sandbox', () => {
    const {world,audio} = fakes();
    const showHaunt = vi.fn(), phantom = vi.fn();
    const feel = createFeelController({...world,showHaunt},{...audio,phantom});
    const me = player('me',{role:'entity'});
    feel.onSnapshot(snapshot(1000,[me],{mode:'sandbox'}),'me',0);
    feel.previewHaunt('jumpscare',0,10);
    for (const room of [
      snapshot(1100,[me,player('guest')],{mode:'sandbox'}),
      snapshot(1200,[me],{mode:'sandbox',phase:'lobby'}),
      snapshot(1300,[{...me,alive:false}],{mode:'sandbox'}),
      snapshot(1400,[me],{mode:'hunt'}), snapshot(1500,[me],{mode:'purge'}),
    ]) {
      feel.onSnapshot(room,'me',room.serverTime-1000);
      feel.previewHaunt('jumpscare',0);
    }
    expect(showHaunt).toHaveBeenCalledTimes(1);
    expect(phantom).toHaveBeenCalledTimes(1);
  });

  it('reacts to a private scare, recovers over eight seconds, and keeps sustained fear audible', () => {
    const {world,audio} = fakes();
    const feel = createFeelController(world,audio);
    const pulse = (t:number) => {
      feel.frame(t,idle);
      return audio.setHeartbeat.mock.calls.at(-1)![0];
    };
    feel.onSnapshot(snapshot(1000,[soldier()]),'me',0);
    expect(pulse(10)).toBe(0);
    feel.setFear(0.6,[]);
    expect(pulse(20)).toBeCloseTo(0.5);
    feel.onPhantom({kind:'jumpscare',position:{x:0,y:0,z:0}},100);
    expect(pulse(110)).toBe(1);
    expect(pulse(4100)).toBeGreaterThan(0.5);
    expect(pulse(8110)).toBeCloseTo(0.5);
    feel.setFear(0.1,[]);
    expect(pulse(8200)).toBe(0);
  });

  it('lets the solo Unseen hear the scare and clears it immediately when a friend joins', () => {
    const {world,audio} = fakes();
    const feel = createFeelController(world,audio);
    const me = player('me',{role:'entity'});
    feel.onSnapshot(snapshot(1000,[me],{mode:'sandbox'}),'me',0);
    feel.previewHaunt('jumpscare',0,20);
    feel.frame(30,idle);
    expect(audio.setHeartbeat).toHaveBeenLastCalledWith(1);
    feel.onSnapshot(snapshot(1050,[me,player('guest')],{mode:'sandbox'}),'me',50);
    feel.frame(60,idle);
    expect(audio.setHeartbeat).toHaveBeenLastCalledWith(0);
    feel.onSnapshot(snapshot(1100,[me],{mode:'sandbox'}),'me',100);
    feel.frame(110,idle);
    expect(audio.setHeartbeat).toHaveBeenLastCalledWith(0);
  });

  it('substitutes the quieter apparition in reduced motion and drops late scares after death', () => {
    const {world,audio} = fakes();
    const showHaunt = vi.fn(), phantom = vi.fn();
    const feel = createFeelController({...world,showHaunt},{...audio,phantom},{reducedMotion:true});
    const event = {kind:'jumpscare',position:{x:2,y:0,z:-4}} as const;
    feel.onSnapshot(snapshot(1000,[soldier()]),'me',0);
    feel.onPhantom(event,100);
    expect(showHaunt).toHaveBeenCalledWith('apparition',event.position,100);
    expect(phantom).toHaveBeenCalledWith('apparition',event.position);
    feel.onSnapshot(snapshot(1200,[soldier({alive:false})]),'me',200);
    feel.onPhantom(event,220);
    expect(showHaunt).toHaveBeenCalledTimes(1);
    expect(phantom).toHaveBeenCalledTimes(1);
  });

  it('leaps at once, grips with the claws, and looks out from the ceiling without footsteps', () => {
    const { world, audio } = fakes();
    const sent: number[] = [];
    const feel = createFeelController(world, audio, { worldHandlesCrouch: true, onCommand: (c) => sent.push(c.seq) });
    const me = player('me', { role: 'entity', position: { x: 16, y: 0, z: 13 }, motion: { velocity: { x: 0, y: 0, z: 0 }, air: false, leaping: false, held: false, stamina: 1 } });
    feel.onSnapshot(snapshot(1000, [me]), 'me', 0);
    let pose, fov = 0;
    for (let t = 16; t < 420; t += 16) { pose = feel.frame(t, { ...idle, pitch: 1.4, jump: t < 40 }); fov = Math.max(fov, pose!.fovOffset); }
    expect(audio.pounce).toHaveBeenCalledTimes(1);
    expect(audio.clingScrape).toHaveBeenCalledTimes(1);
    expect(fov).toBeGreaterThan(2);
    expect(pose!.position.y).toBeGreaterThan(1.5);
    expect(audio.footstep).not.toHaveBeenCalled();
    expect(sent.length).toBeGreaterThan(3);
    // The server telling us about our own leap does not play it again.
    feel.onEvent({ type: 'event', kind: 'pounce', text: '', playerId: 'me', position: me.position }, 430);
    expect(audio.pounce).toHaveBeenCalledTimes(1);
  });

  it('drops and tilts the camera while a human is knocked down, then recovers', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me', { knockedUntil: 2400 })]), 'me', 0);
    let pose;
    for (let t = 16; t < 700; t += 16) pose = feel.frame(t, { ...idle, forward: 1 });
    expect(pose!.bobY).toBeLessThan(-0.8);
    expect(pose!.roll).toBeGreaterThan(0.2);
    expect(Math.abs(pose!.position.z)).toBeLessThan(0.05);
    expect(world.playWave3Effect).toHaveBeenCalledWith('knockdown', expect.anything());
    feel.onSnapshot(snapshot(3000, [player('me')]), 'me', 2000);
    for (let t = 2000; t < 4000; t += 16) pose = feel.frame(t, idle);
    expect(pose!.bobY).toBeGreaterThan(-0.05);
  });

  it('keeps knockdowns and pounces level with reduced motion, but still lowers the eye', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.setReducedMotion(true);
    feel.onSnapshot(snapshot(1000, [player('me', { knockedUntil: 2400 })]), 'me', 0);
    let pose;
    for (let t = 16; t < 700; t += 16) pose = feel.frame(t, idle);
    expect(pose!.roll).toBe(0);
    expect(pose!.pitch).toBe(0);
    expect(pose!.bobY).toBeLessThan(-0.4);
    expect(pose!.bobY).toBeGreaterThan(-0.8);
  });

  it('never plays a flare for gunfire marks on the shooter or another soldier', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    const squad = (markedUntil: number) => [soldier({ markedUntil }), player('mate', { markedUntil }), player('ent', { role: 'entity' })];
    feel.onSnapshot(snapshot(1000, squad(0)), 'me', 0);
    for (const t of [1100, 1250, 1400]) {
      feel.onSnapshot(snapshot(t, squad(t + 1200)), 'me', t - 1000);
    }
    expect(world.playEffect).not.toHaveBeenCalledWith('flare', expect.anything());
    expect(audio.playCue.mock.calls.map(call => call[0])).not.toContain('marked');
    // Real entity marks still have their light and audio feedback.
    const players = squad(2600);
    players[2].markedUntil = 4500;
    feel.onSnapshot(snapshot(1500, players), 'me', 500);
    expect(world.playEffect).toHaveBeenCalledWith('flare', players[2].position);
    expect(audio.playCue).toHaveBeenCalledWith('marked', players[2].position);
  });

  it('predicts a local shot once and does not double it on the server echo', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [soldier(), player('ent', { role: 'entity', position: { x: 0, y: 0, z: -10 } })]), 'me', 0);
    expect(feel.onLocalFire(undefined, 100)).toBe(true);
    expect(world.fireLocal).toHaveBeenCalledWith('rifle');
    expect(audio.shot).toHaveBeenCalledWith('rifle');
    // Faster than the rifle's interval: no second cosmetic shot.
    expect(feel.onLocalFire(undefined, 150)).toBe(false);
    feel.onEvent({ type: 'event', kind: 'shot', text: '', shot: { by: 'me', from: { x: 0, y: 1.6, z: 0 }, to: [{ x: 0, y: 1.2, z: -10 }], hit: true, damage: 14 } }, 180);
    expect(world.onShot).toHaveBeenCalledWith(expect.objectContaining({ by: 'me', hit: true }), 'me', 'rifle');
    expect(audio.shot).toHaveBeenCalledTimes(1);
    // A remote soldier's shotgun blast is heard from the muzzle.
    feel.onEvent({ type: 'event', kind: 'shot', text: '', shot: { by: 'other', from: { x: 5, y: 1.6, z: 0 }, to: Array.from({ length: 8 }, () => ({ x: 5, y: 1, z: -6 })), hit: false } }, 300);
    expect(audio.shot).toHaveBeenLastCalledWith('shotgun', { x: 5, y: 1.6, z: 0 });
  });

  it('shows and sounds a blow to everyone near it, and confirms it to whoever dealt it', () => {
    const maya = player('maya', { position: { x: 4, y: 0, z: 0 } }), beast = player('ent', { role: 'entity', position: { x: 5, y: 0, z: 0 } });
    const blow = { type: 'event', kind: 'hit', text: '', playerId: 'maya', by: 'ent', damage: 40 } as const;
    // A bystander hears the cry and sees the wound where Maya stands; no confirmation of a hit that is not theirs.
    const near = fakes(), bystander = createFeelController(near.world, near.audio);
    bystander.onSnapshot(snapshot(1000, [player('me'), maya, beast]), 'me', 0);
    bystander.onEvent(blow, 20);
    expect(near.audio.hurt).toHaveBeenCalledWith('human', 40, expect.objectContaining({ x: 4 }), expect.any(Number));
    expect(near.world.wound).toHaveBeenCalledWith(expect.objectContaining({ playerId: 'maya', damage: 40, local: false, down: false, from: expect.objectContaining({ x: 5 }) }));
    expect(near.audio.landed).not.toHaveBeenCalled();
    // The Unseen who swung feels it land.
    const own = fakes(), claws = createFeelController(own.world, own.audio);
    claws.onSnapshot(snapshot(1000, [player('me', { role: 'entity', position: { x: 5, y: 0, z: 0 } }), maya]), 'me', 0);
    claws.onEvent({ ...blow, by: 'me' }, 20);
    expect(own.audio.landed).toHaveBeenCalledWith(40);
    // The victim hears their own voice, not a voice somewhere in the room.
    const self = fakes(), victim = createFeelController(self.world, self.audio);
    victim.onSnapshot(snapshot(1000, [player('me'), beast]), 'me', 0);
    victim.onEvent({ ...blow, playerId: 'me' }, 20);
    expect(self.audio.hurt).toHaveBeenCalledWith('human', 40, undefined, expect.any(Number));
  });

  it('grunts once even when a Purge pounce knocks you down without damage',()=>{
    const {world,audio}=fakes(), feel=createFeelController(world,audio);
    feel.onSnapshot(snapshot(1000,[soldier()]),'me',0);
    const msg={type:'event',kind:'pounce',text:'',playerId:'u',targetId:'me'} as const;
    feel.onEvent(msg,10);
    feel.onEvent(msg,20);
    expect(audio.hurt).toHaveBeenCalledTimes(1);
    expect(audio.hurt).toHaveBeenCalledWith('human',25,undefined,expect.any(Number));
  });

  it('cries out once in first person on the hit that takes you down',()=>{
    const {world,audio}=fakes(), feel=createFeelController(world,audio);
    feel.onSnapshot(snapshot(1000,[player('me')]),'me',0);
    feel.onEvent({type:'event',kind:'incapacitated',text:'',playerId:'me',by:'u'},10);
    feel.onSnapshot(snapshot(1050,[player('me',{alive:false,health:0})]),'me',50);
    feel.onSnapshot(snapshot(1100,[player('me',{alive:false,health:0})]),'me',100);
    expect(audio.hurt).toHaveBeenCalledTimes(1);
    expect(audio.hurt).toHaveBeenCalledWith('human',60,undefined,expect.any(Number));
  });

  it('smashes a thrown bottle where the server says it broke', () => {
    const { world, audio } = fakes(), feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me')]), 'me', 0);
    const at = { x: 3, y: 1, z: -2 }, velocity = { x: 7, y: 1, z: 0 };
    feel.onEvent({ type: 'event', kind: 'shatter', text: '', position: at, velocity }, 20);
    expect(audio.shatter).toHaveBeenCalledWith(at);
    expect(world.shatter).toHaveBeenCalledWith(at, velocity);
  });

  it('lets a downed friend be heard, but not for ever', () => {
    const { world, audio } = fakes(), feel = createFeelController(world, audio);
    const down = player('maya', { alive: false, health: 0, downedAt: 1000, position: { x: 4, y: 0, z: 0 } });
    feel.onSnapshot(snapshot(1500, [player('me'), down]), 'me', 0);
    expect(audio.moan).not.toHaveBeenCalled();
    feel.onSnapshot(snapshot(5000, [player('me'), down]), 'me', 3500);
    expect(audio.moan).toHaveBeenCalledTimes(1);
    feel.onSnapshot(snapshot(60_000, [player('me'), down]), 'me', 58_500);
    expect(audio.moan).toHaveBeenCalledTimes(1);
  });

  it('dry-fires on an empty magazine and stays quiet while reloading', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [soldier({ weapon: { primary: 'rifle', equipped: 'rifle', ammo: { rifle: { mag: 0, reserve: 30 } } } })]), 'me', 0);
    expect(feel.onLocalFire(undefined, 100)).toBe(false);
    expect(audio.dryFire).toHaveBeenCalledTimes(1);
    feel.onSnapshot(snapshot(1050, [soldier({ weapon: { primary: 'rifle', equipped: 'rifle', ammo: { rifle: { mag: 0, reserve: 30 } }, reloadUntil: 3150 } })]), 'me', 150);
    expect(audio.reload).toHaveBeenCalledWith('rifle', 2100);
    expect(feel.onLocalFire(undefined, 400)).toBe(false);
    expect(audio.shot).not.toHaveBeenCalled();
  });

  it('routes photos, omens, cling, feed, kills and the bell', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    const omen = { kind: 'coldWind' as const, startedAt: 1000, endsAt: 21_000 };
    feel.onSnapshot(snapshot(1000, [player('me'), player('ent', { role: 'entity', position: { x: 3, y: 0, z: 0 } })]), 'me', 0);
    feel.onSnapshot(snapshot(1100, [player('me'), player('ent', { role: 'entity', position: { x: 3, y: 0, z: 0 } })], { omen }), 'me', 100);
    feel.onEvent({ type: 'event', kind: 'omen', text: 'Cold Wind' }, 120);
    expect(audio.omen).toHaveBeenCalledTimes(1);
    expect(audio.omen).toHaveBeenCalledWith('coldWind');
    feel.frame(5000, idle);
    expect(audio.setOmen).toHaveBeenLastCalledWith('coldWind', 1);

    const photo: PhotoEvent = { id: 'ph', byId: 'other', position: { x: 1, y: 1.6, z: 1 }, yaw: 0, pitch: 0, caught: true, entityPosition: { x: 3, y: 0, z: 0 }, at: 1100 };
    feel.onPhoto(photo, 200);
    feel.onPhoto(photo, 210);
    expect(world.onPhoto).toHaveBeenCalledTimes(1);
    expect(audio.cameraFlash).toHaveBeenCalledWith(photo.position);

    feel.onEvent({ type: 'event', kind: 'cling', text: '', playerId: 'ent', position: { x: 3, y: 2.4, z: 0 } }, 300);
    expect(audio.clingScrape).toHaveBeenCalledWith({ x: 3, y: 2.4, z: 0 });
    expect(world.playWave3Effect).toHaveBeenCalledWith('clingDust', { x: 3, y: 2.4, z: 0 });
    feel.onEvent({ type: 'event', kind: 'feed', text: '', playerId: 'ent', position: { x: 3, y: 0, z: 0 } }, 400);
    expect(audio.feed).toHaveBeenCalled();
    feel.onEvent({ type: 'event', kind: 'killed', text: 'The Unseen is dead', playerId: 'ent', position: { x: 3, y: 0, z: 0 } }, 500);
    expect(audio.deathWail).toHaveBeenCalledWith({ x: 3, y: 0, z: 0 });
    expect(world.playWave3Effect).toHaveBeenCalledWith('killed', { x: 3, y: 0, z: 0 });

    const bell = { id: 'b1', kind: 'bell' as const, position: { x: 3, y: 0, z: 0 }, expiresAt: 9000 };
    feel.onSnapshot(snapshot(1200, [player('me'), player('ent', { role: 'entity' })], { omen, noises: [bell] }), 'me', 600);
    expect(audio.bell).toHaveBeenCalledWith(bell.position);
    // Gunfire noises are heard via 'shot' events, never doubled.
    feel.onSnapshot(snapshot(1250, [player('me'), player('ent', { role: 'entity' })], { omen, noises: [bell, { id: 'g1', kind: 'gunfire', position: { x: 0, y: 0, z: 0 }, expiresAt: 9000 }] }), 'me', 650);
    expect(audio.noise).not.toHaveBeenCalledWith('gunfire', expect.anything());

    feel.onEvent({ type: 'event', kind: 'roundStart', text: 'Round started' }, 700);
    expect(world.resetWave3).toHaveBeenCalled();
  });
});

it('keeps predicted automatic fire on the server cadence across a held burst', () => {
  const {world,audio}=fakes();
  const feel=createFeelController(world,audio);
  feel.onSnapshot(snapshot(1000,[soldier()]),'me',0);
  const shots:number[]=[];
  for(let ms=0;ms<=2200;ms+=5)if(feel.onLocalFire('rifle',ms))shots.push(ms);
  expect(shots.length).toBe(21);
  expect(shots.at(-1)).toBeGreaterThanOrEqual(2192);
  expect(audio.shot).toHaveBeenCalledTimes(shots.length);
});
