/**
 * Loads the game's real shared/ modules for the Hunt balance tools, optionally with some tuning
 * constants replaced. Overrides are applied to a throwaway copy of shared/ in the OS temp folder, so
 * the pure rules that close over a constant see the new value and the working tree is never touched.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

export interface Game {
  features: typeof import('../../shared/features.js');
  wave3: typeof import('../../shared/wave3.js');
  wave3Rules: typeof import('../../shared/wave3Rules.js');
  gameRules: typeof import('../../shared/gameRules.js');
  mapRules: typeof import('../../shared/maps/mapRules.js');
  registry: typeof import('../../shared/maps/registry.js');
  roundMs: number;
}

/** `overrides`: exported constant name -> source text of its new value. HUNT_ROUND_MS (server/index.ts) also works. */
export async function loadGame(overrides: Record<string, string> = {}, layoutScale?: number): Promise<Game> {
  if (layoutScale !== undefined) process.env.UNSEEN_LAYOUT_SCALE = String(layoutScale);
  const dir = mkdtempSync(join(tmpdir(), 'unseen-hunt-'));
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(ROOT, 'shared'), join(dir, 'shared'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  const serverSource = readFileSync(join(ROOT, 'server/index.ts'), 'utf8');
  let roundMs = Number(/const HUNT_ROUND_MS\s*=\s*([\d_]+)/.exec(serverSource)![1].replaceAll('_', ''));
  const pending = new Map(Object.entries(overrides));
  if (pending.has('HUNT_ROUND_MS')) { roundMs = Number(pending.get('HUNT_ROUND_MS')); pending.delete('HUNT_ROUND_MS'); }
  for (const name of readdirSync(join(dir, 'shared')).filter(f => f.endsWith('.ts'))) {
    const file = join(dir, 'shared', name);
    const before = readFileSync(file, 'utf8');
    let text = before;
    for (const [key, value] of [...pending]) {
      const next = text.replace(new RegExp(`(export const ${key}(?::[^=]+)?\\s*=\\s*)[^;]+;`), `$1${value};`);
      if (next !== text || new RegExp(`export const ${key}\\b`).test(text)) { text = next; pending.delete(key); }
    }
    if (text !== before) writeFileSync(file, text);
  }
  if (pending.size) throw new Error(`Unknown constant(s): ${[...pending.keys()].join(', ')}`);
  const load = (path: string) => import(pathToFileURL(join(dir, 'shared', path)).href);
  const [features, wave3, wave3Rules, gameRules, mapRules, registry] = await Promise.all(
    ['features.ts', 'wave3.ts', 'wave3Rules.ts', 'gameRules.ts', 'maps/mapRules.ts', 'maps/registry.ts'].map(load));
  return { features, wave3, wave3Rules, gameRules, mapRules, registry, roundMs };
}
