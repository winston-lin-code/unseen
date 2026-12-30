/** Player avatars: humans in humanAvatar.ts, the Unseen in unseenAvatar.ts. `update` is allocation free. */
import type { PlayerState } from '../../shared/protocol';
import type { Avatar, AvatarContext } from './avatarBase';
import { HumanAvatar } from './humanAvatar';
import { UnseenAvatar } from './unseenAvatar';

export { Avatar, type AvatarContext, createLanternModel, veilOf, type VeilFields } from './avatarBase';
export { HumanAvatar } from './humanAvatar';
export { UnseenAvatar, unseenManifestTarget } from './unseenAvatar';

export function createAvatar(player: PlayerState, ctx: AvatarContext): Avatar {
  return player.role === 'entity' ? new UnseenAvatar(player, ctx) : new HumanAvatar(player, ctx);
}
