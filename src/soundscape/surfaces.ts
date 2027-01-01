/**
 * One voice per surface. A step, a landing or a claw is always a single recording; what changes with
 * the floor is which recording, its speed and the filters it passes through, never a second sound.
 */
import type { Footing } from './mapAcoustics';
import type { SampleName } from './samples';

/** One filter stage: what, where (Hz), how narrow, how much (dB, for shelves and peaks). */
export type Filter = readonly [type: 'lowpass' | 'highpass' | 'peaking' | 'lowshelf' | 'highshelf', hz: number, q?: number, db?: number];
export interface SurfaceVoice {
  clip: SampleName;
  rate: number;
  gain: number;
  filters: readonly Filter[];
}

/** Shoes. Gains even out the loudness, so no floor is a better or worse place to sneak. */
export const SHOES: Record<Footing, SurfaceVoice> = {
  asphalt: { clip: 'stepConcrete', rate: 0.95, gain: 0.86, filters: [['lowshelf', 130, undefined, -8], ['peaking', 900, 0.8, 8], ['lowpass', 4200]] },
  concrete: { clip: 'stepConcrete', rate: 1.1, gain: 0.98, filters: [['lowshelf', 130, undefined, -4], ['peaking', 1900, 0.9, 12]] },
  stone: { clip: 'stepStone', rate: 0.94, gain: 0.62, filters: [['lowpass', 6000]] },
  tile: { clip: 'stepStone', rate: 1.15, gain: 0.54, filters: [['highshelf', 2400, undefined, 6]] },
  glass: { clip: 'stepStone', rate: 1.3, gain: 0.5, filters: [['highshelf', 3000, undefined, 7]] },
  // A hollow floor: the boards answer low and the heel knocks above it.
  wood: { clip: 'stepWood', rate: 1.05, gain: 0.72, filters: [['lowshelf', 140, undefined, -7], ['peaking', 430, 1, 12], ['peaking', 1250, 1.2, 9]] },
  metal: { clip: 'stepMetal', rate: 1, gain: 0.58, filters: [] },
  grass: { clip: 'stepGrass', rate: 1, gain: 0.67, filters: [['lowshelf', 220, undefined, -5], ['highshelf', 2600, undefined, 8]] },
  gravel: { clip: 'stepCrunch', rate: 1, gain: 0.85, filters: [] },
  chips: { clip: 'stepCrunch', rate: 0.74, gain: 1.05, filters: [['lowpass', 2000]] },
  earth: { clip: 'stepGrass', rate: 0.78, gain: 0.8, filters: [['lowpass', 1300]] },
  snow: { clip: 'stepGrass', rate: 0.6, gain: 0.6, filters: [['highpass', 200], ['highshelf', 1500, undefined, 9], ['lowpass', 3600]] },
  carpet: { clip: 'stepCarpet', rate: 0.94, gain: 0.75, filters: [['lowpass', 1500]] },
};

/** The Unseen on its feet: always the same soft pad, coloured by what it treads on. */
export const PADS: Record<Footing, Omit<SurfaceVoice, 'clip'>> = {
  asphalt: { rate: 1, gain: 1, filters: [] },
  concrete: { rate: 1.06, gain: 0.86, filters: [['peaking', 1500, 1, 4]] },
  stone: { rate: 1.06, gain: 0.86, filters: [['peaking', 1500, 1, 4]] },
  // Claws tick on anything hard and smooth.
  tile: { rate: 1.14, gain: 0.9, filters: [['highshelf', 2000, undefined, 9]] },
  glass: { rate: 1.2, gain: 0.85, filters: [['highshelf', 2400, undefined, 10]] },
  wood: { rate: 0.94, gain: 0.68, filters: [['peaking', 340, 1.2, 7]] },
  metal: { rate: 1.05, gain: 0.8, filters: [['peaking', 760, 9, 13], ['peaking', 1690, 11, 11]] },
  grass: { rate: 0.94, gain: 1, filters: [['lowshelf', 200, undefined, -4], ['highshelf', 2600, undefined, 7]] },
  gravel: { rate: 1, gain: 0.95, filters: [['highshelf', 1800, undefined, 8]] },
  chips: { rate: 0.9, gain: 1, filters: [['lowpass', 1800]] },
  earth: { rate: 0.88, gain: 0.95, filters: [['lowpass', 1100]] },
  snow: { rate: 0.9, gain: 1, filters: [['lowpass', 1600]] },
  carpet: { rate: 0.9, gain: 0.94, filters: [['lowpass', 900]] },
};

/** Claws finding a hold, by what they sink into. */
export const CLAWS: Record<Footing, Omit<SurfaceVoice, 'clip'>> = {
  asphalt: { rate: 0.95, gain: 1, filters: [['lowpass', 5000]] },
  concrete: { rate: 1.04, gain: 1, filters: [['highpass', 220]] },
  stone: { rate: 1, gain: 1, filters: [['peaking', 700, 1, 3], ['lowpass', 5600]] },
  tile: { rate: 1.22, gain: 0.85, filters: [['highshelf', 3200, undefined, 5]] },
  glass: { rate: 1.38, gain: 0.7, filters: [['highpass', 900], ['peaking', 3800, 3, 7]] },
  // Splintering: lower, drier, with the board behind it.
  wood: { rate: 0.82, gain: 1.05, filters: [['peaking', 420, 1.4, 9], ['lowpass', 3600]] },
  metal: { rate: 1.16, gain: 0.7, filters: [['peaking', 1180, 12, 14], ['peaking', 2740, 14, 13]] },
  grass: { rate: 0.8, gain: 0.95, filters: [['lowpass', 2400]] },
  gravel: { rate: 0.9, gain: 1, filters: [] },
  chips: { rate: 0.8, gain: 1, filters: [['lowpass', 2200]] },
  earth: { rate: 0.75, gain: 1, filters: [['lowpass', 1500]] },
  snow: { rate: 0.8, gain: 1, filters: [['lowpass', 2600]] },
  carpet: { rate: 0.8, gain: 0.95, filters: [['lowpass', 1800]] },
};
