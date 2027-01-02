import { describe, expect, it, vi } from 'vitest';
import type { PlayerState, PropState, RoomSnapshot } from '../shared/protocol';
import { createFeelController, type FeelAudio, type FeelWorld } from '../src/feel/integration';

function player(id: string, extra: Partial<PlayerState> = {}): PlayerState {
  return { id, name: id, role: 'human', position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra };
}
function snapshot(serverTime: number, players: PlayerState[], props: PropState[] = [], extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return { roomCode: 'ROOM01', mode: 'hunt', phase: 'playing', hostId: 'me', roundEndsAt: 0, serverTime, players, props, noises: [], settings: { roundLength: 900000, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'research-facility', ...extra };
}
function fakes(withPose = true) {
  const world = {
    updatePlayers: vi.fn(), updateProps: vi.fn(), setCameraPosition: vi.fn(),
    ...(withPose ? { setCameraPose: vi.fn(), playEffect: vi.fn() } : {}),
  } satisfies FeelWorld;
  const audio: FeelAudio = {
    footstep: vi.fn(), setListener: vi.fn(), setHeartbeat: vi.fn(), setTension: vi.fn(), setAmbienceMap: vi.fn(), update: vi.fn(),
    playCue: vi.fn(), impact: vi.fn(), noise: vi.fn(), roundTransition: vi.fn(), pickup: vi.fn(), ui: vi.fn(),
    footstepTrail: vi.fn(), wardPulse: vi.fn(), motionPing: vi.fn(), containment: vi.fn(), reviveRelief: vi.fn(), roundEnd: vi.fn(),
    setChannel: vi.fn(), setHunger: vi.fn(), setExposed: vi.fn(), setMuffle: vi.fn(), setFocus: vi.fn(), setPain: vi.fn(),
    setLightBalance: vi.fn(), setBindingHour: vi.fn(), setLongDark: vi.fn(), setEcho: vi.fn(), setPresence: vi.fn(), pingBell: vi.fn(), snuffed: vi.fn(), setFlicker: vi.fn(), setFireSources: vi.fn(),
  };
  return { world, audio };
}
const idle = { forward: 0, strafe: 0, sprint: false, crouch: false, yaw: 0, pitch: 0 };

describe('FeelController', () => {
  it('drives the world every frame with predicted local and interpolated remote positions', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(10_000, [player('me'), player('ent', { role: 'entity', position: { x: 4, y: 0, z: 0 } })]), 'me', 0);
    feel.onSnapshot(snapshot(10_050, [player('me'), player('ent', { role: 'entity', position: { x: 4.3, y: 0, z: 0 } })]), 'me', 50);
    expect(audio.setAmbienceMap).toHaveBeenCalledWith('research-facility');
    let pose;
    for (let t = 60; t <= 200; t += 16) pose = feel.frame(t, { ...idle, forward: 1 });
    expect(pose).toBeDefined();
    expect(pose!.position.z).toBeLessThan(0);
    expect(world.setCameraPose).toHaveBeenCalled();
    const players = world.updatePlayers.mock.calls.at(-1)![0] as PlayerState[];
    const entity = players.find(p => p.id === 'ent')!;
    expect(entity.position.x).toBeGreaterThanOrEqual(4);
    expect(entity.position.x).toBeLessThanOrEqual(4.3 + 0.6 + 1e-9); // bounded extrapolation
    // Entity ~4–5 m away from a human: no heartbeat; the flashlight crackle sits on a coarse step.
    expect((audio.setHeartbeat as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0]).toBe(0);
    expect((audio.setFlicker as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0]).toBeGreaterThanOrEqual(2);
    // No proximity FOV squeeze for humans.
    expect(pose!.fovOffset).toBeGreaterThanOrEqual(0);
  });

  it('falls back to setCameraPosition when setCameraPose is unavailable', () => {
    const { world, audio } = fakes(false);
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me')]), 'me', 0);
    feel.frame(16, idle);
    feel.frame(32, idle);
    expect(world.setCameraPosition).toHaveBeenCalled();
  });

  it('plays snapshot-derived cues once with positions and effects', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    const ent = player('ent', { role: 'entity', position: { x: 3, y: 0, z: 3 } });
    feel.onSnapshot(snapshot(1000, [player('me'), ent]), 'me', 0);
    const whisper = { id: 'n-1', kind: 'whisper' as const, position: { x: 8, y: 0, z: 0 }, expiresAt: 5000 };
    feel.onSnapshot(snapshot(1050, [player('me', { health: 65 }), { ...ent, revealUntil: 3000 }], [], { noises: [whisper] }), 'me', 50);
    feel.onSnapshot(snapshot(1100, [player('me', { health: 65 }), { ...ent, revealUntil: 3000 }], [], { noises: [whisper] }), 'me', 100);
    expect(audio.noise).toHaveBeenCalledTimes(1);
    expect(audio.noise).toHaveBeenCalledWith('whisper', whisper.position);
    expect(audio.playCue).toHaveBeenCalledWith('hit');
    expect(audio.playCue).toHaveBeenCalledWith('reveal', ent.position);
    expect(world.playEffect).toHaveBeenCalledWith('whisper', whisper.position);
    expect(world.playEffect).toHaveBeenCalledWith('hit');
  });

  it('maps server events to stingers and throttles cosmetic local abilities', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onEvent({ type: 'event', kind: 'roundStart', text: 'Room restarted' });
    expect(audio.roundTransition).toHaveBeenCalledWith('restart');
    feel.onEvent({ type: 'event', kind: 'roundEnd', text: 'The humans survived the Hunt' });
    expect(audio.roundTransition).toHaveBeenCalledWith('end');
    feel.onEvent({ type: 'event', kind: 'noise', text: 'Motion detector: clear' });
    expect(audio.motionPing).toHaveBeenCalledWith(undefined);

    feel.onSnapshot(snapshot(1000, [player('me', { role: 'entity' })]), 'me', 0);
    feel.onLocalAbility('attack', 1000);
    feel.onLocalAbility('attack', 1500);
    feel.onLocalAbility('flare', 1600); // wrong role: ignored
    expect((audio.playCue as ReturnType<typeof vi.fn>).mock.calls.filter(([cue]) => cue === 'attack')).toHaveLength(1);
    expect((audio.playCue as ReturnType<typeof vi.fn>).mock.calls.filter(([cue]) => cue === 'flare')).toHaveLength(0);
    feel.onLocalAbility('attack', 2300);
    expect((audio.playCue as ReturnType<typeof vi.fn>).mock.calls.filter(([cue]) => cue === 'attack')).toHaveLength(2);
  });

  it('plays spatial footsteps for moving remote players', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    for (let i = 0; i <= 40; i++) {
      feel.onSnapshot(snapshot(1000 + i * 50, [player('me'), player('other', { position: { x: 2, y: 0, z: -i * 0.19 } })]), 'me', i * 50);
      feel.frame(i * 50 + 10, idle);
    }
    const remote = (audio.footstep as ReturnType<typeof vi.fn>).mock.calls.filter(([, options]) => options?.position);
    expect(remote.length).toBeGreaterThanOrEqual(4);
  });

  it('uses human footsteps while disguised and never predicts a slash when breaking cover', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    const copy = player('copy',{role:'entity',disguise:{sourceId:'me',until:14000}});
    for(let i=0;i<=35;i++){
      feel.onSnapshot(snapshot(1000+i*50,[player('me'),{...copy,position:{x:2,y:0,z:-i*.19}}]),'me',i*50);
      feel.frame(i*50+10,idle);
    }
    const calls=(audio.footstep as ReturnType<typeof vi.fn>).mock.calls.filter(([,opts])=>opts?.position);
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every(([role])=>role==='human')).toBe(true);
    feel.reset();
    feel.onSnapshot(snapshot(4000,[copy,player('me')]),'copy',3000);
    feel.onLocalAbility('attack',3100);
    expect(audio.playCue).not.toHaveBeenCalledWith('attack');
  });

  it('reset clears dread audio and state', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me')]), 'me', 0);
    feel.reset();
    expect(feel.frame(100, idle)).toBeUndefined();
    expect(audio.setHeartbeat).toHaveBeenLastCalledWith(0);
    expect(audio.setListener).toHaveBeenLastCalledWith(undefined);
  });
});

it('plays only the lure as extra footsteps, once, for the living hunter',()=>{
  for(const role of ['entity','human'] as const){
    const {world,audio}=fakes(), feel=createFeelController(world,audio);
    const roster=[player('me',{role}),player('runner')];
    const position={x:4,y:0,z:0};
    const noises=[{id:'real',sourceId:'runner'},{id:'lure'}].map(n=>({...n,kind:'footsteps' as const,position,stride:true as const,expiresAt:1900}));
    feel.onSnapshot(snapshot(1000,roster),'me',0);
    for(const dt of [50,100])feel.onSnapshot(snapshot(1000+dt,roster,[],{noises}),'me',dt);
    expect(audio.footstep).toHaveBeenCalledTimes(role==='entity'?2:0);
    expect(audio.footstepTrail).not.toHaveBeenCalled();
  }
});
