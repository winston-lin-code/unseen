/**
 * The game's sound library, synthesised from scratch (no recordings, no licences). Each recipe layers
 * what the real event does: a shoe is a heel and grit; a gun is a crack, a body, a mechanism;
 * a door is friction ringing a plank. Several seeds per recipe keep repeats from sounding cloned.
 */
import type { SoundPlace } from '../../shared/maps/registry';
import { Clip, drift, filterInPlace, seededRng, type Contour } from './dsp';

/** Rendering above this rate costs memory without being audible for these sounds. */
export const SAMPLE_RATE_MAX = 32000;

interface Recipe { seconds: number; variants: number; build: (c: Clip, variant: number) => void }

const WOOD = [[112, 0.06, 1], [187, 0.05, 0.8], [318, 0.035, 0.55], [540, 0.02, 0.3], [910, 0.012, 0.15]] as const;
const STEEL = [[212, 0.35, 0.7], [437, 0.3, 1], [791, 0.24, 0.8], [1370, 0.16, 0.6], [2213, 0.1, 0.45], [3390, 0.06, 0.3], [5120, 0.03, 0.2]] as const;
const LATCH = [[1850, 0.012, 1], [2940, 0.01, 0.8], [4310, 0.008, 0.6], [6870, 0.005, 0.4]] as const;

/** One footfall, one sound: a second strike for the toe is heard as an extra noise on top of the step. */
function step(c: Clip, thump: number, heel: (at: number, level: number) => void) {
  c.tone({ dur: 0.12, gain: thump, freq: [[0, 105 * c.between(0.92, 1.08)], [1, 52]], attack: 0.003, tau: 0.026 });
  heel(0, 1);
}

function latch(c: Clip, at: number, gain: number, pitch = 1) {
  c.strike(at, gain, LATCH.map(([f, t, l]) => [f * pitch, t, l] as const), 0.06);
  c.noise({ at, dur: 0.03, gain: gain * 0.8, freq: 3200 * pitch, q: 0.8, attack: 0.0004, tau: 0.005 });
}

function whoosh(c: Clip, at: number, dur: number, gain: number, freq: Contour, q = 1.3) {
  c.noise({ at, dur, gain, freq, q });
}

function gun(c: Clip, crack: number, body: number, bodyHz: number, thump: Contour, thumpTau: number, tail: number) {
  c.noise({ dur: 0.03, gain: 1.1, kind: 'high', freq: 1400, attack: 0.0002, tau: crack });
  c.noise({ dur: body * 7, gain: 1, kind: 'low', freq: [[0, bodyHz], [1, bodyHz * 0.25]], attack: 0.0005, tau: body });
  c.tone({ dur: thumpTau * 6, gain: 1, freq: thump, attack: 0.001, tau: thumpTau });
  c.drive(3.2);
  c.noise({ at: 0.012, dur: tail * 5, gain: 0.3, kind: 'low', freq: [[0, 2600], [0.4, 900], [1, 260]], attack: 0.01, tau: tail });
}

/** Deep impact with an audible upper body, so laptop speakers still get a hit. */
function boom(c: Clip, at: number, gain: number, tau: number, from = 78, to = 27) {
  c.tone({ at, dur: tau * 5, gain, freq: [[0, from], [0.12, (from + to) / 2], [1, to]], attack: 0.004, tau });
  c.tone({ at, dur: tau * 2, gain: gain * 0.3, freq: [[0, from * 2.1], [1, to * 2]], shape: 'triangle', attack: 0.003, tau: tau * 0.3 });
  c.noise({ at, dur: tau * 2.5, gain: gain * 0.7, kind: 'low', freq: [[0, 420], [1, 90]], attack: 0.002, tau: tau * 0.4 });
}

function choir(c: Clip, notes: readonly number[], dur: number, attack: number, bright = 1) {
  for (const note of notes) {
    for (let k = 0; k < 2; k++) {
      const pitch = note * (1 + (c.rng() - 0.5) * 0.012);
      c.voice({
        dur, gain: 0.5 / Math.sqrt(notes.length), pitch, rough: 0.02, breath: 0.12, vibrato: 0.006 + 0.005 * c.rng(),
        formants: [[620, 4, 1], [1080, 6, 0.6], [2650, 7, 0.22 * bright]], level: [[0, 0], [attack, 1], [0.6, 0.8], [1, 0]],
      });
    }
  }
}

function bellModes(f: number, tau: number) {
  return [[0.5, 1, 0.55], [0.502, 0.95, 0.35], [1, 0.7, 1], [1.004, 0.66, 0.5], [1.183, 0.55, 0.65], [1.506, 0.4, 0.4], [2, 0.36, 0.65], [2.514, 0.22, 0.3], [2.662, 0.2, 0.28], [3.011, 0.16, 0.25], [4.166, 0.09, 0.2], [5.433, 0.05, 0.14]]
    .map(([r, t, l]) => [f * r, tau * t, l] as const);
}

const RECIPES = {
  // --- Footsteps -------------------------------------------------------------------------------
  stepConcrete: { seconds: 0.26, variants: 5, build: (c) => step(c, 0.7, (at, l) => {
    c.noise({ at, dur: 0.06, gain: 0.9 * l, kind: 'low', freq: 1500 * c.between(0.8, 1.2), attack: 0.0015, tau: 0.009 });
    c.strike(at, 0.16 * l, [[760, 0.008, 1], [1430, 0.006, 0.7]]);
    c.grains(at + 0.01, 0.09, 7, 0.22 * l, 2200, 5200, 0.0025);
  }) },
  stepStone: { seconds: 0.28, variants: 5, build: (c) => step(c, 0.5, (at, l) => {
    c.noise({ at, dur: 0.05, gain: 0.7 * l, kind: 'low', freq: 2600, attack: 0.0008, tau: 0.006 });
    c.strike(at, 0.4 * l, [[980, 0.011, 1], [1760, 0.009, 0.8], [2890, 0.006, 0.5]], 0.07);
    c.grains(at + 0.015, 0.07, 4, 0.14 * l, 3000, 6500, 0.002);
  }) },
  stepWood: { seconds: 0.3, variants: 6, build: (c) => {
    step(c, 0.55, (at, l) => {
      c.strike(at, 0.8 * l, WOOD, 0.09);
      c.noise({ at, dur: 0.05, gain: 0.45 * l, kind: 'low', freq: 1700, attack: 0.001, tau: 0.007 });
    });
  } },
  stepGrass: { seconds: 0.32, variants: 5, build: (c) => step(c, 0.32, (at, l) => {
    c.noise({ at, dur: 0.12, gain: 0.35 * l, freq: 2600, q: 0.5, attack: 0.012, tau: 0.028 });
    c.grains(at, 0.13, 26, 0.75 * l, 2400, 8200, 0.003, (u) => Math.sin(Math.PI * Math.min(1, u * 1.5 + 0.1)));
  }) },
  stepGravel: { seconds: 0.3, variants: 5, build: (c) => step(c, 0.55, (at, l) => {
    c.noise({ at, dur: 0.06, gain: 0.55 * l, kind: 'low', freq: 1300, attack: 0.002, tau: 0.011 });
    c.grains(at, 0.1, 18, 0.8 * l, 1500, 5200, 0.003);
  }) },
  // One short, soft footfall. A longer, deeper boom reads as a second sound on top of the step.
  stepEntity: { seconds: 0.16, variants: 5, build: (c) => {
    c.tone({ dur: 0.1, gain: 0.7, freq: [[0, 130], [1, 80]], attack: 0.003, tau: 0.018 });
    c.noise({ dur: 0.1, gain: 1, kind: 'low', freq: [[0, 900], [1, 300]], attack: 0.003, tau: 0.018 });
  } },

  // --- The Unseen ------------------------------------------------------------------------------
  attack: { seconds: 0.72, variants: 4, build: (c) => {
    whoosh(c, 0, 0.26, 1.5, [[0, 500], [0.55, 2900], [1, 900]], 1.1);
    c.voice({ at: 0.03, dur: 0.6, gain: 2.4, pitch: [[0, 118 * c.between(0.9, 1.12)], [0.3, 150], [1, 62]], rough: 0.75, breath: 0.35,
      formants: [[[[0, 420], [0.3, 820], [1, 380]], 3.5, 1], [[[0, 1100], [0.3, 1650], [1, 900]], 5, 0.75], [2700, 5, 0.4]], level: [[0, 0], [0.08, 1], [0.45, 0.7], [1, 0]] });
    c.drive(2);
  } },
  screech: { seconds: 0.95, variants: 3, build: (c) => {
    const k = c.between(0.92, 1.1);
    c.voice({ dur: 0.9, gain: 2, pitch: [[0, 260 * k], [0.18, 640 * k], [0.5, 560 * k], [1, 210 * k]], rough: 0.65, breath: 0.5,
      formants: [[[[0, 700], [0.25, 1250], [1, 650]], 3, 1], [[[0, 1900], [0.3, 2700], [1, 1700]], 5, 0.9], [3900, 6, 0.5]], level: [[0, 0], [0.06, 1], [0.6, 0.65], [1, 0]] });
    c.noise({ dur: 0.5, gain: 0.5, freq: [[0, 1200], [0.3, 4200], [1, 1800]], q: 1.2, attack: 0.02, tau: 0.16 });
    c.drive(2.2);
  } },
  shriek: { seconds: 1.9, variants: 2, build: (c) => {
    for (const [ratio, gain] of [[1, 2], [1.19, 1.1]] as const) {
      c.voice({ dur: 1.7, gain, pitch: [[0, 480 * ratio], [0.12, 1080 * ratio], [0.5, 930 * ratio], [1, 330 * ratio]], rough: 0.5, breath: 0.4, vibrato: 0.03,
        formants: [[1500, 3, 1], [[[0, 2400], [0.3, 3200], [1, 2000]], 5, 1], [4700, 6, 0.45]], level: [[0, 0], [0.04, 1], [0.55, 0.7], [1, 0]] });
    }
    c.noise({ dur: 1.1, gain: 0.7, freq: [[0, 4800], [1, 1100]], q: 1, attack: 0.01, tau: 0.35 });
    c.drive(2.4);
    boom(c, 0, 0.7, 0.35);
  } },
  wail: { seconds: 3.7, variants: 1, build: (c) => {
    for (const [ratio, gain] of [[1, 2], [1.06, 1.2], [0.5, 1]] as const) {
      c.voice({ dur: 3.5, gain, pitch: [[0, 300 * ratio], [0.14, 610 * ratio], [0.4, 520 * ratio], [1, 95 * ratio]], rough: 0.3, breath: 0.35, vibrato: 0.022,
        formants: [[[[0, 500], [0.2, 900], [1, 380]], 3, 1], [[[0, 1100], [0.2, 1600], [1, 800]], 5, 0.8], [2800, 6, 0.35]], level: [[0, 0], [0.08, 1], [0.6, 0.7], [1, 0]] });
    }
    c.drive(1.8);
    boom(c, 0.02, 0.5, 0.7, 70, 24);
  } },
  growl: { seconds: 2.1, variants: 3, build: (c) => {
    c.voice({ dur: 2, gain: 2, pitch: [[0, 38], [0.4, 52 * c.between(0.9, 1.15)], [1, 34]], rough: 0.8, breath: 0.5,
      formants: [[[[0, 260], [0.5, 440], [1, 240]], 3, 1], [900, 4, 0.5], [2200, 5, 0.18]], level: [[0, 0], [0.25, 1], [0.6, 0.8], [1, 0]] });
    c.drive(1.6);
  } },
  whisper: { seconds: 1.8, variants: 5, build: (c) => {
    // Unvoiced syllables: almost words, never words.
    let at = 0.03;
    const vowels = [[310, 2200], [650, 1150], [480, 1850], [350, 900], [740, 1450]];
    while (at < 1.4) {
      const v = vowels[Math.floor(c.rng() * vowels.length)], w = vowels[Math.floor(c.rng() * vowels.length)];
      const dur = c.between(0.13, 0.3), level = c.between(0.5, 1);
      if (c.rng() < 0.6) c.noise({ at, dur: 0.09, gain: 0.5 * level, freq: c.between(4200, 7200), q: 1.6 });
      c.voice({ at: at + 0.05, dur, gain: 1.7 * level, pitch: 90, rough: 0, breath: 7,
        formants: [[[[0, v[0]], [1, w[0]]], 5, 1], [[[0, v[1]], [1, w[1]]], 8, 0.9], [3300, 6, 0.4]], level: [[0, 0], [0.3, 1], [1, 0]] });
      at += dur + c.between(0.02, 0.14);
    }
  } },
  pounceLand: { seconds: 0.8, variants: 3, build: (c) => {
    boom(c, 0, 1, 0.09, 105, 36);
    c.noise({ dur: 0.12, gain: 0.8, kind: 'low', freq: 1400, attack: 0.001, tau: 0.016 });
    c.drive(2);
    c.grains(0.05, 0.5, 26, 0.25, 900, 4200, 0.004);
  } },
  claws: { seconds: 0.85, variants: 3, build: (c) => {
    for (let i = 0; i < 4; i++) {
      const at = i * c.between(0.02, 0.05);
      c.creak(at, c.between(0.3, 0.45), 0.2, [[0, 160], [0.5, 240 + i * 30], [1, 110]], [[1700 + i * 260, 5, 1], [3300 + i * 330, 7, 0.8], [5400, 6, 0.4]], 0.5);
      c.noise({ at, dur: 0.05, gain: 0.5, freq: 2600, q: 1, attack: 0.0006, tau: 0.008 });
    }
    c.grains(0.25, 0.55, 30, 0.16, 2600, 7000, 0.003);
  } },
  feed: { seconds: 1.5, variants: 2, build: (c) => {
    for (const at of [0, 0.3, 0.52, 0.95]) {
      c.noise({ at, dur: 0.26, gain: 0.9, freq: [[0, 380], [0.5, 1250 * c.between(0.8, 1.2)], [1, 420]], q: 4, attack: 0.02, tau: 0.06 });
      c.grains(at + 0.03, 0.18, 8, 0.4, 500, 1800, 0.008);
      c.tone({ at, dur: 0.14, gain: 0.5, freq: [[0, 90], [1, 48]], tau: 0.04 });
    }
    c.voice({ at: 0.1, dur: 1.3, gain: 0.7, pitch: 42, rough: 0.8, breath: 0.5, formants: [[300, 3, 1], [820, 4, 0.4]], level: [[0, 0], [0.3, 1], [1, 0]] });
  } },

  // --- Bodies ----------------------------------------------------------------------------------
  hit: { seconds: 0.5, variants: 4, build: (c) => {
    c.tone({ dur: 0.24, gain: 1, freq: [[0, 165], [1, 42]], attack: 0.0015, tau: 0.045 });
    c.noise({ dur: 0.1, gain: 1, kind: 'low', freq: 2100, attack: 0.0006, tau: 0.012 });
    c.drive(2.4);
    c.creak(0.015, 0.2, 0.3, [[0, 210], [1, 90]], [[1300, 3, 1], [2500, 4, 0.7]], 0.6);
    c.grains(0.03, 0.22, 9, 0.25, 600, 2100, 0.007);
  } },
  bodyFall: { seconds: 1, variants: 2, build: (c) => {
    for (const [at, g] of [[0, 0.6], [0.16, 1], [0.27, 0.45]] as const) {
      c.tone({ at, dur: 0.24, gain: g, freq: [[0, 110], [1, 40]], tau: 0.05 });
      c.noise({ at, dur: 0.12, gain: g * 0.8, kind: 'low', freq: 850, attack: 0.003, tau: 0.024 });
    }
    whoosh(c, 0.02, 0.5, 0.3, [[0, 1400], [1, 600]], 0.7);
  } },
  /** Hurt, mouth half shut: a hard start on the breath, then the voice drops. */
  grunt: { seconds: 0.6, variants: 5, build: (c) => {
    const k = c.between(0.92, 1.08);
    c.voice({ dur: 0.46, gain: 1.6, pitch: [[0, 128 * k], [0.18, 186 * k], [1, 98 * k]], rough: 0.4, breath: 0.55,
      formants: [[[[0, 700], [1, 470]], 4, 1], [1120, 5, 0.7], [2500, 6, 0.35]], level: [[0, 0], [0.06, 1], [0.35, 0.6], [1, 0]] });
    c.drive(2.4);
  } },
  /** Down on the floor: long, low, through the teeth. */
  moan: { seconds: 1.6, variants: 3, build: (c) => {
    const k = c.between(0.93, 1.07);
    c.voice({ dur: 1.45, gain: 1.3, pitch: [[0, 118 * k], [0.25, 146 * k], [0.7, 122 * k], [1, 86 * k]], rough: 0.22, breath: 1.1, vibrato: 0.02,
      formants: [[[[0, 420], [0.4, 610], [1, 400]], 4, 1], [980, 5, 0.6], [2400, 6, 0.25]], level: [[0, 0], [0.15, 0.9], [0.45, 1], [1, 0]] });
  } },
  /** The Unseen, hurt: an animal bark torn across a second voice. */
  beastHurt: { seconds: 0.9, variants: 4, build: (c) => {
    const k = c.between(0.9, 1.12);
    c.voice({ dur: 0.75, gain: 1.8, pitch: [[0, 210 * k], [0.12, 330 * k], [1, 74 * k]], rough: 0.8, breath: 1.2,
      formants: [[[[0, 900], [1, 420]], 3, 1], [1700, 4, 0.7], [3100, 5, 0.4]], level: [[0, 0], [0.04, 1], [0.4, 0.55], [1, 0]] });
    c.voice({ dur: 0.7, gain: 1, pitch: [[0, 62 * k], [1, 38 * k]], rough: 0.9, breath: 0.5, formants: [[320, 3, 1], [900, 4, 0.4]], level: [[0, 0], [0.1, 1], [1, 0]] });
    c.drive(1.8);
  } },
  /** Your blow went in: a short wet smack, bright enough to cut through your own gunfire. */
  flesh: { seconds: 0.3, variants: 4, build: (c) => {
    c.noise({ dur: 0.06, gain: 1, freq: 1500 * c.between(0.85, 1.15), q: 0.7, attack: 0.0006, tau: 0.012 });
    c.tone({ dur: 0.14, gain: 0.9, freq: [[0, 230], [1, 80]], attack: 0.001, tau: 0.03 });
    c.drive(2);
    c.grains(0.012, 0.16, 14, 0.5, 900, 3200, 0.006);
  } },
  gasp: { seconds: 0.75, variants: 3, build: (c) => {
    c.voice({ dur: 0.6, gain: 1.4, pitch: [[0, 210], [1, 150]], rough: 0.2, breath: 5, formants: [[720, 4, 1], [1350, 6, 0.8], [2900, 6, 0.6]], level: [[0, 0], [0.25, 1], [0.5, 0.4], [1, 0]] });
  } },
  breath: { seconds: 1.7, variants: 4, build: (c) => {
    const k = c.between(0.9, 1.1);
    c.voice({ dur: 0.62, gain: 1, pitch: 120, rough: 0, breath: 6, formants: [[850 * k, 3, 0.7], [1900 * k, 4, 1], [3400, 5, 0.5]], level: [[0, 0], [0.6, 0.8], [1, 0]] });
    c.voice({ at: 0.78, dur: 0.85, gain: 1.1, pitch: 105, rough: 0.1, breath: 6, formants: [[560 * k, 3, 1], [1250 * k, 4, 0.6], [2500, 5, 0.25]], level: [[0, 0], [0.14, 1], [0.5, 0.45], [1, 0]] });
  } },
  heart: { seconds: 0.4, variants: 2, build: (c) => {
    c.tone({ dur: 0.3, gain: 1, freq: [[0, 84], [0.3, 52], [1, 36]], attack: 0.006, tau: 0.055 });
    c.tone({ dur: 0.12, gain: 0.35, freq: [[0, 170], [1, 90]], attack: 0.004, tau: 0.02 });
    c.noise({ dur: 0.09, gain: 0.5, kind: 'low', freq: 240, attack: 0.004, tau: 0.02 });
  } },

  // --- Weapons ---------------------------------------------------------------------------------
  rifle: { seconds: 0.8, variants: 4, build: (c) => { gun(c, 0.0035, 0.024, 3400 * c.between(0.92, 1.08), [[0, 190], [0.25, 82], [1, 42]], 0.045, 0.12); latch(c, 0.055, 0.1, 0.9); } },
  shotgun: { seconds: 1.15, variants: 3, build: (c) => gun(c, 0.005, 0.055, 2300 * c.between(0.92, 1.08), [[0, 135], [0.25, 58], [1, 30]], 0.1, 0.2) },
  pistol: { seconds: 0.6, variants: 3, build: (c) => { gun(c, 0.003, 0.015, 4300 * c.between(0.92, 1.08), [[0, 260], [0.3, 120], [1, 62]], 0.026, 0.08); latch(c, 0.04, 0.12, 1.25); } },
  shotFar: { seconds: 2.2, variants: 3, build: (c) => {
    // The report, then the same report coming back off everything else out there.
    for (const [at, g, f] of [[0, 1, 900], [0.13, 0.42, 620], [0.29, 0.34, 480], [0.52, 0.2, 380], [0.8, 0.12, 320]] as const) {
      c.noise({ at: at * c.between(0.9, 1.1), dur: 0.5, gain: g, kind: 'low', freq: [[0, f], [1, f * 0.35]], attack: 0.004 + at * 0.03, tau: 0.05 + at * 0.12 });
    }
    c.tone({ dur: 0.5, gain: 0.6, freq: [[0, 90], [1, 38]], attack: 0.004, tau: 0.08 });
    c.noise({ at: 0.05, dur: 2, gain: 0.22, kind: 'low', freq: [[0, 600], [1, 140]], attack: 0.05, tau: 0.5 });
  } },
  magOut: { seconds: 0.3, variants: 2, build: (c) => { latch(c, 0, 0.6, 0.9); whoosh(c, 0.03, 0.14, 0.4, [[0, 1500], [1, 2600]], 1.5); c.strike(0.15, 0.4, [[520, 0.02, 1], [1240, 0.015, 0.7]]); } },
  magIn: { seconds: 0.3, variants: 2, build: (c) => { whoosh(c, 0, 0.08, 0.3, 2200, 1.5); c.strike(0.07, 0.9, [[310, 0.03, 1], [690, 0.025, 0.8], [1480, 0.015, 0.7]]); latch(c, 0.085, 0.7); } },
  bolt: { seconds: 0.32, variants: 3, build: (c) => { latch(c, 0, 0.5, 0.8); whoosh(c, 0.015, 0.08, 0.35, [[0, 1800], [1, 3200]], 2); c.strike(0.1, 0.9, [[440, 0.03, 1], [930, 0.025, 0.8], [1910, 0.018, 0.7]]); latch(c, 0.1, 0.9, 1.1); } },
  shell: { seconds: 0.2, variants: 4, build: (c) => { latch(c, 0, 0.5, 1.3); c.strike(0.03, 0.7, [[620, 0.02, 1], [1380, 0.012, 0.6]]); } },
  pump: { seconds: 0.5, variants: 2, build: (c) => {
    for (const [at, k] of [[0, 1], [0.19, 0.85]] as const) { whoosh(c, at, 0.1, 0.4, [[0, 1100], [1, 2400]], 1.4); c.strike(at + 0.085, 0.9, [[290, 0.035, 1], [640 * k, 0.03, 0.8], [1530 * k, 0.018, 0.7]]); latch(c, at + 0.085, 0.8, k); }
  } },
  click: { seconds: 0.12, variants: 3, build: (c) => { latch(c, 0, 0.8, 1.15); latch(c, 0.022, 0.4, 1.4); } },
  cloth: { seconds: 0.4, variants: 3, build: (c) => { whoosh(c, 0, 0.2, 0.8, [[0, 900], [1, 2100]], 0.6); whoosh(c, 0.12, 0.22, 0.5, [[0, 1700], [1, 800]], 0.6); c.grains(0, 0.32, 14, 0.2, 1500, 4800, 0.004); } },

  // --- Objects ---------------------------------------------------------------------------------
  thudWood: { seconds: 0.55, variants: 4, build: (c) => {
    c.strike(0, 1, [[92, 0.09, 1], [163, 0.075, 0.9], [271, 0.05, 0.6], [455, 0.03, 0.4], [820, 0.018, 0.25]], 0.08);
    c.noise({ dur: 0.08, gain: 0.7, kind: 'low', freq: 1600, attack: 0.0008, tau: 0.01 });
    c.strike(c.between(0.09, 0.14), 0.3, WOOD, 0.12);
  } },
  clatter: { seconds: 0.85, variants: 4, build: (c) => {
    let at = 0, gap = c.between(0.12, 0.17), g = 1;
    for (let i = 0; i < 6; i++) { c.strike(at, g, WOOD.map(([f, t, l]) => [f * 1.9, t * 0.7, l] as const), 0.16); c.noise({ at, dur: 0.04, gain: g * 0.5, kind: 'low', freq: 2600, attack: 0.0006, tau: 0.006 }); at += gap; gap *= 0.72; g *= 0.66; }
  } },
  clang: { seconds: 1.5, variants: 4, build: (c) => {
    c.strike(0, 1, STEEL, 0.06);
    c.noise({ dur: 0.05, gain: 0.8, freq: 2400, q: 0.6, attack: 0.0005, tau: 0.007 });
    c.tone({ dur: 0.16, gain: 0.7, freq: [[0, 130], [1, 60]], tau: 0.03 });
    c.strike(c.between(0.1, 0.17), 0.35, STEEL, 0.1);
  } },
  glass: { seconds: 1.1, variants: 4, build: (c) => {
    c.noise({ dur: 0.12, gain: 0.9, kind: 'high', freq: 3000, attack: 0.0004, tau: 0.014 });
    c.strike(0, 0.7, [[1900, 0.02, 1], [3200, 0.02, 0.8], [5100, 0.015, 0.6]], 0.1);
    for (let i = 0; i < 26; i++) { const u = c.rng(); c.strike(0.02 + u * u * 0.8, 0.4 * (1 - u) * c.rng(), [[c.between(2600, 8800), c.between(0.012, 0.06), 1], [c.between(4000, 9800), 0.015, 0.5]]); }
  } },
  /** A bottle bursting: a hard crack, the body going, then pieces raining and skating off. */
  shatter: { seconds: 1.6, variants: 4, build: (c) => {
    c.noise({ dur: 0.2, gain: 1, kind: 'high', freq: 2200, attack: 0.0003, tau: 0.03 });
    c.tone({ dur: 0.12, gain: 0.5, freq: [[0, 240], [1, 90]], tau: 0.025 });
    c.strike(0, 0.9, [[1500, 0.03, 1], [2700, 0.03, 0.9], [4300, 0.02, 0.7]], 0.12);
    for (let i = 0; i < 48; i++) { const u = c.rng(); c.strike(0.015 + u * u * 1.2, 0.55 * (1 - u) * c.rng(), [[c.between(2200, 8800), c.between(0.012, 0.07), 1], [c.between(4000, 9800), 0.015, 0.5]]); }
  } },
  camera: { seconds: 1.7, variants: 1, build: (c) => {
    latch(c, 0, 0.7); latch(c, 0.055, 0.9, 0.7);
    c.noise({ at: 0.008, dur: 0.16, gain: 1, kind: 'low', freq: [[0, 5200], [1, 600]], attack: 0.0005, tau: 0.022 });
    whoosh(c, 0.3, 0.55, 0.12, 1600, 3);
    c.tone({ at: 0.12, dur: 1.5, gain: 0.05, freq: [[0, 1600], [1, 6200]], attack: 0.2, tau: 0.6 });
  } },
  medkit: { seconds: 1.4, variants: 1, build: (c) => { c.creak(0, 0.32, 0.18, [[0, 90], [1, 260]], [[3100, 4, 1], [5200, 5, 0.7]], 0.1); whoosh(c, 0.42, 0.6, 0.7, [[0, 5200], [1, 6800]], 0.7); c.strike(0.36, 0.3, LATCH); whoosh(c, 1.02, 0.3, 0.4, 1500, 0.7); } },

  // --- Fire and wards --------------------------------------------------------------------------
  ignite: { seconds: 1.3, variants: 2, build: (c) => {
    c.noise({ dur: 0.9, gain: 1, kind: 'low', freq: [[0, 200], [0.15, 1900], [1, 320]], attack: 0.05, tau: 0.2 });
    c.tone({ dur: 0.5, gain: 0.5, freq: [[0, 60], [0.3, 105], [1, 55]], attack: 0.04, tau: 0.11 });
    c.grains(0.05, 1.1, 34, 0.4, 1600, 6200, 0.003);
  } },
  snuff: { seconds: 1.9, variants: 2, build: (c) => {
    c.noise({ dur: 0.55, gain: 1.1, freq: [[0, 1700], [1, 240]], q: 0.7, attack: 0.02, tau: 0.13 });
    c.voice({ at: 0.05, dur: 1.4, gain: 1.1, pitch: 70, rough: 0.4, breath: 5, formants: [[[[0, 700], [1, 300]], 4, 1], [[[0, 1700], [1, 800]], 6, 0.6]], level: [[0, 0.8], [0.3, 0.6], [1, 0]] });
    c.grains(0.1, 1.4, 34, 0.3, 3000, 8000, 0.003);
    boom(c, 0, 0.6, 0.2, 80, 30);
  } },
  flare: { seconds: 2.6, variants: 2, build: (c) => {
    c.noise({ dur: 0.12, gain: 1, kind: 'low', freq: 2400, attack: 0.0006, tau: 0.018 });
    c.tone({ dur: 0.2, gain: 0.6, freq: [[0, 180], [1, 60]], tau: 0.04 });
    c.noise({ at: 0.03, dur: 2.5, gain: 0.5, freq: [[0, 5200], [0.3, 3300], [1, 2600]], q: 0.9, attack: 0.04, tau: 0.8 });
    c.grains(0.05, 2.3, 90, 0.5, 1800, 7000, 0.004);
  } },
  sizzle: { seconds: 0.35, variants: 5, build: (c) => { c.grains(0, 0.28, 22, 1, 2200, 8500, 0.003); c.noise({ dur: 0.3, gain: 0.25, freq: 6200, q: 0.8, attack: 0.01, tau: 0.08 }); } },
  scald: { seconds: 0.95, variants: 2, build: (c) => {
    c.noise({ dur: 0.9, gain: 0.8, kind: 'high', freq: 2800, attack: 0.01, tau: 0.22 });
    c.voice({ dur: 0.7, gain: 1.6, pitch: [[0, 210], [0.2, 330], [1, 120]], rough: 0.7, breath: 0.8, formants: [[900, 3, 1], [2300, 5, 0.9], [3700, 5, 0.5]], level: [[0, 0], [0.06, 1], [1, 0]] });
    c.grains(0, 0.8, 30, 0.4, 2600, 8000, 0.003);
  } },
  bell: { seconds: 6.5, variants: 1, build: (c) => { c.strike(0.002, 0.6, bellModes(147, 2.2), 0.001); c.noise({ dur: 0.1, gain: 0.5, freq: 1700, q: 0.7, attack: 0.0006, tau: 0.012 }); } },
  spiritBell: { seconds: 3.6, variants: 1, build: (c) => { c.strike(0.002, 0.6, bellModes(523, 1), 0.001); c.strike(0.24, 0.16, bellModes(523, 0.8), 0.004); } },
  choirHope: { seconds: 4, variants: 1, build: (c) => choir(c, [110, 220, 277.2, 329.6, 440, 554.4], 3.9, 0.22) },
  choirHour: { seconds: 4, variants: 1, build: (c) => choir(c, [65.4, 130.8, 196, 261.6, 329.6, 392, 523.3], 3.9, 0.45, 1.6) },
  choirDark: { seconds: 4, variants: 1, build: (c) => choir(c, [55, 82.4, 98, 116.5, 164.8, 174.6], 3.9, 0.35, 0.6) },

  // --- Stings ----------------------------------------------------------------------------------
  boom: { seconds: 2.8, variants: 2, build: (c) => { boom(c, 0, 1, 0.5); c.drive(1.7); } },
  braam: { seconds: 3.4, variants: 1, build: (c) => {
    for (const [f, g] of [[55, 1], [55.4, 0.8], [82.6, 0.6], [110.7, 0.5], [116.5, 0.35]] as const) c.tone({ dur: 3.3, gain: g * 0.35, freq: [[0, f], [0.7, f], [1, f * 0.94]], shape: 'saw', attack: 0.06, tau: 1 });
    c.filter('low', [[0, 300], [0.06, 1500], [0.4, 520], [1, 160]], 1.2);
    boom(c, 0, 0.6, 0.45);
    c.drive(2.2);
  } },
  riser: { seconds: 1.9, variants: 1, build: (c) => {
    const n = c.data.length;
    c.noise({ dur: 1.9, gain: 1, freq: [[0, 260], [1, 3800]], q: 2, attack: 1.7, tau: 0.05 });
    for (const f of [220, 233, 311]) c.tone({ dur: 1.9, gain: 0.16, freq: [[0, f * 0.5], [1, f * 1.5]], shape: 'saw', attack: 1.75, tau: 0.04 });
    for (let i = 0; i < n; i++) c.data[i] *= Math.pow(i / n, 1.5);
  } },
  sting: { seconds: 2, variants: 3, build: (c) => {
    // Bowed cluster: fear without a melody.
    for (const f of [233.1, 246.9, 261.6, 349.2, 370]) c.tone({ dur: 1.9, gain: 0.22, freq: [[0, f * 1.02], [0.1, f], [1, f * 0.985]], shape: 'saw', attack: 0.03, tau: 0.42, vibrato: 0.008, vibratoHz: c.between(5, 8) });
    c.filter('band', [[0, 2400], [1, 700]], 0.6);
    boom(c, 0, 0.5, 0.25);
  } },
  powerDown: { seconds: 2.6, variants: 1, build: (c) => {
    c.noise({ dur: 0.18, gain: 1, kind: 'high', freq: 1400, attack: 0.0006, tau: 0.03 });
    c.grains(0.02, 0.5, 26, 0.9, 1800, 7000, 0.005);
    c.tone({ dur: 2, gain: 0.45, freq: [[0, 118], [0.25, 88], [1, 22]], shape: 'saw', attack: 0.01, tau: 0.5 });
    c.strike(0.3, 0.7, [[170, 0.06, 1], [390, 0.05, 0.8], [880, 0.03, 0.5]]);
    boom(c, 0.32, 0.9, 0.45);
  } },
  arc: { seconds: 0.4, variants: 4, build: (c) => { c.grains(0, 0.3, 14, 1, 2000, 7500, 0.005); c.tone({ dur: 0.25, gain: 0.25, freq: 100, shape: 'saw', attack: 0.004, tau: 0.05 }); } },

  // --- Places ----------------------------------------------------------------------------------
  creakDoor: { seconds: 2.4, variants: 3, build: (c) => {
    const k = c.between(0.85, 1.2);
    c.creak(0.02, 2, 0.3, [[0, 26], [0.25, 74], [0.6, 120 * k], [0.85, 64], [1, 24]], [[410 * k, 8, 1], [930 * k, 11, 0.8], [1720 * k, 13, 0.55], [2900, 12, 0.25]], 0.12);
    c.strike(2.02, 0.12, WOOD, 0.05);
  } },
  creakFloor: { seconds: 1, variants: 3, build: (c) => { c.creak(0, 0.8, 0.3, [[0, 34], [0.4, 88], [1, 40]], [[250, 7, 1], [560, 9, 0.8], [1180, 10, 0.35]], 0.3); c.strike(0.03, 0.12, WOOD, 0.08); } },
  knock: { seconds: 1.6, variants: 2, build: (c) => { for (const [at, g] of [[0, 0.8], [0.36, 1], [0.74, 0.9]] as const) { c.strike(at, g, WOOD, 0.03); c.noise({ at, dur: 0.05, gain: 0.3 * g, kind: 'low', freq: 1200, attack: 0.001, tau: 0.008 }); } } },
  groanMetal: { seconds: 3.8, variants: 3, build: (c) => {
    const k = c.between(0.8, 1.25);
    c.creak(0, 3.6, 0.2, [[0, 18], [0.4, 46 * k], [0.7, 31], [1, 12]], [[96 * k, 12, 1], [173 * k, 16, 0.9], [311 * k, 18, 0.6], [577 * k, 20, 0.3]], 0.2);
  } },
  slam: { seconds: 1.6, variants: 2, build: (c) => { boom(c, 0, 1, 0.13, 95, 40); c.strike(0, 0.5, STEEL.map(([f, t, l]) => [f * 0.55, t, l] as const), 0.05); c.strike(0.09, 0.2, LATCH); } },
  drip: { seconds: 0.5, variants: 4, build: (c) => { const f = c.between(900, 1700); c.tone({ dur: 0.09, gain: 0.8, freq: [[0, f], [1, f * 1.7]], attack: 0.002, tau: 0.018 }); c.tone({ at: 0.11, dur: 0.06, gain: 0.2, freq: [[0, f * 1.3], [1, f * 2]], tau: 0.01 }); } },
  tink: { seconds: 1.4, variants: 3, build: (c) => { for (const at of [0, c.between(0.12, 0.2), c.between(0.4, 0.6)]) { c.strike(at, 0.5, [[2350, 0.05, 1], [3920, 0.03, 0.5]], 0.02); c.tone({ at, dur: 0.12, gain: 0.12, freq: 120, shape: 'saw', attack: 0.002, tau: 0.03 }); } } },
  radio: { seconds: 1.9, variants: 3, build: (c) => {
    c.noise({ dur: 1.8, gain: 0.5, freq: [[0, 1500], [0.5, 2100], [1, 1300]], q: 1.2, attack: 0.01, tau: 1.2 });
    let at = 0.2;
    while (at < 1.4) { const d = c.between(0.08, 0.22); c.voice({ at, dur: d, gain: 1.6, pitch: c.between(95, 140), rough: 0.25, breath: 0.3, formants: [[c.between(450, 800), 5, 1], [c.between(1100, 2100), 7, 1]], level: [[0, 0], [0.2, 1], [1, 0]] }); at += d + c.between(0.02, 0.12); }
    c.filter('band', 1500, 0.9); c.drive(3);
  } },
  owl: { seconds: 2.3, variants: 2, build: (c) => { const f = c.between(330, 370); for (const [at, d] of [[0, 0.28], [0.52, 0.16], [0.74, 0.16], [1.12, 0.8]] as const) { c.tone({ at, dur: d, gain: 0.7, freq: [[0, f * 0.94], [0.3, f], [1, f * 0.9]] }); c.noise({ at, dur: d, gain: 0.25, freq: f * 2, q: 4 }); } } },
  dog: { seconds: 2.2, variants: 3, build: (c) => { for (const at of [0, c.between(0.36, 0.45), c.between(1.2, 1.45)]) c.voice({ at, dur: 0.24, gain: 1.5, pitch: [[0, 270], [0.2, 400 * c.between(0.9, 1.1)], [1, 210]], rough: 0.4, breath: 0.35, formants: [[780, 3, 1], [1500, 4, 0.8], [2800, 5, 0.3]], level: [[0, 0], [0.1, 1], [0.5, 0.5], [1, 0]] }); } },
  windChime: { seconds: 3.4, variants: 3, build: (c) => { const notes = [1046, 1174, 1396, 1568, 1864]; for (let i = 0; i < 7; i++) c.strike(c.between(0, 1.7), c.between(0.15, 0.5), [[notes[Math.floor(c.rng() * 5)], 0.5, 1], [notes[Math.floor(c.rng() * 5)] * 2.76, 0.15, 0.3]], 0.004); } },
  branch: { seconds: 0.9, variants: 3, build: (c) => { for (const at of [0, 0.05, c.between(0.2, 0.4)]) { c.noise({ at, dur: 0.05, gain: 0.9, freq: 2100, q: 0.7, attack: 0.0004, tau: 0.006 }); c.strike(at, 0.5, [[690, 0.012, 1], [1420, 0.008, 0.7]], 0.1); } c.grains(0.05, 0.7, 26, 0.35, 2200, 7000, 0.004); } },
  thunder: { seconds: 6, variants: 3, build: (c) => {
    for (let i = 0; i < 9; i++) c.noise({ at: Math.pow(c.rng(), 1.5) * 2.6, dur: 2.6, gain: c.between(0.35, 1), kind: 'low', freq: [[0, c.between(150, 420)], [1, 60]], attack: c.between(0.03, 0.2), tau: c.between(0.3, 0.8) });
    c.noise({ dur: 5.9, gain: 0.6, kind: 'low', freq: [[0, 240], [1, 60]], attack: 0.3, tau: 1.6 });
  } },
  musicBox: { seconds: 5.5, variants: 2, build: (c, v) => {
    // A broken lullaby: right notes, wrong gaps, one flat tooth.
    const tune = v ? [1318, 1047, 1175, 880, 988, 830] : [1047, 1318, 1568, 1480, 1318, 988];
    let at = 0;
    for (const f of tune) { c.strike(at, 0.6, [[f, 0.35, 1], [f * 2.01, 0.12, 0.25], [f * 5.4, 0.02, 0.25]], 0.006); at += c.between(0.36, 0.62) * (at > 2 ? 1.35 : 1); }
  } },
  scurry: { seconds: 1.3, variants: 3, build: (c) => { let at = 0; while (at < 1.05) { c.strike(at, c.between(0.2, 0.5), [[1500, 0.006, 1], [2700, 0.004, 0.7]], 0.2); at += c.between(0.035, 0.075) * (c.rng() < 0.12 ? 4 : 1); } } },
  windMoan: { seconds: 4, variants: 3, build: (c) => { const f = c.between(150, 210); for (const r of [1, 2.02, 3.01]) c.noise({ dur: 3.9, gain: 1 / r, freq: [[0, f * r * 0.85], [0.45, f * r * 1.2], [1, f * r * 0.8]], q: 24 }); } },
  // --- Notes for the great machines, all at A4 (440 Hz) and repitched for each tune ---
  noteMusicBox: { seconds: 1.3, variants: 1, build: (c) => { c.strike(0, 0.7, [[440, 0.35, 1], [441.5, 0.3, 0.4], [1213, 0.09, 0.3], [2376, 0.03, 0.2]], 0.006); } },
  noteOrgan: { seconds: 0.75, variants: 1, build: (c) => { for (const [f, g] of [[440, 0.5], [443, 0.3], [880, 0.28], [1323, 0.14], [1760, 0.09]] as const) c.tone({ dur: 0.7, gain: g, freq: f, attack: 0.02, tau: 0.35 }); c.noise({ dur: 0.08, gain: 0.12, freq: 2400, q: 1, attack: 0.002, tau: 0.02 }); } },
  noteBand: { seconds: 1.5, variants: 1, build: (c) => { for (const [f, g] of [[440, 0.4], [441.7, 0.3], [438.6, 0.3], [880, 0.2], [1320, 0.1]] as const) c.tone({ dur: 1.4, gain: g, freq: [[0, f * 0.994], [0.25, f], [0.6, f * 1.004], [1, f * 0.996]], attack: 0.07, tau: 0.6 }); c.grains(0, 1.3, 22, 0.05, 1500, 4000, 0.002, () => 1); } },
  noteChime: { seconds: 1.6, variants: 1, build: (c) => { c.strike(0, 0.7, [[440, 0.5, 1], [878, 0.3, 0.5], [1214, 0.16, 0.45], [1845, 0.07, 0.25]], 0.004); c.tone({ dur: 1.4, gain: 0.08, freq: [[0, 446], [1, 436]], attack: 0.002, tau: 0.3 }); } },
  chug: { seconds: 0.4, variants: 1, build: (c) => { c.noise({ dur: 0.3, gain: 1, kind: 'low', freq: [[0, 420], [1, 90]], attack: 0.003, tau: 0.05 }); c.strike(0.01, 0.5, [[74, 0.07, 1], [148, 0.04, 0.5], [610, 0.01, 0.25]], 0.1); } },

  // --- Places ---
  paChime: { seconds: 4.2, variants: 2, build: (c, v) => { (v ? [784, 659, 523] : [523, 659, 784, 1047]).forEach((f, i) => c.strike(i * 0.52, 0.6, [[f, 0.7, 1], [f * 2, 0.3, 0.3], [f * 3.01, 0.1, 0.12]], 0.002)); c.noise({ at: 2.4, dur: 1.4, gain: 0.05, freq: 1700, q: 0.8, attack: 0.02, tau: 0.6 }); } },
  shutter: { seconds: 2, variants: 3, build: (c) => { let at = 0; for (let i = 0; i < 16; i++) { c.strike(at, c.between(0.15, 0.6) * (1 - i / 18), [[c.between(300, 380), 0.05, 1], [910, 0.03, 0.6], [2150, 0.012, 0.4]], 0.2); at += c.between(0.05, 0.11); } } },
  gust: { seconds: 5, variants: 3, build: (c) => { const f = c.between(260, 360); for (const [r, g] of [[1, 1], [1.9, 0.5], [3.6, 0.2]] as const) c.noise({ dur: 4.9, gain: g, freq: [[0, f * r * 0.6], [0.4, f * r * 1.4], [0.6, f * r], [1, f * r * 0.55]], q: 5 }); } },
  liftBell: { seconds: 3.6, variants: 2, build: (c) => { c.strike(0, 0.7, [[1175, 0.7, 1], [2360, 0.25, 0.4], [3510, 0.09, 0.2]], 0.003); c.noise({ at: 0.9, dur: 1.7, gain: 0.3, kind: 'low', freq: [[0, 200], [0.5, 420], [1, 160]], attack: 0.3, tau: 0.8 }); c.strike(2.7, 0.5, [[120, 0.06, 1], [330, 0.03, 0.5]], 0.3); } },
  /** A dance band through two floors and a century. */
  farBand: { seconds: 6, variants: 2, build: (c, v) => { const tune = v ? [294, 294, 370, 440, 440, 880, 740] : [277, 277, 330, 494, 494, 988, 784]; tune.forEach((f, i) => { for (const [r, g] of [[1, 0.5], [1.006, 0.35], [2, 0.12]] as const) c.tone({ at: i * 0.68, dur: 0.95, gain: g * (0.5 + 0.5 * Math.sin((i + 1) / 8 * Math.PI)), freq: f * r, attack: 0.09, tau: 0.4 }); }); } },
  wave: { seconds: 5.5, variants: 3, build: (c) => { const at = c.between(1.1, 1.7); c.noise({ dur: 5.4, gain: 0.7, kind: 'low', freq: [[0, 160], [0.3, 700], [1, 180]], attack: at, tau: 1.1 }); c.noise({ at: at - 0.2, dur: 3.6, gain: 0.35, kind: 'high', freq: 2200, attack: 0.35, tau: 0.8 }); c.strike(at, 0.5, [[62, 0.12, 1], [140, 0.05, 0.5]], 0.1); } },
  buoy: { seconds: 5, variants: 2, build: (c) => { for (const [at, g] of [[0, 0.7], [c.between(0.7, 0.9), 0.35], [c.between(2.1, 2.5), 0.5]] as const) c.strike(at, g, [[392, 1.1, 1], [523, 0.6, 0.6], [937, 0.35, 0.45], [1490, 0.12, 0.25]], 0.01); } },
  gull: { seconds: 2.6, variants: 3, build: (c) => { let at = 0; for (let i = 0; i < 4; i++) { const d = c.between(0.28, 0.46), f = c.between(900, 1150); c.voice({ at, dur: d, gain: 1.2, pitch: [[0, f * 0.8], [0.25, f * 1.25], [1, f * 0.75]], rough: 0.3, breath: 0.2, formants: [[1500, 4, 1], [2900, 5, 0.6]], level: [[0, 0], [0.12, 1], [0.6, 0.7], [1, 0]] }); at += d + c.between(0.08, 0.3); } } },

  /** Bowed pad note at A2 (110 Hz); repitched for the score. */
  pad: { seconds: 6, variants: 2, build: (c) => {
    for (const r of [1, 1.004, 0.996, 2.003, 0.5]) c.tone({ dur: 5.9, gain: r === 0.5 ? 0.35 : 0.3, freq: 110 * r, shape: r === 0.5 ? 'triangle' : 'saw', vibrato: 0.003, vibratoHz: c.between(3.5, 5) });
    c.filter('low', [[0, 220], [0.5, 900], [1, 200]], 0.8);
    c.noise({ dur: 5.9, gain: 0.05, freq: 1400, q: 0.6 });
  } },

  // --- Added with the ability sounds; kept last so the seeds of the others do not move -----------
  stepCarpet: { seconds: 0.24, variants: 5, build: (c) => step(c, 0.6, (at, l) => { c.noise({ at, dur: 0.07, gain: 0.6 * l, kind: 'low', freq: 900, attack: 0.004, tau: 0.014 }); }) },
  roar: { seconds: 1.8, variants: 2, build: (c) => {
    c.voice({ dur: 1.7, gain: 2, pitch: [[0, 70], [0.15, 150], [0.5, 120], [1, 45]], rough: 0.85, breath: 0.6,
      formants: [[[[0, 380], [0.2, 900], [1, 340]], 3, 1], [1700, 4, 0.7], [2900, 5, 0.35]], level: [[0, 0], [0.05, 1], [0.6, 0.7], [1, 0]] });
    c.drive(2.2);
  } },
  blip: { seconds: 0.7, variants: 1, build: (c) => { c.strike(0.001, 1, [[1040, 0.11, 1], [2110, 0.05, 0.35], [3380, 0.02, 0.2]], 0); } },
  /** An office telephone two rooms away: two warbling rings, and nobody picks up. */
  deskPhone: { seconds: 5, variants: 2, build: (c, v) => { for (const at of [0, 2.4]) for (let i = 0; i < 20; i++) c.tone({ at: at + i * 0.055, dur: 0.055, gain: 0.5, freq: (i % 2 ? 860 : 690) * (v ? 1.05 : 1), attack: 0.006, tau: 0.09 }); } },
  // --- Added with the surfaces and the street's own sounds (stepMetal, stepCrunch and clawPlant are normally cut from recordings, see derive.ts)
  stepMetal: { seconds: 0.4, variants: 5, build: (c) => step(c, 0.45, (at, l) => { c.strike(at, 0.5 * l, [[287, 0.05, 0.8], [734, 0.055, 1], [1216, 0.04, 0.7], [2130, 0.028, 0.5]], 0.06); c.noise({ at, dur: 0.05, gain: 0.5 * l, kind: 'low', freq: 2600, attack: 0.001, tau: 0.007 }); }) },
  stepCrunch: { seconds: 0.16, variants: 5, build: (c) => { c.noise({ dur: 0.1, gain: 0.55, kind: 'low', freq: 1300, attack: 0.003, tau: 0.02 }); c.grains(0, 0.1, 22, 0.8, 1500, 5200, 0.003); } },
  clawPlant: { seconds: 0.24, variants: 3, build: (c) => { c.creak(0, 0.2, 0.4, [[0, 150], [0.3, 260], [1, 120]], [[1500, 4, 1], [3100, 6, 0.7]], 0.5); c.noise({ dur: 0.05, gain: 0.5, freq: 2400, q: 1, attack: 0.001, tau: 0.01 }); } },
  /** Wind going through dry leaves: it arrives, leans, and lets go. */
  leaves: { seconds: 4.2, variants: 4, build: (c) => {
    const peak = c.between(0.3, 0.55);
    c.noise({ dur: 4.1, gain: 0.3, freq: [[0, 2200], [peak, 4300], [1, 2600]], q: 0.6 });
    c.grains(0.1, 3.8, 420, 0.42, 2200, 7800, 0.004, (u) => Math.pow(Math.max(0, 1 - Math.abs(u - peak) / (u < peak ? peak : 1 - peak)), 1.4));
  } },
  /** Ballast hum, cut so 0.05 s to 0.95 s holds whole cycles and loops. */
  // Blower coming up to speed. Two close blade tones beat under the air rushing past the grille.
  ductAir: { seconds: 5, variants: 2, build: (c) => {
    const motor = c.between(69, 82);
    for (const f of [motor, motor * 2, motor * 2 + 4.5]) {
      c.tone({ dur: 4.85, gain: f === motor ? .14 : .06, freq: [[0, f * .6], [.27, f], [.79, f], [1, f * .76]] });
    }
    c.noise({ dur: 4.95, gain: .8, freq: [[0, 180], [.32, 420], [.74, 380], [1, 170]], q: 1 });
    c.noise({ dur: 4.8, gain: .2, freq: 1280, q: 3 });
  } },
  lampHum: { seconds: 1, variants: 1, build: (c) => { for (const [f, g] of [[100, 0.5], [200, 0.32], [300, 0.16], [400, 0.14], [600, 0.08], [1000, 0.045], [1400, 0.03]] as const) c.tone({ dur: 1, gain: g, freq: f, attack: 0.001, tau: 1e6 }); } },
  /** A car's two horns, a third apart, through a grille. */
  carHorn: { seconds: 0.5, variants: 2, build: (c, v) => { for (const f of [415, 522]) for (const r of [1, 1.004]) c.tone({ dur: 0.44, gain: 0.3, freq: f * r * (v ? 0.995 : 1), shape: 'saw', attack: 0.012, tau: 1e6 }); c.filter('band', 1250, 0.7); c.drive(1.4); } },
  /** A bus: two big low trumpets that take a moment to speak. */
  busHorn: { seconds: 1.5, variants: 1, build: (c) => { for (const [f, g] of [[233, 0.4], [294, 0.34], [234.2, 0.2]] as const) c.tone({ dur: 1.42, gain: g, freq: [[0, f * 0.93], [0.06, f], [0.9, f], [1, f * 0.96]], shape: 'saw', attack: 0.06, tau: 1.6 }); c.filter('low', [[0, 700], [0.08, 1900], [0.85, 1700], [1, 600]], 0.9); c.drive(1.5); } },
  /** Close, unsteady human breathing. A catching inhale, a short hold, then a voiced sigh.
   * Keep this separate from spatial breaths, revive sounds and the monster's stinger. */
  pant: { seconds: 1.36, variants: 6, build: (c, take) => {
    const k = c.between(0.93, 1.06), inhale = c.between(0.39, 0.51);
    const out = inhale + c.between(0.065, 0.14);
    c.voice({ dur: inhale, gain: 1.05, pitch: [[0,118],[0.6,165],[1,147]], rough: 0.28, breath: 8,
      formants: [[[[0,520*k],[0.55,810*k],[1,920*k]],3,1], [[[0,1550],[1,2110]],4,0.8], [3350,4,0.32]],
      level: [[0,0],[0.14,0.7],[0.37,take%3===0?0.22:0.8],[0.61,1],[0.86,0.64],[1,0]] });
    c.voice({ at: out, dur: 1.32-out, gain: 1.46, pitch: [[0,156*k],[0.35,122*k],[1,81*k]], rough: 0.38, breath: 4.5,
      formants: [[[[0,740*k],[0.6,490*k],[1,380*k]],3,1], [[[0,1300],[1,890]],4,0.53], [2450,4,0.23]],
      level: [[0,0],[0.085,1],[0.26,0.73],[0.39,0.48],[0.5,0.52],[0.8,0.14],[1,0]] });
    c.drive(1.45);
  } },
  /** Three spins of air around a rotating prop. The broad rush peaks before the thin whistle. */
  airCut: {seconds:.68,variants:4,build:(c,v)=>{
    const f=580+v*76;
    for(let i=0;i<3;i++){
      const at=.025+i*.16, gain=[1,.64,.27][i];
      c.noise({at,dur:.31,gain,kind:'low',freq:[[0,190],[.32,f],[1,145]],attack:.066,tau:.068});
      c.noise({at:at+.03,dur:.24,gain:.34*gain,q:2.7,freq:[[0,f*1.85],[.35,f*2.7],[1,f*.7]],attack:.049,tau:.052});
    }
  }},
  // The old PA cuts out mid-syllable. Narrow horn resonances and tape flutter.
  intercom: {seconds:3.8,variants:2,build:(c,v)=>{
    c.noise({dur:3.75,gain:.04,freq:1750,q:.7,attack:.02,tau:4});
    for (const [at,dur,f,a,b] of [[.1,.16,201,540,1510],[.27,.26,224,590,1850],[.54,.2,186,450,1200],
      [1,.33,210,490,980],[1.36,.15,179,460,1740],[1.59,.37,178,790,1150],[2.16,.49,155,440,895],
      [2.78,.24,149,440,895],[3.12,.5,132,430,860]]){
      c.voice({at,dur,gain:1.4,pitch:[[0,f+8*v],[.55,f*1.02],[1,f*.82]],rough:.13,breath:.38,
        formants:[[a,5,1],[b,6,.85],[2570,4,.28]],level:[[0,0],[.09,.9],[.75,.75],[1,0]]});
      c.noise({at,dur:.06,gain:.22,freq:2900,q:1.5,attack:.009,tau:.019});
    }
    c.filter('high',370,.8); c.filter('low',2600,1); c.drive(3.2);
  }},
  cackle: {seconds:2.5,variants:3,build:(c,v)=>{
    let at=.11;
    for (const f of [392,455,414,328,283,361,240]){
      const dur=c.between(.15,.27);
      c.voice({at,dur,gain:1.25,pitch:[[0,f*.81],[.22,f+15*v],[1,f*.64]],breath:.42,rough:.19,
        formants:[[760,5,1],[1420,5,.64],[2720,7,.4]],level:[[0,0],[.12,1],[.42,.84],[1,0]]});
      at+=dur+c.between(.025,.085);
    }
  }},
  // A dry crack and chest impact give the scream an immediate edge even on small speakers.
  lunge: { seconds: 0.68, variants: 3, build: (c) => {
    const pitch = c.between(0.91, 1.07);
    c.noise({ dur: 0.085, gain: 1.25, freq: [[0, 3600], [1, 720]], q: 0.8, attack: 0.0006, tau: 0.014 });
    boom(c, 0, 1.25, 0.105, 148, 41);
    c.voice({ dur: 0.63, gain: 2.6, rough: 0.78, breath: 0.48,
      pitch: [[0, 390 * pitch], [0.09, 660 * pitch], [0.34, 410 * pitch], [1, 79]],
      formants: [[[[0, 1140], [1, 390]], 3, 1], [[[0, 2440], [1, 960]], 5, 0.78], [3150, 4, 0.32]],
      level: [[0, 0], [0.009, 1], [0.26, 0.88], [0.58, 0.31], [1, 0]] });
    c.drive(3.1);
  } },
  // A voiced open vowel that breaks into a breath. Distinct from the distorted mask lunge.
  painCry: { seconds: 0.91, variants: 4, build: (c) => {
    const k = c.between(0.92,1.1);
    c.voice({ dur:0.83, gain:1.8, rough:0.26, breath:0.32, vibrato:0.035,
      pitch:[[0,166*k],[0.1,368*k],[0.25,330*k],[0.39,345*k],[0.66,220*k],[1,107*k]],
      formants:[[[[0,660],[0.15,920],[1,490]],4,1],[[[0,1200],[0.24,1470],[1,1050]],5,0.8],[2650,6,0.42]],
      level:[[0,0],[0.046,1],[0.29,0.88],[0.61,0.54],[0.78,0.18],[1,0]] });
    c.noise({at:0.49,dur:0.4,gain:0.14,freq:[[0,1490],[1,670]],q:1.1,attack:0.055,tau:0.11});
    c.drive(2.1);
  } },
} satisfies Record<string, Recipe>;

export type SampleName = keyof typeof RECIPES;
export const SAMPLE_NAMES = Object.keys(RECIPES) as SampleName[];

export function sampleVariants(name: SampleName): number { return RECIPES[name].variants; }

/** Peak-normalised mono clip. Deterministic for a name, variant and rate. */
export function renderSample(name: SampleName, variant: number, rate: number): Float32Array {
  const recipe: Recipe = RECIPES[name];
  const clip = new Clip(rate, recipe.seconds, seededRng(Math.imul(SAMPLE_NAMES.indexOf(name) + 1, 7919) + variant * 104729));
  recipe.build(clip, variant);
  return clip.finish();
}

/** Seamless flame loop: soft roar with random crackle (a fixed-rate tremolo sounded like a motor). */
export function renderFireLoop(rate: number): Float32Array {
  const c = new Clip(rate, 5.4, seededRng(4177));
  c.noise({ dur: 5.4, gain: 1.4, kind: 'low', freq: 260, attack: 0.001, tau: 1e6 });
  c.noise({ dur: 5.4, gain: 0.16, freq: 1100, q: 0.6, attack: 0.001, tau: 1e6 });
  const phases = [c.rng(), c.rng(), c.rng()];
  for (let i = 0; i < c.data.length; i++) c.data[i] *= 0.55 + 0.75 * drift(i / rate, 1.7, phases);
  c.grains(0, 5.3, 95, 0.9, 1200, 5600, 0.0035, () => 1);
  c.normalize(1);
  return c.loop(0.4);
}

/** Stereo ambience bed, RMS-normalised to 0.1 so the per-map mix level means the same thing everywhere. */
export function renderBed(mapId: SoundPlace, rate: number): [Float32Array, Float32Array] {
  const seconds = 14;
  const channels = [0, 1].map((side) => {
    const c = new Clip(rate, seconds + 1.5, seededRng(911 + side * 37));
    const all = seconds + 1.5;
    const phases = [c.rng(), c.rng(), c.rng()];
    const steady = (gain: number, kind: 'low' | 'band' | 'high', freq: Contour, q: number) => c.noise({ dur: all, gain, kind, freq, q, attack: 0.001, tau: 1e6 });
    const wander = (low: number, high: number): Contour => Array.from({ length: 29 }, (_, i) => [i / 28, low + (high - low) * drift(i / 28 * all, seconds, phases)] as const);
    if (mapId === 'hollow-lane') {
      // Night air: a wide low wind, leaves that answer it, and crickets off to each side.
      steady(0.9, 'band', wander(180, 520), 0.7);
      const leaves = new Float32Array(c.data.length);
      for (let i = 0; i < leaves.length; i++) leaves[i] = c.rng() * 2 - 1;
      filterInPlace(leaves, rate, 'band', 4200, 0.6);
      for (let i = 0; i < leaves.length; i++) { const g = drift(i / rate, seconds, phases); c.data[i] += leaves[i] * 0.34 * g * g; }
      for (const [f, period, level] of side ? [[4350, 0.93, 0.035], [3900, 1.31, 0.02]] : [[4620, 1.09, 0.03], [4100, 0.77, 0.018]]) {
        for (let at = c.rng() * period; at < all - 0.2; at += period * c.between(0.97, 1.03)) for (let k = 0; k < 3; k++) c.tone({ at: at + k * 0.034, dur: 0.024, gain: level, freq: Math.min(f, rate * 0.42) });
      }
    } else if (mapId === 'merriweather-pier') {
      // Water under planks: slow swells a few seconds apart, foam on top of each, rigging ticking.
      steady(0.55, 'low', 150, 0.7);
      const foam = new Float32Array(c.data.length);
      for (let i = 0; i < foam.length; i++) foam[i] = c.rng() * 2 - 1;
      filterInPlace(foam, rate, 'band', 900, 0.4);
      for (let i = 0; i < foam.length; i++) { const t = i / rate, g = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * (3 / seconds) * t + side * 0.7), 3) * 0.8 + 0.15; c.data[i] += foam[i] * g; }
      steady(0.12, 'band', wander(500, 900), 4);
      for (let i = 0; i < 7; i++) c.strike(c.between(0.5, seconds - 1), c.between(0.03, 0.09), [[1240, 0.05, 1], [2710, 0.03, 0.5]], 0.05);
    } else if (mapId === 'sterling-house') {
      // Ventilation left running over empty desks, ballast hum, snow ticking on the glass, a clock on the wall.
      steady(1, 'low', 230, 0.6);
      steady(0.3, 'band', wander(560, 760), 0.6);
      steady(0.3, 'band', wander(240, 430), 6);
      for (const [f, g] of [[100, 0.12], [200, 0.045], [300, 0.03]]) c.tone({ dur: all, gain: g, freq: f, attack: 0.001, tau: 1e6 });
      for (let k = 0; k < all - 0.2; k++) c.strike(k + (side ? 0.012 : 0), 0.03, [[1500, 0.012, 1], [2700, 0.008, 0.5]], 0.2);
    } else if (mapId === 'grand-aspen') {
      // A blizzard on the other side of thick glass, a fire's worth of warmth inside.
      steady(1, 'low', wander(170, 330), 0.7);
      steady(0.55, 'band', wander(260, 520), 7);
      steady(0.2, 'band', wander(760, 1250), 11);
      steady(0.045, 'high', 5200, 0.7);
      for (let i = 0; i < 4; i++) c.strike(c.between(0.5, seconds - 1), c.between(0.04, 0.1), WOOD.map(([f, t, l]) => [f * 0.9, t, l] as const), 0.2);
    } else if (mapId === 'starfall-galleria') {
      // An air-conditioned acre with nobody in it: wide vents, neon, one escalator still turning.
      steady(1, 'low', 260, 0.6);
      steady(0.42, 'band', wander(820, 1150), 0.5);
      for (const [f, g] of [[60, 0.09], [120, 0.1], [240, 0.05], [360, 0.03], [1080, 0.006]]) c.tone({ dur: all, gain: g, freq: f, attack: 0.001, tau: 1e6 });
      for (let k = 0; k * 0.7 < all - 0.2; k++) c.strike(k * 0.7 + (side ? 0.02 : 0), 0.035, [[210, 0.03, 1], [830, 0.012, 0.5]], 0.2);
    } else if (mapId === 'halcyon-ferry') {
      // Inside a steel hull: a generator decks away, vents, and the sea leaning on the plates.
      steady(0.9, 'low', 180, 0.7);
      steady(0.22, 'band', wander(420, 640), 0.7);
      for (let i = 0; i < c.data.length; i++) c.data[i] *= 0.7 + 0.3 * Math.sin(2 * Math.PI * (2 / seconds) * i / rate + side * 0.6);
      for (const [f, g] of [[50, 0.09], [75, 0.06], [100, 0.07], [150, 0.03], [250, 0.012]]) c.tone({ dur: all, gain: g, freq: f, attack: 0.001, tau: 1e6 });
      for (let i = 0; i < 5; i++) c.strike(c.between(0.5, seconds - 1), c.between(0.03, 0.08), [[310, 0.16, 1], [742, 0.09, 0.5], [1630, 0.04, 0.3]], 0.05);
    } else if (mapId === 'ashgrove-manor') {
      // A big closed house: soft air, a flue that hums, timber settling somewhere.
      steady(1, 'low', 190, 0.7);
      steady(0.5, 'band', wander(150, 235), 16);
      steady(0.12, 'band', wander(620, 980), 22);
      steady(0.05, 'high', 2500, 0.7);
      for (let i = 0; i < 6; i++) c.strike(c.between(0.5, seconds - 1), c.between(0.04, 0.12), WOOD.map(([f, t, l]) => [f * 1.4, t, l] as const), 0.2);
    } else if (mapId === 'orpheum-theatre') {
      // Rain drumming on a high roof, gutters running, and a loop of film ticking through its gate.
      steady(0.8, 'low', 210, 0.6);
      steady(0.4, 'band', wander(700, 1300), 0.5);
      steady(0.1, 'high', 3800, 0.6);
      steady(0.3, 'band', wander(140, 210), 14);
      for (let k = 0; k * 0.1 < all - 0.1; k++) c.strike(k * 0.1 + (side ? 0.012 : 0), 0.018 + (k % 4 ? 0 : 0.012), [[1850, 0.006, 1], [3200, 0.004, 0.5]], 0.2);
    } else {
      // Plant noise: air handling, transformer harmonics, a fan slightly out of balance.
      steady(1, 'low', 210, 0.6);
      steady(0.32, 'band', wander(480, 720), 0.6);
      for (let i = 0; i < c.data.length; i++) c.data[i] *= 0.88 + 0.12 * Math.sin(2 * Math.PI * (24 / seconds) * i / rate + side);
      for (const [f, g] of [[50, 0.1], [100, 0.13], [150, 0.035], [200, 0.05], [300, 0.022], [400, 0.012]]) c.tone({ dur: all, gain: g, freq: f, attack: 0.001, tau: 1e6 });
      for (let i = 0; i < 5; i++) c.strike(c.between(0.5, seconds - 1), c.between(0.03, 0.08), [[1900, 0.02, 1], [2900, 0.012, 0.6]], 0.2);
    }
    filterInPlace(c.data, rate, 'high', Math.min(28, rate * 0.1), 0.7);
    return c.loop(1.5);
  }) as [Float32Array, Float32Array];
  let energy = 0;
  for (const ch of channels) for (const v of ch) energy += v * v;
  const scale = 0.1 / Math.max(1e-9, Math.sqrt(energy / (channels[0].length * 2)));
  for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] *= scale;
  return channels;
}

/** How each place rings: decay (s, time constant) for lows/mids/highs, first bounces, and the wet level. */
export const ROOM_ACOUSTICS: Record<SoundPlace, { decay: readonly [number, number, number]; bounces: readonly number[]; diffuse: number; wet: number }> = {
  // Hard corridors: bright, tight, a little metallic.
  'research-facility': { decay: [0.24, 0.21, 0.12], bounces: [0.011, 0.017, 0.026, 0.037, 0.051], diffuse: 1, wet: 0.5 },
  // Outdoors: hardly any room, but houses across the lane throw a slap back.
  'hollow-lane': { decay: [0.2, 0.15, 0.06], bounces: [0.074, 0.118, 0.171, 0.246], diffuse: 0.22, wet: 0.34 },
  // A hall of tile and glass: long, bright, a clear first slap.
  'starfall-galleria': { decay: [0.5, 0.46, 0.2], bounces: [0.031, 0.049, 0.072, 0.101], diffuse: 0.9, wet: 0.5 },
  // Carpet, velvet and drapes: close and dead, the opposite of the mall.
  'grand-aspen': { decay: [0.3, 0.17, 0.045], bounces: [0.013, 0.022, 0.034], diffuse: 0.8, wet: 0.42 },
  // Open sea on every side: only the stalls answer.
  'merriweather-pier': { decay: [0.16, 0.1, 0.04], bounces: [0.041, 0.097], diffuse: 0.16, wet: 0.26 },
  // Carpet tile and partitions under a low ceiling: close, dry, a flat slap off the hall walls.
  'sterling-house': { decay: [0.26, 0.18, 0.07], bounces: [0.009, 0.019, 0.031, 0.044], diffuse: 0.85, wet: 0.4 },
  // Panelled halls: long and dark.
  'ashgrove-manor': { decay: [0.42, 0.32, 0.1], bounces: [0.017, 0.029, 0.043, 0.061, 0.083], diffuse: 1, wet: 0.55 },
  // A hall built to carry a voice, then hung with plush: a long low bloom and a soft top.
  'orpheum-theatre': { decay: [0.46, 0.27, 0.06], bounces: [0.023, 0.041, 0.067, 0.094], diffuse: 0.85, wet: 0.48 },
  // Steel on every side: tight, hard, ringing at the top.
  'halcyon-ferry': { decay: [0.3, 0.27, 0.16], bounces: [0.009, 0.015, 0.023, 0.034, 0.048], diffuse: 0.95, wet: 0.5 },
};

/** Stereo impulse response for a map. Must be rendered at the context's own rate. */
export function renderImpulse(mapId: SoundPlace, rate: number): [Float32Array, Float32Array] {
  const room = ROOM_ACOUSTICS[mapId];
  const seconds = Math.min(2.6, room.decay[0] * 6.5 + 0.1);
  return [0, 1].map((side) => {
    const c = new Clip(rate, seconds, seededRng(5501 + side * 131));
    const d = room.diffuse;
    c.noise({ at: 0.008, dur: seconds, gain: 0.9 * d, kind: 'low', freq: 420, attack: 0.012, tau: room.decay[0] });
    c.noise({ at: 0.006, dur: seconds, gain: 0.7 * d, freq: 1300, q: 0.5, attack: 0.01, tau: room.decay[1] });
    c.noise({ at: 0.004, dur: seconds, gain: 0.35 * d, kind: 'high', freq: 3000, attack: 0.008, tau: room.decay[2] });
    room.bounces.forEach((at, i) => c.noise({ at: at * (1 + side * 0.09), dur: 0.02, gain: 1.6 * Math.pow(0.78, i), kind: 'low', freq: 5200 * Math.pow(0.8, i), attack: 0.0003, tau: 0.0016 + 0.0016 * i }));
    return c.finish();
  }) as [Float32Array, Float32Array];
}
