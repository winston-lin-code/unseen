/**
 * Coarse, deliberately lossy proximity warning for humans.
 *
 * There is no proximity heartbeat and no proximity FOV squeeze. The only
 * warning is the local flashlight flickering (visual, owned by the world) with
 * a quiet electrical crackle (audio, `GameAudio.setFlicker`). Both use this
 * single quantization so neither leaks a continuous distance signal:
 *
 * - Nothing beyond `range` (12 m).
 * - Three steps: ≤4 m (3), ≤8 m (2), ≤12 m (1). Steps drop only after the
 *   distance clears the boundary by `hysteresis`, so edges don't chatter.
 * - Suppressed entirely while the nearest Unseen is crouched and stationary
 *   (ambush stalking stays a surprise).
 * - Raised one step (never extending the range) while the Unseen's hunger is
 *   at or above `hungerBoostAt`: a starving Unseen is felt sooner.
 */
export const PROXIMITY_TUNING = {
  range: 12,
  /** Upper distance (m) of steps 3, 2 and 1. */
  boundaries: [4, 8, 12] as const,
  hysteresis: 0.6,
  /** Entity speed (m/s) under which a crouched entity counts as stationary. */
  stationarySpeed: 0.35,
  hungerBoostAt: 0.7,
};

export type ProximityStep = 0 | 1 | 2 | 3;

export interface ProximityInput {
  /** Horizontal distance to the nearest living Unseen (Infinity if none). */
  distance: number;
  entityCrouching?: boolean;
  /** Smoothed entity ground speed in m/s. */
  entitySpeed?: number;
  entityHunger?: number;
  /** `distanceStep` returned by the previous evaluation (for hysteresis). */
  previousDistanceStep?: ProximityStep;
}

export interface ProximityResult {
  /** Distance-only step (feed back as `previousDistanceStep`). */
  distanceStep: ProximityStep;
  /** Final flicker step after suppression and the hunger boost. */
  step: ProximityStep;
  suppressed: boolean;
}

function stepForDistance(distance: number): ProximityStep {
  if (!Number.isFinite(distance) || distance < 0) return 0;
  const [a, b, c] = PROXIMITY_TUNING.boundaries;
  return distance <= a ? 3 : distance <= b ? 2 : distance <= c ? 1 : 0;
}

export function evaluateProximity(input: ProximityInput): ProximityResult {
  const base = stepForDistance(input.distance);
  const sticky = stepForDistance(input.distance - PROXIMITY_TUNING.hysteresis);
  const prev = input.previousDistanceStep ?? 0;
  const distanceStep = (prev > base ? Math.min(prev, sticky) : base) as ProximityStep;
  const stationary = (input.entitySpeed ?? 0) < PROXIMITY_TUNING.stationarySpeed;
  const suppressed = distanceStep > 0 && !!input.entityCrouching && stationary;
  let step: ProximityStep = suppressed ? 0 : distanceStep;
  if (step > 0 && (input.entityHunger ?? 0) >= PROXIMITY_TUNING.hungerBoostAt) step = Math.min(3, step + 1) as ProximityStep;
  return { distanceStep, step, suppressed };
}
