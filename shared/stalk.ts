/** Stalking is passive. The only client request is to spend the current charge. */
export const STALK_RANGE = 30;
export const STALK_CAST_SECONDS = 10;
export const STALK_REVEAL_SECONDS = 15;
export const STALK_COOLDOWN_MS = 20_000;
export type DreadKind = 'trail' | 'environment' | 'map' | 'double' | 'ceiling' | 'reveal' | 'darkness' | 'silence' | 'mirror' | 'locker';
