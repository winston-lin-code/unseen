import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { HANG_GUARD_MS, startServer, type LiveServer } from './support/live-server.js';

let server: LiveServer | undefined;
beforeAll(async () => { server = await startServer('Compression server'); }, HANG_GUARD_MS);
afterAll(() => server?.stop());

// The join reply may be plain text; the 20 Hz tick snapshots are the ones that matter for bandwidth.
function tickSnapshot(url: string, wantBinary: boolean) {
  return new Promise<{ binary: boolean; text: string; size: number }>((resolve, reject) => {
    let seen = 0;
    const ws = new WebSocket(url, { perMessageDeflate: false });
    ws.on('error', reject);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'create', name: 'Z' })));
    ws.on('message', (data, isBinary) => {
      const buf = data as Buffer;
      const text = isBinary ? inflateRawSync(buf).toString('utf8') : buf.toString('utf8');
      if (JSON.parse(text).type !== 'snapshot' || (wantBinary && !isBinary) || ++seen < 3) return;
      ws.close();
      resolve({ binary: isBinary, text, size: buf.length });
    });
  });
}

describe('snapshot compression (?z=1)', () => {
  it('sends raw-DEFLATE binary snapshots only to clients that ask, with identical JSON inside', async () => {
    const plain = await tickSnapshot(server!.url, false);
    const packed = await tickSnapshot(`${server!.url}?z=1`, true);
    expect(plain.binary).toBe(false);
    expect(packed.binary).toBe(true);
    expect(JSON.parse(packed.text).snapshot.mapId).toBe(JSON.parse(plain.text).snapshot.mapId);
    expect(packed.size).toBeLessThan(packed.text.length / 2);
  }, HANG_GUARD_MS);
});
