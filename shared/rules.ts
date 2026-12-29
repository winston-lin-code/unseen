export function sanitizeName(value: unknown): string {
  const name = String(value ?? '').trim().replace(/[<>]/g,'').slice(0,16);
  return name || 'Guest';
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function distance3D(a:{x:number;y:number;z:number}, b:{x:number;y:number;z:number}): number {
  return Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z);
}

export function canUseCooldown(cooldowns: Map<string, number>, id: string, ability: string, ms: number, now: number): boolean {
  const key=`${id}:${ability}`;
  const until=cooldowns.get(key) ?? 0;
  if(now < until) return false;
  cooldowns.set(key, now+ms);
  return true;
}

export function createRoomCode(random: () => number = Math.random): string {
  const raw=Math.floor(random()*Number.MAX_SAFE_INTEGER).toString(36).toUpperCase();
  return raw.slice(-6).padStart(6,'X');
}
