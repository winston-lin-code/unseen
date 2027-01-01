import { expect, it } from 'vitest';
import type WebSocket from 'ws';
import type { ServerMessage } from '../shared/protocol';
import { HANG_GUARD_MS, Peer, player, startRound, startServer } from './support/live-server';

function throwsSeenBy(peer: Peer) {
  const inbox: Extract<ServerMessage, {type:'propThrow'}>[] = [];
  peer.socket.on('message', data => {
    const message: ServerMessage = JSON.parse(data.toString());
    if (message.type === 'propThrow') inbox.push(message);
  });
  return inbox;
}

it('broadcasts one authoritative launch on a fast grab and throw, and none on drop or empty hands', async () => {
  const server = await startServer('Prop launch server');
  const sockets: WebSocket[] = [];
  try {
    const { host, humans:[human], initial } = await startRound(server.url,sockets,'sandbox',1,{failOnError:true});
    const observer = throwsSeenBy(host), thrower = throwsSeenBy(human);
    const me = player(initial,human);
    const interact = (action:'grab'|'drop'|'throw') => human.send({type:'interact',action});
    const face = (yaw:number) => human.send({type:'input',forward:0,strafe:0,sprint:false,crouch:false,jump:false,yaw});

    // The first chair is within reach of the human spawn on the test range.
    face(0);
    interact('grab');
    await host.next('chair held',s=>player(s,human).carrying==='prop-1');
    interact('drop');
    interact('throw');
    const dropped = await host.settled(human);
    expect(player(dropped,human).carrying).toBeUndefined();
    expect(dropped.props.find(p=>p.id==='prop-1')?.position.y).toBe(0);
    expect(observer).toEqual([]);

    // No intervening snapshot. The launch must use the hand at the new yaw,
    // even if the prop's last replicated position is still on the floor.
    interact('grab');
    face(Math.PI/2);
    interact('throw');
    interact('throw');
    const after = await host.settled(human);
    await human.settled(human);
    expect(observer).toHaveLength(1);
    expect(observer[0]).toMatchObject({type:'propThrow',propId:'prop-1',byId:me.id,kind:'chair'});
    const {position,velocity} = observer[0];
    expect(position.x).toBeCloseTo(me.position.x-1.2);
    expect(position.y).toBeCloseTo(me.position.y+1.1);
    expect(position.z).toBeCloseTo(me.position.z);
    expect(velocity.x).toBeCloseTo(-7);
    expect(velocity.y).toBe(5);
    expect(velocity.z).toBeCloseTo(0);
    expect(thrower).toEqual(observer);
    expect(player(after,human).carrying).toBeUndefined();
    expect(host.events.filter(e=>e.kind==='propMove')).toHaveLength(1);

    // Disturb uses the nearest loose prop and has a different vertical impulse.
    host.send({type:'ability',ability:'disturb'});
    await human.settled(host);
    await host.settled(host);
    expect(observer).toHaveLength(2);
    expect(observer[1]).toMatchObject({
      type:'propThrow',propId:'prop-8',byId:player(initial,host).id,kind:'bottle',velocity:{y:3},
    });
    expect(thrower).toEqual(observer);
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.stop();
  }
}, HANG_GUARD_MS);
