export interface MovementIntent {
  forward: number;
  strafe: number;
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
  yaw: number;
  focus?: boolean;
}

export interface MovementResult {
  dx: number;
  dz: number;
  dtSeconds: number;
  yaw: number;
  crouching: boolean;
}

export function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function normalizeMovementIntent(value: unknown): MovementIntent {
  if (!value || typeof value !== 'object') {
    return { forward:0, strafe:0, sprint:false, crouch:false, jump:false, yaw:0, focus:false };
  }
  const input = value as Record<string, unknown>;
  return {
    forward: Math.max(-1, Math.min(1, finiteNumber(input.forward))),
    strafe: Math.max(-1, Math.min(1, finiteNumber(input.strafe))),
    sprint: input.sprint === true,
    crouch: input.crouch === true,
    jump: input.jump === true,
    yaw: finiteNumber(input.yaw),
    focus: input.focus === true,
  };
}

/** Metres per second at full input. */
export function baseSpeed(role: 'human'|'entity', intent: Pick<MovementIntent,'sprint'|'crouch'>): number {
  return role==='entity' ? (intent.sprint ? 6.7 : 5.8) : (intent.crouch ? 2.2 : (intent.sprint ? 5.4 : 3.8));
}

/** World direction and size (0..1) of the intent. */
export function wishVector(intent: Pick<MovementIntent,'forward'|'strafe'|'yaw'>): { x: number; z: number } {
  const scale = 1 / Math.max(1, Math.hypot(intent.forward, intent.strafe));
  const sin = Math.sin(intent.yaw), cos = Math.cos(intent.yaw);
  return { x: (cos*intent.strafe - sin*intent.forward) * scale, z: (-sin*intent.strafe - cos*intent.forward) * scale };
}

export function calculateMovementDelta(intent: MovementIntent, role: 'human'|'entity', previousInputAt: number, now: number) {
  const dtSeconds = previousInputAt <= 0
    ? 0.05
    : Math.max(0, Math.min(0.1, (now - previousInputAt) / 1000));
  const speed = baseSpeed(role, intent);
  const wish = wishVector(intent);
  return {
    dx: wish.x * speed * dtSeconds,
    dz: wish.z * speed * dtSeconds,
    dtSeconds,
  };
}

export function sanitizeName(value: unknown): string {
  const name = (typeof value === 'string' ? value : '').replace(/[\u0000-\u001F\u007F<>]/g,'').trim().slice(0,16);
  return name || 'Guest';
}

export function sanitizeChat(value: unknown): string {
  return (typeof value === 'string' ? value : '').replace(/[\u0000-\u001F\u007F<>]/g,' ').trim().slice(0,120);
}

export function selectStartRole(roleCounts: Array<'human'|'entity'>): 'human'|'entity' {
  return roleCounts.includes('entity') ? 'entity' : 'human';
}

export function ensureOneEntity(players: Array<{ role:'human'|'entity' }>): void {
  let found = false;
  for (const player of players) {
    if (player.role==='entity') {
      if (found) player.role='human';
      found=true;
    }
  }
  if (!found && players.length>0) players[0].role='entity';
}

export function nextHost(players: Map<string, unknown>, departingId: string): string {
  for (const id of players.keys()) if (id!==departingId) return id;
  return '';
}

export function getRespawnCandidates<T extends { alive: boolean }>(players: readonly T[], respawnEnabled: boolean): T[] {
  return respawnEnabled ? players.filter(player => !player.alive) : [];
}
