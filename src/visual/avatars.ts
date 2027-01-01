/** Player avatars: humans in humanAvatar.ts, the Unseen in unseenAvatar.ts. `update` is allocation free. */
import type { PlayerState } from '../../shared/protocol';
import type { Avatar, AvatarContext } from './avatarBase';
import { HumanAvatar } from './humanAvatar';
import { UnseenAvatar } from './unseenAvatar';

export { Avatar, type AvatarContext, createLanternModel, veilOf, type VeilFields } from './avatarBase';
export { HumanAvatar } from './humanAvatar';
export { UnseenAvatar, unseenManifestTarget } from './unseenAvatar';

/** Resolve only the wardrobe. Physics, mirrors and hits still use the real player. */
export function disguiseSource(player: PlayerState, players: readonly PlayerState[], serverNow: number) {
  const mask = player.disguise;
  if (!mask || player.role !== 'entity' || !player.alive || !(mask.until > serverNow)) return;
  if (mask.sourceId === player.id) return player; // Solo Sandbox preview.
  return players.find(p => p.id === mask.sourceId && p.role === 'human' && p.alive && !p.echo);
}

export function createAvatar(player: PlayerState, ctx: AvatarContext, source?: PlayerState): Avatar {
  if (source) {
    // Copy the seed and uniform once. Subsequent updates receive the wearer's real pose.
    const look: PlayerState = { ...player, role:'human', id:source.id, name:source.name, weapon:source.weapon, flashlightOn:true };
    return new HumanAvatar(look, ctx, source.id);
  }
  return player.role === 'entity' ? new UnseenAvatar(player, ctx) : new HumanAvatar(player, ctx);
}
