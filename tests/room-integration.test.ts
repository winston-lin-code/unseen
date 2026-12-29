import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, RoomSnapshot, ServerMessage } from '../shared/protocol.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const STARTUP_TIMEOUT_MS = 8_000;
const MESSAGE_TIMEOUT_MS = 5_000;
const SNAPSHOT_INTERVAL_MS = 50;

type MessageWaiter = {
  predicate: (message: ServerMessage) => boolean;
  resolve: (message: ServerMessage) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type SnapshotWaiter = {
  targetVersion: number;
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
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
          clearTimeout(waiter.timer);
          client.snapshotWaiters.splice(client.snapshotWaiters.indexOf(waiter), 1);
          waiter.resolve();
        }
      }
    }

    const waiterIndex = client.messageWaiters.findIndex(waiter => waiter.predicate(message));
    if (waiterIndex >= 0) {
      const [waiter] = client.messageWaiters.splice(waiterIndex, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    } else {
      client.messages.push(message);
      if (client.messages.length > 100) client.messages.splice(0, client.messages.length - 100);
    }
  });

  return client;
}

function waitForMessage(
  client: TestClient,
  predicate: (message: ServerMessage) => boolean,
  timeoutMs = MESSAGE_TIMEOUT_MS,
  context = 'matching WebSocket message',
): Promise<ServerMessage> {
  const messageIndex = client.messages.findIndex(predicate);
  if (messageIndex >= 0) return Promise.resolve(client.messages.splice(messageIndex, 1)[0]);

  return new Promise((resolve, reject) => {
    const waiter: MessageWaiter = {
      predicate,
      resolve,
      reject,
      timer: setTimeout(() => {
        client.messageWaiters.splice(client.messageWaiters.indexOf(waiter), 1);
        const state=client.lastSnapshot?JSON.stringify({phase:client.lastSnapshot.phase,players:client.lastSnapshot.players.map(player=>({id:player.id,role:player.role,alive:player.alive,position:player.position,carrying:player.carrying})),props:client.lastSnapshot.props.filter(prop=>prop.carrierId)}):'no room snapshot received';
        reject(new Error(`Timed out waiting for ${context} after ${timeoutMs} ms; latest state: ${state}`));
      }, timeoutMs),
    };
    client.messageWaiters.push(waiter);
  });
}

async function waitForSnapshot(
  client: TestClient,
  predicate: (snapshot: RoomSnapshot) => boolean,
  timeoutMs = MESSAGE_TIMEOUT_MS,
  context = 'matching room snapshot',
): Promise<RoomSnapshot> {
  const message = await waitForMessage(
    client,
    candidate => candidate.type === 'snapshot' && predicate(candidate.snapshot),
    timeoutMs,
    context,
  );
  if (message.type !== 'snapshot') throw new Error('Expected a room snapshot');
  return message.snapshot;
}

function waitForSnapshotVersion(client: TestClient, targetVersion: number, timeoutMs = MESSAGE_TIMEOUT_MS): Promise<void> {
  if (client.snapshotVersion >= targetVersion) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const waiter: SnapshotWaiter = {
      targetVersion,
      resolve,
      reject,
      timer: setTimeout(() => {
        client.snapshotWaiters.splice(client.snapshotWaiters.indexOf(waiter), 1);
        reject(new Error(`Timed out waiting for snapshot ${targetVersion}`));
      }, timeoutMs),
    };
    client.snapshotWaiters.push(waiter);
  });
}

function waitForOpen(url: string, timeoutMs: number): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error(`WebSocket connection did not open within ${timeoutMs} ms`));
    }, timeoutMs);
    socket.once('open', () => {
      clearTimeout(timer);
      resolve(makeClient(socket));
    });
    socket.once('error', error => {
      clearTimeout(timer);
      socket.terminate();
      reject(error);
    });
  });
}

async function connectWithRetry(url: string, server: ChildProcess, output: () => string): Promise<TestClient> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(`Local server exited before accepting WebSocket clients.\n${output()}`);
    }
    try {
      return await waitForOpen(url, 300);
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  throw new Error(`Local server did not become ready: ${String(lastError)}\n${output()}`);
}

async function availableLoopbackPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('Could not reserve a local TCP port');
  await new Promise<void>((resolve, reject) => {
    probe.close(error => error ? reject(error) : resolve());
  });
  return address.port;
}

function appendOutput(current: string, chunk: Buffer): string {
  return `${current}${chunk.toString()}`.slice(-8_000);
}

async function waitForOutput(output: () => string, expected: string, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!output().includes(expected)) {
    if (Date.now() >= deadline) throw new Error(`Server did not report ${expected}.\n${output()}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

async function stopServer(server: ChildProcess | undefined): Promise<void> {
  if (!server || !server.pid || server.exitCode !== null || server.signalCode !== null) return;
  server.kill();
  const exited = await new Promise<boolean>(resolve => {
    const timer = setTimeout(() => resolve(false), 2_000);
    server.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  if (!exited && server.exitCode === null && server.signalCode === null) {
    server.kill('SIGKILL');
    await new Promise<void>(resolve => {
      if (server.exitCode !== null || server.signalCode !== null) {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, 1_000);
      server.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

describe('real WebSocket room integration', () => {
  it('synchronizes room state, enforces host authority, moves players, and cleans up disconnects', async () => {
    const port = await availableLoopbackPort();
    let output = '';
    const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      cwd: projectRoot,
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.on('error', error => { output = `${output}\n${error.message}`.slice(-8_000); });
    server.stdout?.on('data', (chunk: Buffer) => { output = appendOutput(output, chunk); });
    server.stderr?.on('data', (chunk: Buffer) => { output = appendOutput(output, chunk); });
    const clients: TestClient[] = [];

    try {
      const url = `ws://127.0.0.1:${port}/ws`;
      const host = await connectWithRetry(url, server, () => output);
      clients.push(host);
      await waitForOutput(() => output, `127.0.0.1:${port}`);
      await host.send({ type: 'create', name: 'Host' });
      const hostWelcome = await waitForMessage(host, message => message.type === 'welcome');
      if (hostWelcome.type !== 'welcome') throw new Error('Expected host welcome');
      const hostId = hostWelcome.id;
      const createdRoom = await waitForSnapshot(host, snapshot => snapshot.hostId === hostId && snapshot.players.length === 1);

      const guest = await connectWithRetry(url, server, () => output);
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
        await new Promise(resolve => setTimeout(resolve, SNAPSHOT_INTERVAL_MS));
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
      await stopServer(server);
    }
  }, 30_000);

  it('gates lobby and incapacitated gameplay intents while preserving active play', async () => {
    const port = await availableLoopbackPort();
    let output = '';
    const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      cwd: projectRoot,
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.on('error', error => { output = `${output}\n${error.message}`.slice(-8_000); });
    server.stdout?.on('data', (chunk: Buffer) => { output = appendOutput(output, chunk); });
    server.stderr?.on('data', (chunk: Buffer) => { output = appendOutput(output, chunk); });
    const clients: TestClient[] = [];

    try {
      const url = `ws://127.0.0.1:${port}/ws`;
      const host = await connectWithRetry(url, server, () => output);
      clients.push(host);
      await waitForOutput(() => output, `127.0.0.1:${port}`);
      await host.send({ type: 'create', name: 'Entity' });
      const hostWelcome = await waitForMessage(host, message => message.type === 'welcome');
      if (hostWelcome.type !== 'welcome') throw new Error('Expected host welcome');
      const room = await waitForSnapshot(host, snapshot => snapshot.players.length === 1);

      const human = await connectWithRetry(url, server, () => output);
      clients.push(human);
      await human.send({ type: 'join', name: 'Human', roomCode: room.roomCode });
      const humanWelcome = await waitForMessage(human, message => message.type === 'welcome');
      if (humanWelcome.type !== 'welcome') throw new Error('Expected human welcome');

      const observer = await connectWithRetry(url, server, () => output);
      clients.push(observer);
      await observer.send({ type: 'join', name: 'Observer', roomCode: room.roomCode });
      const observerWelcome = await waitForMessage(observer, message => message.type === 'welcome');
      if (observerWelcome.type !== 'welcome') throw new Error('Expected observer welcome');

      let intentBarrierSequence=0;
      async function barrierAfterIntents(sender:TestClient,receiver:TestClient,senderId:string,intents:ClientMessage[],label:string) {
        for(const intent of intents) await sender.send(intent);
        const marker=`intent-barrier-${label}-${++intentBarrierSequence}`;
        await sender.send({type:'chat',text:marker});
        const markerMessage=await waitForMessage(receiver,message=>message.type==='chat'&&message.id===senderId&&message.text===marker,MESSAGE_TIMEOUT_MS,`${label} intent barrier chat`);
        expect(markerMessage.type).toBe('chat');
        await waitForSnapshotVersion(receiver,receiver.snapshotVersion+1);
      }

      await host.send({ type: 'setMap', mapId: 'ashgrove-manor' });
      await Promise.all([
        waitForSnapshot(host, snapshot => snapshot.phase === 'lobby' && snapshot.mapId === 'ashgrove-manor' && snapshot.players.length === 3, MESSAGE_TIMEOUT_MS, 'host lobby snapshot after map change'),
        waitForSnapshot(human, snapshot => snapshot.phase === 'lobby' && snapshot.players.length === 3, MESSAGE_TIMEOUT_MS, 'human lobby snapshot after map change'),
        waitForSnapshot(observer, snapshot => snapshot.phase === 'lobby' && snapshot.players.length === 3, MESSAGE_TIMEOUT_MS, 'observer lobby snapshot after map change'),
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
      const lobbyChat = await waitForMessage(host, message => message.type === 'chat' && message.text === 'lobby chat remains available', MESSAGE_TIMEOUT_MS, 'lobby chat broadcast');
      expect(lobbyChat.type).toBe('chat');
      await host.send({ type: 'setSetting', key: 'humanHealth', value: 25 });
      await waitForSnapshot(host, snapshot => snapshot.phase === 'lobby' && snapshot.settings.humanHealth === 25, MESSAGE_TIMEOUT_MS, 'host setting update in lobby');

      await host.send({ type: 'startRound' });
      const activeRound = await waitForSnapshot(host, snapshot => snapshot.phase === 'playing' && snapshot.players.length === 3, MESSAGE_TIMEOUT_MS, 'round start');
      expect(activeRound.players.find(player => player.id === hostWelcome.id)?.role).toBe('entity');
      expect(activeRound.players.find(player => player.id === humanWelcome.id)?.role).toBe('human');
      expect(activeRound.players.find(player => player.id === observerWelcome.id)?.role).toBe('human');

      await host.send({ type: 'ability', ability: 'reveal' });
      const revealed = await waitForSnapshot(host, snapshot => (snapshot.players.find(player => player.id === hostWelcome.id)?.revealUntil ?? 0) > snapshot.serverTime, MESSAGE_TIMEOUT_MS, 'active entity reveal');
      expect(revealed.players.find(player => player.id === hostWelcome.id)?.revealUntil).toBeGreaterThan(revealed.serverTime);

      await observer.send({ type: 'interact', action: 'grab' });
      const activeGrab = await waitForSnapshot(host, snapshot => snapshot.players.find(player => player.id === observerWelcome.id)?.carrying === 'prop-11', MESSAGE_TIMEOUT_MS, 'active observer grab');
      expect(activeGrab.props.find(prop => prop.id === 'prop-11')?.carrierId).toBe(observerWelcome.id);

      const humanStartX = activeRound.players.find(player => player.id === humanWelcome.id)!.position.x;
      for (let index = 0; index < 3; index += 1) {
        await human.send({ type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.PI / 2 });
        await new Promise(resolve => setTimeout(resolve, SNAPSHOT_INTERVAL_MS));
      }
      const movedHuman = await waitForSnapshot(host, snapshot => (snapshot.players.find(player => player.id === humanWelcome.id)?.position.x ?? humanStartX) < humanStartX - 0.1, MESSAGE_TIMEOUT_MS, 'active human movement');
      expect(movedHuman.players.find(player => player.id === humanWelcome.id)?.position.x).toBeLessThan(humanStartX - 0.1);

      await human.send({ type: 'ability', ability: 'motion' });
      // Motion feedback is private to the detector's owner and never carries a position.
      const motionFeedback = await waitForMessage(human, message => message.type === 'event' && message.kind === 'motion', MESSAGE_TIMEOUT_MS, 'active motion-detector feedback');
      expect(motionFeedback.type).toBe('event');
      if (motionFeedback.type === 'event') expect(motionFeedback.position).toBeUndefined();

      for (let index = 0; index < 60; index += 1) {
        const latestPlayers=host.lastSnapshot?.players;
        const entityPosition=latestPlayers?.find(player => player.id === hostWelcome.id)?.position;
        const observerPosition=latestPlayers?.find(player => player.id === observerWelcome.id)?.position;
        if(!entityPosition||!observerPosition)throw new Error('Expected entity and observer positions during active round');
        const dx=observerPosition.x-entityPosition.x;
        const dz=observerPosition.z-entityPosition.z;
        if(Math.hypot(dx,observerPosition.y-entityPosition.y,dz)<=2.1)break;
        await host.send({ type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.atan2(-dx,-dz) });
        await new Promise(resolve => setTimeout(resolve, SNAPSHOT_INTERVAL_MS));
      }
      await host.send({ type: 'ability', ability: 'attack' });
      const incapacitated = await waitForMessage(host, message => message.type === 'event' && message.kind === 'incapacitated' && message.text.includes('Observer'), MESSAGE_TIMEOUT_MS, 'entity attack to incapacitate the prop-carrying observer');
      expect(incapacitated.type).toBe('event');
      const downSnapshot = await waitForSnapshot(host, snapshot => {
        const downed = snapshot.players.find(player => player.id === observerWelcome.id);
        const heldProp = snapshot.props.find(prop => prop.id === 'prop-11');
        return snapshot.phase === 'playing' && downed?.alive === false && downed.carrying === undefined && heldProp?.carrierId === undefined && heldProp?.position.y === 0;
      }, MESSAGE_TIMEOUT_MS, 'incapacitation and carried-prop release state');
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
      await stopServer(server);
    }
  }, 30_000);
});