// Inline SVG icon set for the HUD: one 24-unit grid, one stroke weight, drawn in currentColor.
import type { ToolKind } from '../../shared/wave3';

const PATHS = {
  // Vitals
  heart: '<path d="M12 20S4 14.8 4 9.3A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.3C20 14.8 12 20 12 20Z"/>',
  battery: '<rect x="3" y="7.5" width="15.5" height="9" rx="1.5"/><path d="M21 10.5v3M6.5 10.5v3M10 10.5v3"/>',
  veil: '<path d="M3 12s3.4-5.5 9-5.5S21 12 21 12s-3.4 5.5-9 5.5S3 12 3 12Z"/><path d="M5 19 19 5"/>',
  hunger: '<path d="M4 7c2.6 1.4 5.300 2 8 2s5.400-.6 8-2l-2.600 8-2.400-3.400L12 17l-3-5.400L6.600 15Z"/>',
  // Humans
  hand: '<path d="M7.500 12.500V6.800a1.400 1.400 0 0 1 2.800 0V11 5.200a1.400 1.400 0 0 1 2.800 0V11 6.500a1.400 1.400 0 0 1 2.800 0V12l.900-1.600a1.400 1.400 0 0 1 2.500 1.300L17 17.200A5.500 5.500 0 0 1 12.200 20h-.700a5 5 0 0 1-4-2.200L4.300 13.500a1.400 1.400 0 0 1 2.200-1.700Z"/>',
  flame: '<path d="M12 3c.6 3.600 5.500 5.600 5.500 11A5.500 5.500 0 0 1 6.500 14c0-2.300 1.200-3.800 2.300-5 .4 1.400 1 2 1.700 2.400C10.300 8.200 10.700 5.300 12 3Z"/>',
  revive: '<path d="M12 20S4 14.800 4 9.300A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 8 2.300C20 14.800 12 20 12 20Z"/><path d="M12 10v5M9.500 12.500h5"/>',
  bind: '<path d="M10 14a4 4 0 0 1 0-5.700l2-2A4 4 0 0 1 17.700 12l-1 1"/><path d="M14 10a4 4 0 0 1 0 5.700l-2 2A4 4 0 0 1 6.300 12l1-1"/>',
  focus: '<path d="M4 9.500v5l4 1.200V8.300ZM8 8.300 20 4M8 15.700 20 20M11.500 12H20"/>',
  flare: '<path d="m5 20 7.500-9M12.500 11 12 5.500M12.500 11l5-3.500M12.500 11l6 1.500M12.500 11 8 7.500M12.500 11l3 5"/>',
  torch: '<path d="M4.500 17.200 11 10.700l2.800 2.800-6.500 6.500a2 2 0 0 1-2.800-2.800ZM11 10.700l.7-3.200 5.300 5.300-3.200.700M16 4.500 16.500 3M19 7.500l1.800-1.600M20 11h1.500"/>',
  motion: '<path d="M12 12 17.500 6.500"/><path d="M19.300 8.300A8.300 8.300 0 1 1 15.700 4.700M15.300 10.200A3.800 3.800 0 1 1 13.800 8.700"/>',
  radio: '<rect x="7" y="8.500" width="10" height="12" rx="1.500"/><path d="M9.500 8.500V3M10 12h4M10 15h4M10 18h1.500"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3M9 21h6"/>',
  micOff: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3M9 21h6M4 4l16 16"/>',
  ping: '<circle cx="12" cy="12" r="2"/><path d="M8 16a5.700 5.700 0 0 1 0-8M16 8a5.700 5.700 0 0 1 0 8M5 19A9.900 9.900 0 0 1 5 5M19 5a9.900 9.900 0 0 1 0 14"/>',
  throw: '<path d="M4 17c1.500-6 6-9 12-8.500M12.500 4.500 17 8.500 13 13"/><path d="M4 20h7"/>',
  drop: '<path d="M12 4v10M8 10.500l4 4 4-4M5 19h14"/>',
  machine: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  // Tools
  camera: '<path d="M4 8h3.500L9 5.500h6L16.500 8H20v11H4Z"/><circle cx="12" cy="13" r="3.300"/>',
  scanner: '<rect x="5" y="4" width="14" height="16" rx="1.500"/><path d="M8 14.500a4 4 0 0 1 8 0M12 14.500l2-2.500M8 17.500h8"/>',
  medkit: '<rect x="3.500" y="8" width="17" height="11.500" rx="1.500"/><path d="M9 8V5h6v3M12 11v5.500M9.200 13.700h5.600"/>',
  spareBattery: '<rect x="7" y="5.500" width="10" height="15" rx="1.500"/><path d="M10 3.500h4M12.700 8.500 10 13h4l-2.700 4.500"/>',
  // Soldiers
  fire: '<circle cx="12" cy="12" r="6"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>',
  reload: '<path d="M19 12a7 7 0 1 1-2.200-5.100M17.500 3v4.500H13"/>',
  swap: '<path d="M5 9h13M14.500 5.500 18 9l-3.500 3.500M19 15H6M9.500 11.500 6 15l3.500 3.500"/>',
  // The Unseen
  slash: '<path d="M6 4c.5 5.500-.5 10-3 14M12.500 4c.5 6-.7 11.500-4 16M19 4c.5 6-.7 11.500-4 16"/>',
  cling: '<path d="M4 3v18M4 8h5M4 16h5M9 8c5 0 4 8 0 8M13 9.500 18 6M13.500 12H20M13 14.500l5 3.500"/>',
  stab: '<path d="M19 3 9.500 12.500M9.500 12.500l2 2L21 5l-2-2M7 11l6 6M8.500 15.500 4 20"/>',
  bomb: '<path d="M4 14 13 5l6 6-9 9zM16 8l3-3M19 5l1.500-1.500M7 11l6 6"/>',
  sense: '<path d="M2.500 12S6 6 12 6s9.500 6 9.500 6S18 18 12 18 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>',
  alarm: '<path d="M4 8h5v8H4zM9 12h2M13 12h2M17 12h2M21 12h.5M5 4v1M8 4v1"/>',
  pounce: '<path d="M4 19c1-8 6-12 13-11.500M13 4l4.500 3.700L14 12.500M16 17l4-1M15 20l4.500 0"/>',
  snuff: '<path d="M12 3c.6 3.600 5.500 5.600 5.500 11A5.500 5.500 0 0 1 6.500 14c0-2.300 1.200-3.800 2.300-5 .4 1.400 1 2 1.700 2.400C10.300 8.200 10.700 5.300 12 3Z"/><path d="M4 4l16 17"/>',
  blackout: '<path d="M9.500 17.500h5M10 20.500h4M8 13.500a5.500 5.500 0 1 1 8 0c-1 1.100-1.500 2-1.500 4h-5c0-2-.5-2.900-1.500-4Z"/><path d="M4 3l16 18"/>',
  footsteps: '<path d="M7.500 13.500c-2 0-3-2.500-3-5S5.500 4 7 4s2.500 2 2.500 4.500-.5 5-2 5ZM5.500 16h3.500c0 2-.500 3-1.700 3s-1.800-1-1.800-3ZM16.500 15.500c-2 0-2.500-2-2.500-4.500S15 6.500 16.500 6.500 19.500 9 19.500 11s-1 4.500-3 4.500ZM15 18h3.500c0 2-.6 3-1.800 3s-1.700-1-1.700-3Z"/>',
  reveal: '<path d="M3 12s3.400-5.500 9-5.500S21 12 21 12s-3.400 5.500-9 5.500S3 12 3 12Z"/><circle cx="12" cy="12" r="2.500"/>',
  mimic: '<path d="M4 9c2-1.500 4-1.700 5.500-.5C11 7.300 13 7.500 15 9c-1.500 4-3.300 5.500-5.500 5.500S5.500 13 4 9ZM17.500 8a7 7 0 0 1 0 8M20 5.500a11 11 0 0 1 0 13"/>',
  whisper: '<path d="M4 9c2-1.500 4-1.700 5.500-.5C11 7.300 13 7.500 15 9c-1.500 4-3.300 5.500-5.500 5.500S5.500 13 4 9ZM17.500 10h3.500M17 13h2.500"/>',
  disturb: '<path d="m8 9 7-2.500 3.500 6.500-7 3ZM4 8.500 3 11M5 14.500 4.500 17M20 6l1-2.500M20.500 17l1 1.500M9 20l5 1"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): string {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}

const TOOL_ICONS: Record<ToolKind, IconName> = { camera: 'camera', scanner: 'scanner', medkit: 'medkit', battery: 'spareBattery' };
export const toolIcon = (tool: ToolKind | undefined): IconName => (tool && TOOL_ICONS[tool]) || 'camera';

/** Keycap label (which follows the moment, see resolveKeycaps) to picture. */
const LABEL_ICONS: Record<string, IconName> = {
  Use: 'hand', Take: 'flame', Place: 'flame', Light: 'torch', 'Pick up': 'flame', Grab: 'hand', Drop: 'drop', Bind: 'bind', Revive: 'revive',
  Focus: 'focus', Flare: 'flare', Throw: 'throw', Scan: 'motion', Radio: 'radio', Ping: 'ping',
  Camera: 'camera', 'Scan+': 'scanner', Medkit: 'medkit', Battery: 'spareBattery', Tool: 'camera',
  Fire: 'fire', Reload: 'reload', Swap: 'swap',
  Slash: 'slash', Leap: 'pounce', Stab: 'stab', Bomb: 'bomb', Sense: 'sense', Alarm: 'alarm', Snuff: 'snuff', Start: 'machine', Wreck: 'machine', Feed: 'hunger', Blackout: 'blackout',
  Decoy: 'footsteps', Reveal: 'reveal', Mimic: 'mimic', Disturb: 'disturb',
};
/** `use` is the E key: there "Light" means kindling a ward, not the torch. */
export function keycapIcon(label: string, slot?: string): IconName {
  if (slot === 'use' && label === 'Light') return 'flame';
  if (slot === 'disturb') return 'disturb';
  return LABEL_ICONS[label] ?? 'hand';
}
