import { pathBetween } from './support/path';
import { getMap } from '../shared/maps/registry';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, RoomSnapshot, ServerMessage } from '../shared/protocol.js';
import { HANG_GUARD_MS, startServer, ticksFor } from './support/live-server.js';

/** Waits are bounded in server ticks (snapshots), so a slow machine cannot use up the budget. */
const MESSAGE_TICKS = ticksFor(5_000);

type MessageWaiter = {
  predicate: (message: ServerMessage) => boolean;
  resolve: (message: ServerMessage) => void;
  reject: (error: Error) => void;
  /** Give up once this snapshot version arrives without a match. */
  lastVersion: number;
  onExpired: () => void;
};

type SnapshotWaiter = {
  targetVersion: number;
  resolve: () => void;
};

interface TestClient {
  socket: WebSocket;
  messages: ServerMessage[];
  messageWaiters: MessageWaiter[];
  snapshotWaiters: SnapshotWaiter[];
  snapshotVersion: number;
  lastSnapshot?: RoomSnapshot;
  send(message: ClientMessage): Promise<void>;
  close(): Promise<void>;
}

function makeClient(socket: WebSocket): TestClient {
  const client: TestClient = {
    socket,
    messages: [],
    messageWaiters: [],
    snapshotWaiters: [],
    snapshotVersion: 0,
    send(message) {
      return new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) {
          reject(new Error('Cannot send on a closed WebSocket'));
          return;
        }
        socket.send(JSON.stringify(message), error => error ? reject(error) : resolve());
      });
    },
    async close() {
      if (socket.readyState === WebSocket.CLOSED) return;
      if (socket.readyState !== WebSocket.OPEN) {
        socket.terminate();
        return;
      }
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => {
          socket.terminate();
          resolve();
        }, 500);
        socket.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
        socket.close();
      });
    },
  };

  socket.on('message', data => {
    const message = JSON.parse(data.toString()) as ServerMessage;
    if (message.type === 'snapshot') {
      client.lastSnapshot = message.snapshot;
      client.snapshotVersion += 1;
      for (const waiter of [...client.snapshotWaiters]) {
        if (client.snapshotVersion >= waiter.targetVersion) {
          client.snapshotWaiters.splice(client.snapshotWaiters.indexOf(waiter), 1);
          waiter.resolve();
        }
      }
    }

    const waiterIndex = client.messageWaiters.findIndex(waiter => waiter.predicate(message));
    if (waiterIndex >= 0) {
      const [waiter] = client.messageWaiters.splice(waiterIndex, 1);
      waiter.resolve(message);
    } else {
      client.messages.push(message);
      if (client.messages.length > 100) client.messages.splice(0, client.messages.length - 100);
    }
    for (const waiter of [...client.messageWaiters]) if (client.snapshotVersion >= waiter.lastVersion) {
      client.messageWaiters.splice(client.messageWaiters.indexOf(waiter), 1);
      waiter.onExpired();
    }
  });

  return client;
}

function waitForMessage(
  client: TestClient,
  predicate: (message: ServerMessage) => boolean,
  ticks = MESSAGE_TICKS,
  context = 'matching WebSocket message',
): Promise<ServerMessage> {
  const messageIndex = client.messages.findIndex(predicate);
  if (messageIndex >= 0) return Promise.resolve(client.messages.splice(messageIndex, 1)[0]);

  return new Promise((resolve, reject) => {
    const waiter: MessageWaiter = {
      predicate,
      resolve,
      reject,
      lastVersion: client.snapshotVersion + ticks,
      onExpired: () => {
        const state=client.lastSnapshot?JSON.stringify({phase:client.lastSnapshot.phase,players:client.lastSnapshot.players.map(player=>({id:player.id,role:player.role,alive:player.alive,position:player.position,carrying:player.carrying})),props:client.lastSnapshot.props.filter(prop=>prop.carrierId)}):'no room snapshot received';
        reject(new Error(`Timed out waiting for ${context} after ${ticks} server ticks; latest state: ${state}`));
      },
    };
    client.messageWaiters.push(waiter);
  });
}

async function waitForSnapshot(
  client: TestClient,
  predicate: (snapshot: RoomSnapshot) => boolean,
  ticks = MESSAGE_TICKS,
  context = 'matching room snapshot',
): Promise<RoomSnapshot> {
  const message = await waitForMessage(
    client,
    candidate => candidate.type === 'snapshot' && predicate(candidate.snapshot),
    ticks,
    context,
  );
  if (message.type !== 'snapshot') throw new Error('Expected a room snapshot');
  return message.snapshot;
}

function waitForSnapshotVersion(client: TestClient, targetVersion: number): Promise<void> {
  if (client.snapshotVersion >= targetVersion) return Promise.resolve();
  return new Promise(resolve => { client.snapshotWaiters.push({ targetVersion, resolve }); });
}

/** The server is already listening (startServer resolves on its ready line), so one attempt is enough. */
function connect(url: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once('open', () => resolve(makeClient(socket)));
    socket.once('error', reject);
  });
}

describe('real WebSocket room integration', () => {
  it('synchronizes room state, enforces host authority, moves players, and cleans up disconnects', async () => {
    const server = await startServer('Integration server');
    const clients: TestClient[] = [];

    try {
      const { url } = server;
      const host = await connect(url);
      clients.push(host);
      await host.send({ type: 'create', name: 'Host' });
      const hostWelcome = await waitForMessage(host, message => message.type === 'welcome');
      if (hostWelcome.type !== 'welcome') throw new Error('Expected host welcome');
      const hostId = hostWelcome.id;
      const createdRoom = await waitForSnapshot(host, snapshot => snapshot.hostId === hostId && snapshot.players.length === 1);

      const guest = await connect(url);
      clients.push(guest);
      await guest.send({ type: 'join', name: 'Guest', roomCode: createdRoom.roomCode });
      const guestWelcome = await waitForMessage(guest, message => message.type === 'welcome');
      if (guestWelcome.type !== 'welcome') throw new Error('Expected guest welcome');
      const guestId = guestWelcome.id;
      await Promise.all([
        waitForSnapshot(host, snapshot => snapshot.players.length === 2),
        waitForSnapshot(guest, snapshot => snapshot.hostId === hostId && snapshot.players.length === 2),
      ]);

      await host.send({ type: 'setMap', mapId: 'hollow-lane' });
      await host.send({ type: 'setMode', mode: 'hunt' });
      await host.send({ type: 'setSetting', key: 'roundLength', value: 120_000 });
      await host.send({ type: 'setSetting', key: 'humanHealth', value: 125 });
      await host.send({ type: 'setSetting', key: 'respawn', value: true });
      await host.send({ type: 'setSetting', key: 'friendlyFire', value: true });

      const configured = (snapshot: RoomSnapshot) =>
        snapshot.phase === 'lobby' &&
        snapshot.mapId === 'hollow-lane' &&
        snapshot.mode === 'hunt' &&
        snapshot.settings.roundLength === 120_000 &&
        snapshot.settings.humanHealth === 125 &&
        snapshot.settings.respawn &&
        snapshot.settings.friendlyFire;
      const [hostConfigured, guestConfigured] = await Promise.all([
        waitForSnapshot(host, configured),
        waitForSnapshot(guest, configured),
      ]);
      expect(hostConfigured.mapId).toBe(guestConfigured.mapId);
      expect(hostConfigured.settings).toEqual(guestConfigured.settings);

      // Keep movement's route clear and its observed spawn deterministic on the prototype facility map.
      await host.send({ type: 'setMap', mapId: 'research-facility' });
      const lobbyReady = (snapshot: RoomSnapshot) =>
        snapshot.phase === 'lobby' && snapshot.mapId === 'research-facility' && snapshot.players.length === 2;
      await Promise.all([waitForSnapshot(host, lobbyReady), waitForSnapshot(guest, lobbyReady)]);

      const initialRoles = (snapshot: RoomSnapshot) =>
        snapshot.players.find(player => player.id === hostId)?.role === 'entity' &&
        snapshot.players.find(player => player.id === guestId)?.role === 'human';
      const [hostLobby, guestLobby] = await Promise.all([
        waitForSnapshot(host, initialRoles),
        waitForSnapshot(guest, initialRoles),
      ]);
      expect(hostLobby.hostId).toBe(hostId);
      expect(guestLobby.hostId).toBe(hostId);

      // Unauthorized role/start requests have no acknowledgement in this protocol; inspect snapshots only
      // after several server broadcast ticks so the assertion observes post-request authoritative state.
      let hostVersion = host.snapshotVersion;
      let guestVersion = guest.snapshotVersion;
      await guest.send({ type: 'setRole', targetId: guestId, role: 'entity' });
      await Promise.all([
        waitForSnapshotVersion(host, hostVersion + 3),
        waitForSnapshotVersion(guest, guestVersion + 3),
      ]);
      expect(initialRoles(host.lastSnapshot!)).toBe(true);
      expect(initialRoles(guest.lastSnapshot!)).toBe(true);

      hostVersion = host.snapshotVersion;
      guestVersion = guest.snapshotVersion;
      await guest.send({ type: 'startRound' });
      await Promise.all([
        waitForSnapshotVersion(host, hostVersion + 3),
        waitForSnapshotVersion(guest, guestVersion + 3),
      ]);
      expect(host.lastSnapshot?.phase).toBe('lobby');
      expect(guest.lastSnapshot?.phase).toBe('lobby');

      await host.send({ type: 'setRole', targetId: guestId, role: 'entity' });
      const hostAssignedRole = (snapshot: RoomSnapshot) =>
        snapshot.phase === 'lobby' &&
        snapshot.players.find(player => player.id === hostId)?.role === 'human' &&
        snapshot.players.find(player => player.id === guestId)?.role === 'entity';
      await Promise.all([
        waitForSnapshot(host, hostAssignedRole),
        waitForSnapshot(guest, hostAssignedRole),
      ]);

      await host.send({ type: 'startRound' });
      const inRound = (snapshot: RoomSnapshot) =>
        snapshot.phase === 'playing' &&
        snapshot.mode === 'hunt' &&
        snapshot.mapId === 'research-facility' &&
        snapshot.roundEndsAt > snapshot.serverTime &&
        snapshot.players.length === 2 &&
        snapshot.players.find(player => player.id === hostId)?.role === 'human' &&
        snapshot.players.find(player => player.id === guestId)?.role === 'entity';
      const [hostRound, guestRound] = await Promise.all([
        waitForSnapshot(host, inRound),
        waitForSnapshot(guest, inRound),
      ]);
      expect(hostRound.roundEndsAt).toBe(guestRound.roundEndsAt);
      expect(hostRound.players.map(player => player.id).sort()).toEqual(guestRound.players.map(player => player.id).sort());

      const hostStart = hostRound.players.find(player => player.id === hostId)!.position;
      for (let index = 0; index < 4; index += 1) {
        await host.send({ type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0 });
        await waitForSnapshotVersion(host, host.snapshotVersion + 1);
      }
      const movedSnapshot = await waitForSnapshot(host, snapshot => {
        const player = snapshot.players.find(candidate => candidate.id === hostId);
        return snapshot.phase === 'playing' && !!player &&
          Math.hypot(player.position.x - hostStart.x, player.position.y - hostStart.y, player.position.z - hostStart.z) > 0.05;
      });
      const movedPlayer = movedSnapshot.players.find(player => player.id === hostId)!;
      expect(movedPlayer.position.z).not.toBe(hostStart.z);

      await host.close();
      const leftEvent = await waitForMessage(guest, message => message.type === 'event' && message.kind === 'left');
      expect(leftEvent.type).toBe('event');
      const afterDisconnect = await waitForSnapshot(guest, snapshot =>
        snapshot.players.length === 1 &&
        snapshot.players[0].id === guestId &&
        snapshot.hostId === guestId &&
        snapshot.phase === 'playing',
      );
      expect(afterDisconnect.players[0].role).toBe('entity');
    } finally {
      await Promise.all(clients.map(client => client.close().catch(() => undefined)));
      await server.stop();
    }
  }, HANG_GUARD_MS);

  it('gates lobby and incapacitated gameplay intents while preserving active play', async () => {
    const server = await startServer('Integration server');
    const clients: TestClient[] = [];

    try {
      const { url } = server;
      const host = await connect(url);
      clients.push(host);
      await host.send({ type: 'create', name: 'Entity' });
      const hostWelcome = await waitForMessage(host, message => message.type === 'welcome');
      if (hostWelcome.type !== 'welcome') throw new Error('Expected host welcome');
      const room = await waitForSnapshot(host, snapshot => snapshot.players.length === 1);

      const human = await connect(url);
      clients.push(human);
      await human.send({ type: 'join', name: 'Human', roomCode: room.roomCode });
      const humanWelcome = await waitForMessage(human, message => message.type === 'welcome');
      if (humanWelcome.type !== 'welcome') throw new Error('Expected human welcome');

      const observer = await connect(url);
      clients.push(observer);
      await observer.send({ type: 'join', name: 'Observer', roomCode: room.roomCode });
      const observerWelcome = await waitForMessage(observer, message => message.type === 'welcome');
      if (observerWelcome.type !== 'welcome') throw new Error('Expected observer welcome');

      let intentBarrierSequence=0;
      async function barrierAfterIntents(sender:TestClient,receiver:TestClient,senderId:string,intents:ClientMessage[],label:string) {
        for(const intent of intents) await sender.send(intent);
        const marker=`intent-barrier-${label}-${++intentBarrierSequence}`;
        await sender.send({type:'chat',text:marker});
        const markerMessage=await waitForMessage(receiver,message=>message.type==='chat'&&message.id===senderId&&message.text===marker,MESSAGE_TICKS,`${label} intent barrier chat`);
        expect(markerMessage.type).toBe('chat');
        await waitForSnapshotVersion(receiver,receiver.snapshotVersion+1);
      }

      await host.send({ type: 'setMap', mapId: 'ashgrove-manor' });
      await Promise.all([
        waitForSnapshot(host, snapshot => snapshot.phase === 'lobby' && snapshot.mapId === 'ashgrove-manor' && snapshot.players.length === 3, MESSAGE_TICKS, 'host lobby snapshot after map change'),
        waitForSnapshot(human, snapshot => snapshot.phase === 'lobby' && snapshot.players.length === 3, MESSAGE_TICKS, 'human lobby snapshot after map change'),
        waitForSnapshot(observer, snapshot => snapshot.phase === 'lobby' && snapshot.players.length === 3, MESSAGE_TICKS, 'observer lobby snapshot after map change'),
      ]);

      const lobbyStart = host.lastSnapshot!;
      const lobbyObserver = lobbyStart.players.find(player => player.id === observerWelcome.id)!;
      const lobbyObserverPosition = { ...lobbyObserver.position };
      await barrierAfterIntents(host,observer,hostWelcome.id,[{ type: 'ability', ability: 'reveal' }],'lobby-host');
      await barrierAfterIntents(observer,host,observerWelcome.id,[
        { type: 'interact', action: 'grab' },
        { type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0 },
      ],'lobby-observer');

      const afterLobbyIntents = host.lastSnapshot!;
      expect(afterLobbyIntents.phase).toBe('lobby');
      expect(afterLobbyIntents.players.find(player => player.id === hostWelcome.id)?.revealUntil).toBe(0);
      expect(afterLobbyIntents.players.find(player => player.id === observerWelcome.id)?.carrying).toBeUndefined();
      expect(afterLobbyIntents.players.find(player => player.id === observerWelcome.id)?.position).toEqual(lobbyObserverPosition);
      expect(afterLobbyIntents.props.find(prop => prop.id === 'prop-11')?.carrierId).toBeUndefined();

      await observer.send({ type: 'chat', text: 'lobby chat remains available' });
      const lobbyChat = await waitForMessage(host, message => message.type === 'chat' && message.text === 'lobby chat remains available', MESSAGE_TICKS, 'lobby chat broadcast');
      expect(lobbyChat.type).toBe('chat');
      await host.send({ type: 'setSetting', key: 'humanHealth', value: 25 });
      await waitForSnapshot(host, snapshot => snapshot.phase === 'lobby' && snapshot.settings.humanHealth === 25, MESSAGE_TICKS, 'host setting update in lobby');

      await host.send({ type: 'startRound' });
      const activeRound = await waitForSnapshot(host, snapshot => snapshot.phase === 'playing' && snapshot.players.length === 3, MESSAGE_TICKS, 'round start');
      expect(activeRound.players.find(player => player.id === hostWelcome.id)?.role).toBe('entity');
      expect(activeRound.players.find(player => player.id === humanWelcome.id)?.role).toBe('human');
      expect(activeRound.players.find(player => player.id === observerWelcome.id)?.role).toBe('human');

      await host.send({ type: 'ability', ability: 'reveal' });
      const revealed = await waitForSnapshot(host, snapshot => (snapshot.players.find(player => player.id === hostWelcome.id)?.revealUntil ?? 0) > snapshot.serverTime, MESSAGE_TICKS, 'active entity reveal');
      expect(revealed.players.find(player => player.id === hostWelcome.id)?.revealUntil).toBeGreaterThan(revealed.serverTime);

      await observer.send({ type: 'interact', action: 'grab' });
      const activeGrab = await waitForSnapshot(host, snapshot => snapshot.players.find(player => player.id === observerWelcome.id)?.carrying === 'prop-11', MESSAGE_TICKS, 'active observer grab');
      expect(activeGrab.props.find(prop => prop.id === 'prop-11')?.carrierId).toBe(observerWelcome.id);

      const humanStartX = activeRound.players.find(player => player.id === humanWelcome.id)!.position.x;
      for (let index = 0; index < 3; index += 1) {
        await human.send({ type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.PI / 2 });
        await waitForSnapshotVersion(host, host.snapshotVersion + 1);
      }
      const movedHuman = await waitForSnapshot(host, snapshot => (snapshot.players.find(player => player.id === humanWelcome.id)?.position.x ?? humanStartX) < humanStartX - 0.1, MESSAGE_TICKS, 'active human movement');
      expect(movedHuman.players.find(player => player.id === humanWelcome.id)?.position.x).toBeLessThan(humanStartX - 0.1);

      await human.send({ type: 'ability', ability: 'motion' });
      // Motion feedback is private to the detector's owner and never carries a position.
      const motionFeedback = await waitForMessage(human, message => message.type === 'event' && message.kind === 'motion', MESSAGE_TICKS, 'active motion-detector feedback');
      expect(motionFeedback.type).toBe('event');
      if (motionFeedback.type === 'event') expect(motionFeedback.position).toBeUndefined();

      let way: Array<[number, number]> | undefined;
      for (let index = 0; index < 240; index += 1) {
        const latestPlayers=host.lastSnapshot?.players;
        const entityPosition=latestPlayers?.find(player => player.id === hostWelcome.id)?.position;
        const observerPosition=latestPlayers?.find(player => player.id === observerWelcome.id)?.position;
        if(!entityPosition||!observerPosition)throw new Error('Expected entity and observer positions during active round');
        if(Math.hypot(observerPosition.x-entityPosition.x,observerPosition.y-entityPosition.y,observerPosition.z-entityPosition.z)<=1.9){
          // A blow only lands on what it faces.
          await host.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.atan2(entityPosition.x-observerPosition.x,entityPosition.z-observerPosition.z) });
          break;
        }
        way??=pathBetween(getMap('ashgrove-manor'),entityPosition,observerPosition);
        while(way.length>1&&Math.hypot(way[0][0]-entityPosition.x,way[0][1]-entityPosition.z)<0.4)way.shift();
        const dx=way[0][0]-entityPosition.x,dz=way[0][1]-entityPosition.z;
        await host.send({ type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.atan2(-dx,-dz) });
        await waitForSnapshotVersion(host, host.snapshotVersion + 1);
      }
      await host.send({ type: 'ability', ability: 'attack' });
      const incapacitated = await waitForMessage(host, message => message.type === 'event' && message.kind === 'incapacitated' && message.text.includes('Observer'), MESSAGE_TICKS, 'entity attack to incapacitate the prop-carrying observer');
      expect(incapacitated.type).toBe('event');
      const downSnapshot = await waitForSnapshot(host, snapshot => {
        const downed = snapshot.players.find(player => player.id === observerWelcome.id);
        const heldProp = snapshot.props.find(prop => prop.id === 'prop-11');
        return snapshot.phase === 'playing' && downed?.alive === false && downed.carrying === undefined && heldProp?.carrierId === undefined && heldProp?.position.y === 0;
      }, MESSAGE_TICKS, 'incapacitation and carried-prop release state');
      const downed = downSnapshot.players.find(player => player.id === observerWelcome.id)!;
      const downedPosition = { ...downed.position };
      expect(downSnapshot.players.find(player => player.id === humanWelcome.id)?.alive).toBe(true);
      expect(downSnapshot.players.find(player => player.id === hostWelcome.id)?.stunHits).toBe(0);

      await barrierAfterIntents(observer,host,observerWelcome.id,[
        { type: 'input', forward: 1, strafe: 0, sprint: true, crouch: false, jump: false, yaw: 0 },
        { type: 'interact', action: 'grab' },
        { type: 'ability', ability: 'flare' },
      ],'downed-observer');
      const afterDownedIntents = host.lastSnapshot!;
      expect(afterDownedIntents.phase).toBe('playing');
      expect(afterDownedIntents.players.find(player => player.id === observerWelcome.id)?.alive).toBe(false);
      // Hunt without respawn: the downed observer is an Echo. Echoes drift (the input moved it) but grab and flare stay gated.
      const echo = afterDownedIntents.players.find(player => player.id === observerWelcome.id)!;
      expect(echo.echo).toBe(true);
      expect(echo.position).not.toEqual(downedPosition);
      expect(echo.position.z).toBeLessThan(downedPosition.z);
      expect(echo.flares).toBe(3);
      expect(afterDownedIntents.players.find(player => player.id === observerWelcome.id)?.carrying).toBeUndefined();
      expect(afterDownedIntents.players.find(player => player.id === hostWelcome.id)?.stunHits).toBe(0);
      expect(afterDownedIntents.players.find(player => player.id === hostWelcome.id)?.markedUntil).toBe(0);
      expect(afterDownedIntents.props.find(prop => prop.id === 'prop-11')?.carrierId).toBeUndefined();
    } finally {
      await Promise.all(clients.map(client => client.close().catch(() => undefined)));
      await server.stop();
    }
  }, HANG_GUARD_MS);
});