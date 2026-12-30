/**
 * What each great machine plays while it runs. Notes are [semitones from A4, beats, low note?].
 * Melodies are public domain: "Deck the Halls" (trad.), "The Blue Danube" (J. Strauss II, 1866) and
 * "Greensleeves" and "Good King Wenceslas" (trad.); the carousel waltz and the picture-palace band number were written for this game.
 */
import type { MapId } from '../../shared/protocol';
import type { SampleName } from './samples';

export type TuneNote = readonly [note: number, beats: number, low?: number];
export interface Tune { voice: Extract<SampleName, 'noteMusicBox' | 'noteOrgan' | 'noteBand' | 'noteChime' | 'chug'>; beat: number; gain: number; notes: readonly TuneNote[] }

const danube = (a: number, b: number, c: number, d: number, e: number): TuneNote[] => [[a, 1], [a, 1, a - 5], [b, 1], [c, 1], [c, 2, a], [d, 1], [d, 2], [e, 1], [e, 3, a]];

export const TUNES: Record<MapId, Tune> = {
  'starfall-galleria': { voice: 'noteMusicBox', beat: 0.42, gain: 0.3, notes: [[10, 1.5, -2], [8, 0.5], [7, 1], [5, 1], [3, 1, -9], [5, 1], [7, 1], [3, 1], [5, 0.5, -7], [7, 0.5], [8, 0.5], [5, 0.5], [7, 1.5, -9], [5, 0.5], [3, 1, -2], [2, 1], [3, 3, -9]] },
  'grand-aspen': { voice: 'noteBand', beat: 0.52, gain: 0.26, notes: [...danube(-7, -3, 0, 12, 9), ...danube(-7, -3, 0, 12, 10), ...danube(-8, -5, 2, 14, 10), ...danube(-8, -5, 2, 14, 9)] },
  'merriweather-pier': { voice: 'noteOrgan', beat: 0.27, gain: 0.26, notes: [[7, 2, -9], [8, 1], [7, 1, -2], [3, 1], [0, 1], [5, 2, -7], [7, 1], [5, 3, -4], [2, 2, -10], [3, 1], [2, 1, -2], [-1, 1], [-4, 1], [3, 3, -9], [-2, 3, -2], [7, 2, -9], [10, 1], [12, 1, -5], [10, 1], [8, 1], [7, 2, -7], [5, 1], [3, 3, -4], [5, 1, -10], [7, 1], [5, 1], [2, 1, -2], [3, 1], [-1, 1], [3, 6, -9]] },
  'hollow-lane': { voice: 'noteChime', beat: 0.4, gain: 0.28, notes: [[0, 1], [3, 2], [5, 1], [7, 1.5], [8, 0.5], [7, 1], [5, 2], [2, 1], [-2, 1.5], [0, 0.5], [2, 1], [3, 2], [0, 1], [0, 1.5], [-1, 0.5], [0, 1], [2, 2], [-1, 1], [-5, 3]] },
  'ashgrove-manor': { voice: 'chug', beat: 0.21, gain: 0.34, notes: [[0, 1], [-2, 1], [0, 1], [-1, 1], [0, 1], [-2, 1], [1, 1], [-2, 1]] },
  'sterling-house': { voice: 'noteBand', beat: 0.46, gain: 0.26, notes: [[3, 1, -9], [3, 1], [3, 1], [5, 1], [3, 1, -9], [3, 1], [-2, 2], [0, 1, -4], [-2, 1], [0, 1], [2, 1], [3, 2, -9], [3, 2], [10, 1, -9], [8, 1], [7, 1], [5, 1], [7, 1, -2], [5, 1], [3, 2], [0, 1, -4], [-2, 1], [0, 1], [2, 1], [3, 2, -9], [3, 2], [-2, 1, -9], [-2, 1], [0, 1], [2, 1], [3, 1, -9], [3, 1], [5, 2], [10, 1, -2], [8, 1], [7, 1], [5, 1], [3, 2, -9], [8, 2, -4], [3, 4, -9]] },
  // Written for this game: a slow band number for a film nobody is watching.
  'orpheum-theatre': { voice: 'noteBand', beat: 0.46, gain: 0.26, notes: [[3, 1.5, -9], [2, 0.5], [3, 1, -2], [7, 1], [5, 2, -4], [0, 2, -7], [2, 1.5, -10], [0, 0.5], [2, 1, -2], [5, 1], [3, 3, -9], [-2, 1], [0, 1.5, -4], [3, 0.5], [8, 1, -7], [7, 1], [5, 1.5, -10], [3, 0.5], [2, 2, -2], [3, 4, -9]] },
  'halcyon-ferry': { voice: 'chug', beat: 0.26, gain: 0.3, notes: [[-3, 1], [-5, 1], [-3, 1], [-4, 1], [-3, 1], [-5, 1]] },
  'research-facility': { voice: 'chug', beat: 0.16, gain: 0.3, notes: [[3, 1], [2, 1]] },
};
