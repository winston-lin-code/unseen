import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

let server: ChildProcess;
let base: string;

beforeAll(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    let out = '';
    server.once('exit', code => reject(new Error(`server exited ${code}: ${out}`)));
    server.stdout!.on('data', c => { out += c; const m = out.match(/Listening on http:\/\/127\.0\.0\.1:(\d+)\r?\n/); if (m) { base = `ws://127.0.0.1:${m[1]}/ws`; resolve(); } });
  });
}, 15_000);
afterAll(() => { server?.kill(); });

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
    const plain = await tickSnapshot(base, false);
    const packed = await tickSnapshot(`${base}?z=1`, true);
    expect(plain.binary).toBe(false);
    expect(packed.binary).toBe(true);
    expect(JSON.parse(packed.text).snapshot.mapId).toBe(JSON.parse(plain.text).snapshot.mapId);
    expect(packed.size).toBeLessThan(packed.text.length / 2);
  });
});
