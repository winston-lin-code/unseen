/**
 * Render quality profiles and a frame-time monitor. Pure module: no DOM or WebGL access,
 * so it can be unit tested in Node.
 */
export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualityProfile {
  level: QualityLevel;
  /** Upper bound for renderer pixel ratio at this level. */
  maxPixelRatio: number;
  /** Composer post-processing (vignette, grain, aberration, grade). */
  postProcessing: boolean;
  /** MSAA samples of the post-processing render target. */
  msaaSamples: number;
  bloom: boolean;
  /** Flashlight shadow map size; 0 disables shadows. */
  shadowMapSize: number;
  softShadows: boolean;
  /** Use real screen-space refraction (MeshPhysicalMaterial transmission) for the Unseen. */
  refraction: boolean;
  dustMotes: number;
}

export const QUALITY_PROFILES: Record<QualityLevel, QualityProfile> = {
  low: {
    level: 'low', maxPixelRatio: 1, postProcessing: false, msaaSamples: 0, bloom: false,
    shadowMapSize: 0, softShadows: false, refraction: false, dustMotes: 160,
  },
  medium: {
    level: 'medium', maxPixelRatio: 1.25, postProcessing: true, msaaSamples: 2, bloom: false,
    shadowMapSize: 512, softShadows: false, refraction: true, dustMotes: 360,
  },
  high: {
    level: 'high', maxPixelRatio: 1.5, postProcessing: true, msaaSamples: 4, bloom: true,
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

/** Caps a pixel ratio (already adjusted by the adaptive render scale) to the profile limit. */
export function qualityPixelRatio(level: QualityLevel, adaptiveRatio: number) {
  const safe = Number.isFinite(adaptiveRatio) && adaptiveRatio > 0 ? adaptiveRatio : 1;
  return Math.max(0.6, Math.min(QUALITY_PROFILES[level].maxPixelRatio, safe));
}

export type FrameVerdict = 'degrade' | 'improve' | null;

/**
 * Rolling-window frame time average. Feed it the timestamp of every rendered frame.
 * Long gaps (tab switch, pointer-lock dialogs) reset the window instead of counting as slow.
 */
export class FrameTimeMonitor {
  private windowStart = 0;
  private lastFrame = 0;
  private frames = 0;
  private slowWindows = 0;
  private fastWindows = 0;
  /** Last measured average frame time in ms (0 until one window completes). */
  averageMs = 0;

  constructor(
    private readonly windowMs = 2500,
    private readonly slowMs = 21,
    private readonly fastMs = 15.5,
    private readonly slowWindowsToDegrade = 2,
    private readonly fastWindowsToImprove = 4,
  ) {}

  reset() {
    this.windowStart = 0;
    this.lastFrame = 0;
    this.frames = 0;
    this.slowWindows = 0;
    this.fastWindows = 0;
  }

  sample(now: number): FrameVerdict {
    if (this.lastFrame && now - this.lastFrame > 400) {
      // A stall that long is not representative of steady-state rendering cost.
      this.windowStart = 0;
    }
    this.lastFrame = now;
    if (!this.windowStart) {
      this.windowStart = now;
      this.frames = 0;
      return null;
    }
    this.frames++;
    const elapsed = now - this.windowStart;
    if (elapsed < this.windowMs) return null;
    this.averageMs = elapsed / Math.max(1, this.frames);
    this.windowStart = now;
    this.frames = 0;
    if (this.averageMs > this.slowMs) {
      this.fastWindows = 0;
      if (++this.slowWindows >= this.slowWindowsToDegrade) {
        this.slowWindows = 0;
        return 'degrade';
      }
      return null;
    }
    this.slowWindows = 0;
    if (this.averageMs < this.fastMs) {
      if (++this.fastWindows >= this.fastWindowsToImprove) {
        this.fastWindows = 0;
        return 'improve';
      }
    } else {
      this.fastWindows = 0;
    }
    return null;
  }
}
