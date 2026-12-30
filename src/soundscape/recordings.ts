/**
 * Real recordings (CC0, see recordings/CREDITS.md) that replace synthesised clips of the same name.
 * Built by tools/audio/import.html, already matched to the loudness of the clip they replace.
 */
import { SAMPLE_NAMES, type SampleName } from './samples';

const files = import.meta.glob<string>('./recordings/*.ogg', { eager: true, query: '?url&no-inline', import: 'default' });

export const RECORDINGS: ReadonlyMap<SampleName, readonly string[]> = (() => {
  const takes = new Map<SampleName, string[]>();
  for (const [path, url] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const name = /([A-Za-z]+)-\d+\.ogg$/.exec(path)?.[1] as SampleName | undefined;
    if (!name || !SAMPLE_NAMES.includes(name)) continue;
    takes.set(name, [...(takes.get(name) ?? []), url]);
  }
  return takes;
})();
