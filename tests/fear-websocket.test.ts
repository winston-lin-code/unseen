import { afterAll, beforeAll, expect, it } from 'vitest';
import { FEAR_TERRIFIED, PREY_RANGE } from '../shared/fear';
import type WebSocket from 'ws';
import type { ClientMessage, RoomSnapshot, ServerMessage } from '../shared/protocol';
import { HANG_GUARD_MS, Peer, player, startRound, startServer, type LiveServer } from './support/live-server';

let server: LiveServer;
beforeAll(async () => { server = await startServer('Fear server'); }, HANG_GUARD_MS);
afterAll(async () => { await server?.stop(); });

it('tells the Unseen who is afraid, tells each human only about themselves, and haunts only the frightened', async () => {
  const inbox = new Map<string, ServerMessage[]>();
  const join = async (name: string, code?: string) => {
    const peer = new Peer(server.url, name);
    const mine: ServerMessage[] = []; inbox.set(name, mine);
    peer.socket.on('message', data => { const m = JSON.parse(data.toString()) as ServerMessage; if (m.type === 'fear' || m.type === 'phantom') mine.push(m); });
    await new Promise<void>((resolve, reject) => { peer.socket.once('open', () => resolve()); peer.socket.once('error', reject); });
    peer.send(code ? { type: 'join', name, roomCode: code } : { type: 'create', name });
    return { peer, room: await peer.next('own arrival', s => s.players.some(p => p.name === name)) };
  };
  const fears = (name: string) => inbox.get(name)!.filter((m): m is Extract<ServerMessage, { type: 'fear' }> => m.type === 'fear');
  const phantoms = (name: string) => inbox.get(name)!.filter((m): m is Extract<ServerMessage, { type: 'phantom' }> => m.type === 'phantom');

  const { peer: unseen, room } = await join('Unseen');
  const { peer: ana } = await join('Ana', room.roomCode);
  const { peer: ben } = await join('Ben', room.roomCode);
  unseen.send({ type: 'startRound' });
  const started = await unseen.next('round', s => s.phase === 'playing' && s.players.length === 3);
  const anaId = started.players.find(p => p.name === 'Ana')!.id;

  // Ana whips round and her voice shakes; Ben stands still.
  let tick = 0;
  const panic = setInterval(() => {
    tick++;
    const k = tick % 12, side = Math.floor(tick / 12) % 2 ? 1 : -1;
    ana.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: side * Math.min(1, k / 4) * 1.2 });
    ben.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0 });
    if (tick % 10 === 0) ana.send({ type: 'voice-nerve', level: 1 });
  }, 50);
  try {
    await unseen.next('Ana to be haunted', () => phantoms('Ana').length > 0 && (fears('Unseen').at(-1)?.prey?.[0]?.level ?? 0) >= FEAR_TERRIFIED, 20 * 25);
    expect(fears('Unseen').at(-1)!.prey!.map(p => p.id)).toEqual([anaId]);
    expect(fears('Unseen').every(m => m.self === undefined)).toBe(true);
    for (const name of ['Ana', 'Ben']) expect(fears(name).every(m => m.prey === undefined)).toBe(true);
    expect(fears('Ana').at(-1)!.self).toBeGreaterThanOrEqual(FEAR_TERRIFIED);
    expect(fears('Ben').at(-1)!.self).toBeLessThan(FEAR_TERRIFIED);
    expect(phantoms('Ben')).toEqual([]);
    expect(phantoms('Unseen')).toEqual([]);
    expect(JSON.stringify(unseen.latest)).not.toContain('"fear"');

    // The Unseen's whisper goes to her alone when she is in reach, and to the room otherwise.
    const now = await unseen.next('positions', () => true);
    const at = (id: string) => now.players.find(p => p.id === id)!.position;
    const reach = Math.hypot(at(anaId).x - at(now.players.find(p => p.role === 'entity')!.id).x, at(anaId).z - at(now.players.find(p => p.role === 'entity')!.id).z) <= PREY_RANGE;
    const before = phantoms('Ana').length;
    unseen.send({ type: 'ability', ability: 'whisper' });
    if (reach) {
      const later = await ana.next('a whisper', () => phantoms('Ana').slice(before).some(m => m.phantom.kind === 'whisper'));
      expect(later.noises.some(n => n.kind === 'whisper')).toBe(false);
    } else await ana.next('a public whisper', s => s.noises.some(n => n.kind === 'whisper'));
    expect(phantoms('Ben')).toEqual([]);
  } finally { clearInterval(panic); }

  unseen.send({ type: 'restartRound' });
  const ended = await unseen.event('round end', e => e.kind === 'roundEnd');
  expect(ended.rattled).toMatchObject({ id: anaId, name: 'Ana' });
}, HANG_GUARD_MS);

it('aims private scares, shares a cooldown, rejects stale targets and resets on a new round', async () => {
  const sockets: WebSocket[] = [];
  try {
    const {host, humans, initial} = await startRound(server.url, sockets, 'purge', 2, { mapId: 'merriweather-pier' });
    const [victim, witness] = humans;
    const inbox = [host, victim, witness].map(peer => {
      const received: ServerMessage[] = [];
      peer.socket.on('message', raw => {
        const m: ServerMessage = JSON.parse(raw.toString());
        if (m.type === 'haunted' || m.type === 'phantom') received.push(m);
      });
      return received;
    });
    const targetId = player(initial, victim).id;
    const aim = (room: RoomSnapshot) => {
      const a = player(room, host).position, b = player(room, victim).position;
      host.send({ type:'input', forward:0, strafe:0, jump:false, sprint:false, crouch:false, yaw:Math.atan2(a.x-b.x, a.z-b.z) });
    };
    const cast = {type:'haunt', targetId, kind:'apparition'} as const;
    witness.send(cast);
    await victim.settled(witness);
    aim(initial);
    host.send({...cast, targetId:player(initial, witness).id});
    host.send({...cast, kind:'invalid'} as unknown as ClientMessage);
    await victim.settled(host);
    expect(inbox).toEqual([[],[],[]]);
    host.send(cast);
    host.send({...cast,kind:'jumpscare'});
    const after = await victim.settled(host);
    await host.settled(host);
    await witness.settled(host);
    expect(inbox[0]).toEqual([{type:'haunted',targetId,readyAt:expect.any(Number)}]);
    expect(inbox[1]).toEqual([{type:'phantom',phantom:{kind:'apparition',position:expect.any(Object)}}]);
    expect(inbox[2]).toEqual([]);
    expect(player(after,victim).health).toBe(player(initial,victim).health);
    expect(JSON.stringify(after)).not.toMatch(/haunt|apparition|jumpscare/);
    host.send({type:'restartRound'});
    await host.next('lobby', s=>s.phase==='lobby');
    host.send(cast);
    await victim.settled(host);
    expect(inbox[1]).toHaveLength(1);
    host.send({type:'setRole',targetId:player(initial,host).id,role:'entity'});
    host.send({type:'startRound'});
    const next = await host.next('fresh round', s=>s.phase==='playing');
    aim(next);
    host.send({...cast,kind:'jumpscare'});
    await victim.settled(host);
    expect(inbox[1][1]).toMatchObject({type:'phantom',phantom:{kind:'jumpscare'}});
    expect(inbox[2]).toEqual([]);
  } finally {
    for (const socket of sockets) socket.close();
  }
}, HANG_GUARD_MS);
