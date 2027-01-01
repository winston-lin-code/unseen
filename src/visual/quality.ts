/**
 * Render quality profiles and a frame-time monitor. Pure module: no DOM or WebGL access,
 * so it can be unit tested in Node.
 */
export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualityProfile {
  level: QualityLevel;
  /** Upper bound for the pixel ratio at this level. */
  maxPixelRatio: number;
  /** Upper bound for pixels drawn per frame: a 4K screen must not cost four times a 1080p one. */
  maxPixels: number;
  /** MSAA samples of the picture. */
  msaaSamples: number;
  /** 16 bits per channel; otherwise the packed 11-11-10 bit float format, half the memory traffic. */
  deepColor: boolean;
  bloom: boolean;
  /** Ground mist and its drifting banks. */
  mist: boolean;
  /** Flashlight shadow map size. */
  shadowMapSize: number;
  softShadows: boolean;
  /** Use real screen-space refraction (MeshPhysicalMaterial transmission) for the Unseen. */
  refraction: boolean;
  dustMotes: number;
}

/**
 * Low and medium share every world shader (same shadow type, same lights): stepping down in the middle of
 * a round then compiles nothing.
 */
export const QUALITY_PROFILES: Record<QualityLevel, QualityProfile> = {
  low: {
    level: 'low', maxPixelRatio: 1, maxPixels: 1.6e6, msaaSamples: 0, deepColor: false, bloom: false, mist: false,
    shadowMapSize: 512, softShadows: false, refraction: false, dustMotes: 160,
  },
  medium: {
    level: 'medium', maxPixelRatio: 1.25, maxPixels: 2.6e6, msaaSamples: 2, deepColor: false, bloom: false, mist: true,
    shadowMapSize: 512, softShadows: false, refraction: true, dustMotes: 360,
  },
  high: {
    level: 'high', maxPixelRatio: 1.5, maxPixels: 5e6, msaaSamples: 4, deepColor: true, bloom: true, mist: true,
    shadowMapSize: 1024, softShadows: true, refraction: true, dustMotes: 640,
  },
};

export const QUALITY_ORDER: readonly QualityLevel[] = ['low', 'medium', 'high'];

export function lowerQuality(level: QualityLevel): QualityLevel {
  const index = QUALITY_ORDER.indexOf(level);
  return QUALITY_ORDER[Math.max(0, index - 1)];
}

export function isQualityLevel(value: unknown): value is QualityLevel {
  return value === 'low' || value === 'medium' || value === 'high';
}

/** Pixel ratio of the canvas: what the screen offers, within the profile's ratio and pixel count. */
export function qualityPixelRatio(level: QualityLevel, deviceRatio: number, width = 0, height = 0) {
  const profile = QUALITY_PROFILES[level];
  const safe = Number.isFinite(deviceRatio) && deviceRatio > 0 ? deviceRatio : 1;
  const area = width * height;
  const byPixels = area > 0 ? Math.sqrt(profile.maxPixels / area) : Infinity;
  return Math.max(0.5, Math.min(profile.maxPixelRatio, safe, byPixels));
}

/** How far the torch turns down for a surface this close. Beside a ledge the torch can sit below the floor it points at (a negative distance). */
export function beamDim(distance: number, reach: number): number {
  return Math.max(0.1, Math.min(1, (Math.max(0, distance) / reach) ** 1.6));
}

/** Smallest render scale: below it the picture gets visibly soft. */
export const MIN_SCALE = 0.7;
/** On screens faster than 60 Hz the last bit of speed is worth only this much sharpness. */
const FAST_SCREEN_SCALE = 0.85;

export interface ScaleStep {
  scale: number;
  /** The scale alone cannot hold the pace: a lower quality level should. */
  lowerLevel?: boolean;
}

/**
 * Decides the render scale from the time between frames alone. Works in short windows,
 * each without its worst frame, so one hitch does not count as slowness. Down quickly (two slow windows, under a second),
 * up slowly, and a step up that turned out too much is taken back and not tried again for a while, so the
 * picture never see-saws. If less resolution changes nothing (a browser held at 30 fps, a busy processor)
 * the sharpness is given back.
 */
export class ResolutionScaler {
  scale = 1;
  /** Typical frame time of the last window in ms (0 until one completes). */
  frameMs = 0;
  /** Shortest typical frame time seen: the screen's own pace. */
  private paceMs = 1000 / 60;
  private readonly window = new Float64Array(120);
  private count = 0;
  private windowStart = 0;
  private last = 0;
  private slow = 0;
  private fastSince = 0;
  private upWait = UP_WAIT_MS;
  private raisedAt = -Infinity;
  /** Frame time when this run of steps down began. */
  private slowFrom = 0;
  private slowFromScale = 1;
  private restUntil = 0;
  private rest = REST_MS;

  /** Forgets the running window (tab switch, resize, new map); keeps the scale. */
  reset(): void { this.last = this.count = this.slow = this.fastSince = 0; }

  /** A new quality level starts at full scale and learns again. */
  restart(scale = 1): void { this.reset(); this.scale = scale; this.slowFrom = 0; this.upWait = UP_WAIT_MS; this.raisedAt = -Infinity; }

  /** Feed the timestamp of every drawn frame; returns a step when the scale (or level) should change. */
  frame(now: number): ScaleStep | null {
    const gap = now - this.last;
    const first = !this.last;
    this.last = now;
    if (first || gap <= 0) { this.windowStart = now; this.count = 0; return null; }
    // A stall this long (tab switch, loading) says nothing about drawing.
    if (gap > 250) { this.windowStart = now; this.count = 0; return null; }
    if (this.count < this.window.length) this.window[this.count++] = gap;
    if (now - this.windowStart < WINDOW_MS || this.count < 5) return null;
    const typical = this.typical();
    const even = this.even(typical);
    this.windowStart = now; this.count = 0;
    this.frameMs = typical;
    this.paceMs = Math.min(1000 / 60, Math.max(1000 / 165, Math.min(this.paceMs, typical)));
    return this.judge(now, typical, even);
  }

  /** Mean of the window without its slowest frame. */
  private typical(): number {
    let sum = 0, worst = 0;
    for (let i = 0; i < this.count; i++) { sum += this.window[i]; worst = Math.max(worst, this.window[i]); }
    return (sum - worst) / (this.count - 1);
  }

  /**
   * No refresh was missed: every frame but one took the same time. Slightly over 17 ms and even is a screen
   * of 48 to 59 Hz on time; drawing too slowly for a 60 Hz one shows up as gaps of two refreshes.
   */
  private even(typical: number): boolean {
    let odd = 0;
    for (let i = 0; i < this.count; i++) if (Math.abs(this.window[i] - typical) > typical * 0.3) odd++;
    return odd <= 1;
  }

  private judge(now: number, typical: number, even: boolean): ScaleStep | null {
    const slowScreen = even && typical < 22 && this.paceMs > 15;
    const missed60 = typical > SLOW_MS && !slowScreen;
    const missedPace = !slowScreen && typical > this.paceMs * 1.25 && this.scale > FAST_SCREEN_SCALE;
    if (missed60 || missedPace) {
      this.fastSince = 0;
      if (++this.slow < 2 || now < this.restUntil) return null;
      this.slow = 1;
      return this.stepDown(now, typical, missed60 ? MIN_SCALE : FAST_SCREEN_SCALE, missed60 ? 1000 / 60 : this.paceMs);
    }
    this.slow = 0;
    this.slowFrom = 0;
    if (this.scale >= 1) { this.fastSince = 0; return null; }
    if (!this.fastSince) this.fastSince = now;
    if (now - this.fastSince < this.upWait) return null;
    this.fastSince = 0;
    this.raisedAt = now;
    this.scale = Math.min(1, Math.round((this.scale + 0.05) * 100) / 100);
    return { scale: this.scale };
  }

  private stepDown(now: number, typical: number, floor: number, wanted: number): ScaleStep | null {
    // Slow right after a step up: that was the limit. Wait longer before the next try.
    if (now - this.raisedAt < 3000) { this.upWait = Math.min(60000, this.upWait * 3); this.raisedAt = -Infinity; }
    if (!this.slowFrom) { this.slowFrom = typical; this.slowFromScale = this.scale; }
    if (this.scale > floor) {
      // Cost goes with the area. Frame times come in whole screen refreshes, so never trust a big ratio fully.
      const factor = Math.min(0.95, Math.max(0.82, Math.sqrt(wanted / typical)));
      this.scale = Math.max(floor, Math.round(this.scale * factor * 100) / 100);
      return { scale: this.scale };
    }
    // Only a run from (nearly) full scale down to here can tell whether pixels are what costs the time.
    if (this.slowFromScale < 0.95 || typical < this.slowFrom * 0.93) return { scale: this.scale, lowerLevel: true };
    // They are not: give the sharpness back and leave it alone for a while, longer each time.
    this.slowFrom = 0;
    this.restUntil = now + this.rest;
    this.rest = Math.min(600000, this.rest * 4);
    this.scale = 1;
    return { scale: 1 };
  }
}

const WINDOW_MS = 400;
/** Slower than this is missing 60 fps, not timer noise. */
const SLOW_MS = 17;
/** Steady for this long before trying a sharper picture. */
const UP_WAIT_MS = 4000;
const REST_MS = 30000;
