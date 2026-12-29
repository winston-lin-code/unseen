import * as THREE from 'three';
import type { BlackoutState, MapId, NoiseState, PlayerState, PropState, RoomSnapshot, WardState } from '../shared/protocol';
import { getMap } from '../shared/maps/registry';
import { calculateRenderPixelRatio, shouldReplaceCachedKind } from './clientVisuals';
import { type Avatar, createAvatar, type AvatarContext } from './visual/avatars';
import { BeamDust, EffectsSystem, type EffectKind, type NoiseVisual, NoiseVisuals } from './visual/effects';
import { type BuiltLight, type BuiltMap, buildMapVisuals, disposeMapVisuals, updateMapLights } from './visual/mapBuilder';
import type { MapMood } from './visual/mapMood';
import { blackoutStrengthAt, ObjectiveVisuals } from './visual/objectives';
import { createLanternModel, veilOf } from './visual/avatars';
import { PostFX } from './visual/postfx';
import { PropVisuals } from './visual/props';
import { FrameTimeMonitor, lowerQuality, QUALITY_PROFILES, type QualityLevel, qualityPixelRatio } from './visual/quality';
import { TextureLibrary } from './visual/textures';

export type { QualityLevel } from './visual/quality';
export type VisualEffectKind = EffectKind;

export interface CameraPoseOptions {
  crouching?: boolean;
  /** Camera roll in radians (lean / hit shake). */
  roll?: number;
  /** Added to the base field of view in degrees (sprint kick, flare punch). */
  fovOffset?: number;
  /** Extra vertical offset in metres (head bob). */
  bobY?: number;
}

type NoiseInput = Pick<NoiseState, 'id' | 'position' | 'expiresAt'> & { kind: string };

/**
 * Noise kind as drawn for the local viewer. A decoy must be indistinguishable from real footsteps
 * for humans; only the Unseen (who cast it) sees it marked.
 */
export function displayNoiseKind(kind: string, localRole: PlayerState['role'] | undefined): string {
  if (kind === 'decoy') return localRole === 'entity' ? 'decoy' : 'footsteps';
  return kind;
}

/**
 * Proximity warning step from the Unseen's distance: 0 none, 1 occasional flicker (≤12 m),
 * 2 frequent (≤8 m), 3 stutter (≤4 m). Suppressed while it is crouched and still (ambush).
 */
export function proximityStep(distance: number, crouchedStill: boolean): 0 | 1 | 2 | 3 {
  if (crouchedStill || !(distance < 12)) return 0;
  if (distance < 4) return 3;
  if (distance < 8) return 2;
  return 1;
}

export function shouldRenderFirstPersonAvatar(playerId: string, localId: string) {
  return playerId !== localId;
}

const BASE_FOV = 74;
const STANDING_EYE = 1.65;
const CROUCHED_EYE = 1.05;
/** Real point lights given to map practicals; the rest are emissive fixtures + halos only. */
const MAP_POINT_LIGHTS = 5;
const FLASHLIGHT_INTENSITY = 34;
const FLASHLIGHT_ANGLE = 0.46;
/** Focus beam: narrower, brighter, hotter (burns the Unseen's veil). */
const FOCUS_ANGLE = 0.2;
const FOCUS_BOOST = 2.1;
const GRAB_RANGE = 2.1;
/** Regional ward light: warm, wide, soft falloff. Reuses map point lights (fixed light count). */
const WARD_LIGHT_INTENSITY = 16;
const WARD_LIGHT_COLOR = 0xffb066;
const DEFAULT_WARD_REGION = 14;

interface WardLight { light: THREE.PointLight; wardId: string; level: number; flare: number; dying: number; x: number; z: number; region: number }

/** 0..1 influence of a ward region at a distance (full inside 40 %, fading to the edge). */
export function wardRegionInfluence(distance: number, region: number): number {
  if (!(region > 0) || distance >= region) return 0;
  const inner = region * 0.4;
  if (distance <= inner) return 1;
  const t = (region - distance) / (region - inner);
  return t * t * (3 - 2 * t);
}

export class FacilityWorld {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(BASE_FOV, innerWidth / innerHeight, 0.05, 180);
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  /** Player id -> avatar root group (kept public for callers that inspect avatars). */
  playerMeshes = new Map<string, THREE.Group>();
  propMeshes = new Map<string, THREE.Object3D>();
  noiseMeshes = new Map<string, THREE.Mesh>();
  flashlight = new THREE.SpotLight(0xdfe8ff, FLASHLIGHT_INTENSITY, 32, FLASHLIGHT_ANGLE, 0.5, 1.25);
  /** Real point lights of the current map (flicker is driven internally). */
  flickerLights: THREE.PointLight[] = [];
  clock = new THREE.Clock();

  private readonly textures = new TextureLibrary();
  private readonly hazeTexture = this.textures.hazeNormal();
  private readonly propVisuals = new PropVisuals(this.textures);
  private readonly noiseVisuals = new NoiseVisuals();
  private readonly effects: EffectsSystem;
  private readonly dust = new BeamDust(QUALITY_PROFILES.high.dustMotes);
  private readonly post: PostFX;
  private readonly hemisphereLight = new THREE.HemisphereLight(0xffffff, 0x000000, 0.4);
  private readonly moonLight = new THREE.DirectionalLight(0xffffff, 0.2);
  private readonly grabRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;

  private readonly avatars = new Map<string, Avatar>();
  private readonly avatarStamps = new Map<string, number>();
  private readonly latestPlayers = new Map<string, PlayerState>();
  private playerStamp = 0;
  private latestLocalId = '';
  private localPlayer?: PlayerState;
  private readonly propKinds = new Map<string, PropState['kind']>();
  private readonly propStamps = new Map<string, number>();
  private propStamp = 0;
  private readonly noises = new Map<string, NoiseVisual>();
  private readonly noiseStamps = new Map<string, number>();
  private noiseStamp = 0;

  private built?: BuiltMap;
  private mood!: MapMood;
  private activeMapId: MapId = 'research-facility';

  private quality: QualityLevel = 'medium';
  private autoQuality = true;
  private readonly monitor = new FrameTimeMonitor();
  private renderScale = 1;
  private currentDevicePixelRatio = 0;
  private currentPixelRatio = 0;

  private lastFrameAt = 0;
  private frameDt = 1 / 60;
  private frameIndex = 0;
  private avatarFrame = -1;
  private eyeHeight = STANDING_EYE;
  private lastPoseAt = 0;
  private flashlightOn = true;
  private flashlightPower = 1;
  private entityVision = 0;
  private readonly avatarContext: AvatarContext;
  private readonly objectives: ObjectiveVisuals;
  private serverTimeOffset = 0;
  private lastWorldSnapshot?: RoomSnapshot;
  private worldWards?: readonly WardState[];
  private worldBlackouts?: readonly BlackoutState[];
  private worldPlayers: readonly PlayerState[] = [];
  private readonly lightDim: number[] = [];
  private flashBlackout = 0;
  private focusOverride = false;
  private focus = 0;
  private readonly flashColor = new THREE.Color();
  private readonly focusColor = new THREE.Color(0xfff2cf);
  private readonly wardLights: WardLight[] = [];
  private readonly wardLit = new Map<string, boolean>();
  private readonly baseFog = new THREE.Color();
  private readonly warmFog = new THREE.Color(0x3a2616);
  private readonly coldFog = new THREE.Color(0x04070b);
  private echoVision = 0;
  /** The one extra real light: the local player's carried flame (intensity 0 otherwise). */
  private readonly carrierLight = new THREE.PointLight(0xffa857, 0, 11, 1.6);
  private readonly heldLantern: ReturnType<typeof createLanternModel>;
  private readonly heldOwned: Array<{ dispose(): void }> = [];
  private carry = 0;
  private proximityGlitch = 0;
  private proximityNext = 0;
  private entityStill = 0;
  private readonly entityLast = new THREE.Vector3();
  private entityTracked = false;
  private readonly reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  private readonly flashOffset = new THREE.Vector3(0.2, -0.2, -0.05);
  private readonly flashDir = new THREE.Vector3(0, 0, -1);
  private readonly desiredDir = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.transmissionResolutionScale = 0.5;
    this.renderer.shadowMap.enabled = false;
    container.appendChild(this.renderer.domElement);

    this.camera.position.set(0, STANDING_EYE, 16);
    this.scene.add(this.camera);
    this.scene.add(this.hemisphereLight);
    this.moonLight.position.set(-12, 24, 16);
    this.scene.add(this.moonLight);

    this.flashlight.map = this.textures.flashlightCookie();
    this.flashlight.shadow.camera.near = 0.1;
    this.flashlight.shadow.camera.far = 24;
    this.flashlight.shadow.bias = -0.0004;
    this.flashlight.shadow.normalBias = 0.03;
    this.scene.add(this.flashlight);
    this.scene.add(this.flashlight.target);

    this.avatarContext = { textures: this.textures, refraction: QUALITY_PROFILES[this.quality].refraction, cameraPosition: this.camera.position };
    this.effects = new EffectsSystem(this.scene, this.camera, this.textures);
    this.objectives = new ObjectiveVisuals(this.textures);
    this.carrierLight.castShadow = false;
    this.camera.add(this.carrierLight);
    this.carrierLight.position.set(0.32, -0.38, -0.35);
    this.heldLantern = createLanternModel(this.textures, this.heldOwned);
    this.heldLantern.group.position.set(0.34, -0.42, -0.62);
    this.heldLantern.group.scale.setScalar(0.9);
    this.heldLantern.group.visible = false;
    this.heldLantern.group.traverse((o) => { o.renderOrder = 20; });
    this.camera.add(this.heldLantern.group);
    this.scene.add(this.objectives.root);
    this.scene.add(this.dust.points);
    this.post = new PostFX(this.renderer, this.scene, this.camera);

    this.grabRing = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.7, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xf0dca8, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.grabRing.visible = false;
    this.grabRing.renderOrder = 3;
    this.scene.add(this.grabRing);

    this.loadMap(this.activeMapId);
    this.applyQuality(this.quality);
    addEventListener('resize', () => {
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
      this.syncRendererSize(true);
      this.monitor.reset();
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Quality

  /** Sets render quality: pixel ratio cap, shadows, post-processing, refraction and dust. */
  setQuality(level: QualityLevel) {
    if (level === this.quality) return;
    this.applyQuality(level);
  }

  getQuality() {
    return this.quality;
  }

  /** Auto-downgrade on sustained slow frames is on by default. */
  setAutoQuality(enabled: boolean) {
    this.autoQuality = enabled;
    this.monitor.reset();
  }

  private applyQuality(level: QualityLevel) {
    const profile = QUALITY_PROFILES[level];
    const previous = QUALITY_PROFILES[this.quality];
    this.quality = level;
    const shadows = profile.shadowMapSize > 0;
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.type = profile.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.flashlight.castShadow = shadows;
    if (shadows && this.flashlight.shadow.mapSize.x !== profile.shadowMapSize) {
      this.flashlight.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
      this.flashlight.shadow.map?.dispose();
      this.flashlight.shadow.map = null;
    }
    this.dust.setCount(profile.dustMotes);
    this.post.configure(profile);
    if (previous.refraction !== profile.refraction || this.avatarContext.refraction !== profile.refraction) {
      this.avatarContext.refraction = profile.refraction;
      this.rebuildAvatars();
    }
    // Shadow type/enable changes alter shader programs.
    this.scene.traverse((object) => {
      const material = (object as THREE.Mesh).material;
      if (!material) return;
      for (const m of Array.isArray(material) ? material : [material]) m.needsUpdate = true;
    });
    this.syncRendererSize(true);
    this.monitor.reset();
  }

  private syncRendererSize(force = false) {
    const deviceRatio = window.devicePixelRatio || 1;
    const pixelRatio = qualityPixelRatio(this.quality, calculateRenderPixelRatio(deviceRatio, this.renderScale));
    if (!force && Math.abs(deviceRatio - this.currentDevicePixelRatio) < 0.01 && Math.abs(pixelRatio - this.currentPixelRatio) < 0.01) return;
    this.currentDevicePixelRatio = deviceRatio;
    this.currentPixelRatio = pixelRatio;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(innerWidth, innerHeight);
    this.post.setSize(innerWidth, innerHeight, pixelRatio);
    const bufferHeight = innerHeight * pixelRatio;
    this.effects.setPixelScale(bufferHeight);
    this.dust.material.uniforms.uScale.value = bufferHeight * 0.5;
  }

  private handleFrameVerdict(now: number) {
    const verdict = this.monitor.sample(now);
    if (!verdict) return;
    if (verdict === 'degrade') {
      if (!this.autoQuality) return;
      if (this.quality !== 'low') {
        this.applyQuality(lowerQuality(this.quality));
      } else if (this.renderScale > 0.7) {
        this.renderScale = Math.max(0.7, this.renderScale - 0.1);
        this.syncRendererSize(true);
      }
    } else if (verdict === 'improve' && this.renderScale < 1) {
      // Only the adaptive scale recovers automatically; quality never auto-upgrades (no oscillation).
      this.renderScale = Math.min(1, this.renderScale + 0.05);
      this.syncRendererSize(true);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Map

  setMap(mapId: MapId) {
    if (this.activeMapId === mapId) return;
    this.activeMapId = mapId;
    this.clearDynamicVisuals();
    this.effects.clear();
    this.loadMap(mapId);
  }

  private loadMap(mapId: MapId) {
    if (this.built) disposeMapVisuals(this.built.group);
    const built = buildMapVisuals(getMap(mapId), this.textures, MAP_POINT_LIGHTS);
    this.built = built;
    this.scene.add(built.group);
    this.flickerLights = built.lights.flatMap((entry) => (entry.light ? [entry.light] : []));
    this.lightDim.length = built.lights.length;
    this.lightDim.fill(0);
    const mood = built.mood;
    this.mood = mood;
    this.scene.background = new THREE.Color(mood.background);
    this.scene.fog = new THREE.FogExp2(mood.fogColor, mood.fogDensity);
    this.baseFog.set(mood.fogColor);
    this.wardLights.length = 0;
    this.wardLit.clear();
    this.hemisphereLight.color.set(mood.hemiSky);
    this.hemisphereLight.groundColor.set(mood.hemiGround);
    this.hemisphereLight.intensity = mood.hemiIntensity;
    this.moonLight.color.set(mood.moonColor);
    this.moonLight.intensity = mood.moonIntensity;
    this.moonLight.position.set(mood.moonDirection.x * 30, mood.moonDirection.y * 30, mood.moonDirection.z * 30);
    this.flashlight.color.set(mood.flashlightColor);
    this.flashColor.set(mood.flashlightColor);
    this.renderer.toneMappingExposure = mood.exposure;
    (this.dust.material.uniforms.uColor.value as THREE.Color).set(mood.dustColor);
    const u = this.post.uniforms;
    u.uVignette.value = mood.vignette;
    u.uGrain.value = mood.grain;
    u.uAberration.value = mood.aberration;
  }

  private clearDynamicVisuals() {
    for (const mesh of this.propMeshes.values()) mesh.removeFromParent();
    this.propMeshes.clear();
    this.propKinds.clear();
    this.propStamps.clear();
    for (const visual of this.noises.values()) this.noiseVisuals.dispose(visual);
    this.noises.clear();
    this.noiseMeshes.clear();
    this.noiseStamps.clear();
    this.grabRing.visible = false;
    this.objectives.clear();
    this.lastWorldSnapshot = undefined;
  }

  // ---------------------------------------------------------------------------------------------
  // Objectives (wards, blackouts, revives)

  /**
   * Feeds ward / blackout / channel state to the world. Idempotent: cheap to call every frame, does
   * real work only when the snapshot object changes. Per-frame animation happens in render().
   * `now` is the client clock (Date.now()); the server offset comes from snapshot.serverTime.
   */
  updateWorldState(snapshot: RoomSnapshot, localId: string, now: number) {
    if (snapshot === this.lastWorldSnapshot) return;
    this.lastWorldSnapshot = snapshot;
    this.latestLocalId = localId || this.latestLocalId;
    this.serverTimeOffset = snapshot.serverTime - now;
    this.worldWards = snapshot.wards;
    this.worldBlackouts = snapshot.blackouts;
    this.worldPlayers = snapshot.players;
    const serverNow = now + this.serverTimeOffset;
    this.objectives.syncWards(snapshot.wards, snapshot.players, serverNow);
    this.syncWardLights(snapshot.wards);
    this.objectives.syncBlackouts(snapshot.blackouts, serverNow);
    this.objectives.syncLanterns((snapshot as RoomSnapshot & { lanterns?: Array<{ id: string; position: { x: number; y: number; z: number }; gutterAt: number }> }).lanterns);
  }

  /**
   * Regional light: when the map has wards, its real point lights are re-assigned to the wards
   * (the light count never changes, so no shader recompiles). The practicals they leave keep their
   * emissive fixtures and halos. Kindle = bloom flare; snuff = flicker death.
   */
  private syncWardLights(wards: readonly WardState[] | undefined) {
    if (!wards || !wards.length || !this.built) return;
    if (!this.wardLights.length) {
      const donors: BuiltLight[] = this.built.lights.filter((entry) => !!entry.light);
      for (let i = 0; i < Math.min(wards.length, donors.length); i++) {
        const entry = donors[i];
        const light = entry.light!;
        entry.light = undefined;
        entry.glowBase *= 1.15;
        light.color.set(WARD_LIGHT_COLOR);
        light.decay = 1.4;
        this.wardLights.push({ light, wardId: wards[i].id, level: wards[i].lit ? 1 : 0, flare: 0, dying: 0, x: 0, z: 0, region: DEFAULT_WARD_REGION });
      }
    }
    for (const wl of this.wardLights) {
      const ward = wards.find((w) => w.id === wl.wardId);
      if (!ward) continue;
      const region = (ward as WardState & { region?: number }).region;
      wl.region = typeof region === 'number' && region > 0 ? region : DEFAULT_WARD_REGION;
      wl.x = ward.position.x; wl.z = ward.position.z;
      wl.light.position.set(ward.position.x, ward.position.y + 2.4, ward.position.z);
      wl.light.distance = wl.region * 1.25;
    }
    for (const ward of wards) {
      const before = this.wardLit.get(ward.id);
      if (before !== undefined && before !== ward.lit) {
        const wl = this.wardLights.find((l) => l.wardId === ward.id);
        if (ward.lit) {
          if (wl) wl.flare = 1;
          this.effects.play('flare', { x: ward.position.x, y: ward.position.y + 1.4, z: ward.position.z });
        } else if (wl) {
          wl.dying = 1.3;
        }
      }
      this.wardLit.set(ward.id, ward.lit);
    }
  }

  /** Echo ping marker: pillar of light at the Unseen's position for 4 s. */
  showPing(position: { x: number; y: number; z: number }) {
    this.objectives.showPing(position);
  }

  private updateWardLights(dt: number, time: number, serverNow: number) {
    let warm = 0;
    let cold = 0;
    const cx = this.camera.position.x, cz = this.camera.position.z;
    const wards = this.worldWards;
    for (const wl of this.wardLights) {
      let lit = false;
      if (wards) for (const w of wards) if (w.id === wl.wardId) { lit = w.lit; break; }
      wl.level += ((lit ? 1 : 0) - wl.level) * Math.min(1, dt * (lit ? 2.2 : wl.dying > 0 ? 1.2 : 3));
      wl.flare = Math.max(0, wl.flare - dt * 1.1);
      wl.dying = Math.max(0, wl.dying - dt);
      const death = wl.dying > 0 && !this.reducedMotion ? (Math.sin(time * 61 + wl.x) > 0.2 ? 1.6 : 0.05) : 1;
      const black = blackoutStrengthAt(this.worldBlackouts, wl.x, wl.z, serverNow);
      const breathe = this.reducedMotion ? 1 : 0.92 + 0.08 * Math.sin(time * 2.1 + wl.z);
      wl.light.intensity = WARD_LIGHT_INTENSITY * (wl.level * breathe + wl.flare * 1.8) * death * (1 - black * 0.95);
      const influence = wardRegionInfluence(Math.hypot(cx - wl.x, cz - wl.z), wl.region);
      if (lit) warm = Math.max(warm, influence * wl.level * (1 - black));
      else cold = Math.max(cold, influence * (1 - wl.level));
    }
    // Warm fog and fill in a lit region; colder, darker air where a ward has been snuffed.
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) fog.color.copy(this.baseFog).lerp(this.warmFog, warm * 0.55).lerp(this.coldFog, cold * 0.45 * (1 - warm));
    return 1 + warm * 0.25 - cold * 0.18;
  }

  private updateCarriedFlame(dt: number, time: number) {
    const local = this.localPlayer;
    const carrying = !!local && local.alive && !!veilOf(local).lantern;
    this.carry += ((carrying ? 1 : 0) - this.carry) * Math.min(1, dt * 8);
    const flick = this.reducedMotion ? 1 : 0.86 + 0.14 * Math.sin(time * 17) * Math.sin(time * 6.1);
    this.carrierLight.intensity = 7 * this.carry * flick;
    this.heldLantern.group.visible = this.carry > 0.02;
    if (this.heldLantern.group.visible) {
      this.heldLantern.group.position.y = -0.42 - (1 - this.carry) * 0.3 + (this.reducedMotion ? 0 : Math.sin(time * 2.2) * 0.008);
      this.heldLantern.flame.opacity = 0.9 * flick;
      this.heldLantern.glass.emissiveIntensity = 2.4 * flick;
    }
  }

  /**
   * Proximity warning: the local human's torch flickers when the Unseen is near. Coarse steps,
   * stronger with its hunger, silent while it crouches still. Reduced motion: soft dim pulses.
   */
  private proximityFactor(dt: number, time: number) {
    const local = this.localPlayer;
    if (!local || local.role !== 'human' || !local.alive) { this.proximityGlitch = 0; return 1; }
    let entity: PlayerState | undefined;
    for (const p of this.latestPlayers.values()) if (p.role === 'entity') { entity = p; break; }
    if (!entity) { this.entityTracked = false; return 1; }
    const moved = this.entityTracked ? Math.hypot(entity.position.x - this.entityLast.x, entity.position.z - this.entityLast.z) : 1;
    this.entityLast.set(entity.position.x, entity.position.y, entity.position.z);
    this.entityTracked = true;
    this.entityStill = entity.crouching && moved < 0.01 ? this.entityStill + dt : 0;
    const distance = Math.hypot(entity.position.x - local.position.x, entity.position.z - local.position.z);
    const step = proximityStep(distance, this.entityStill > 0.5);
    if (step === 0) return 1;
    const hunger = Math.max(0, Math.min(1, entity.hunger ?? 0));
    if (this.reducedMotion) return 1 - (0.08 * step + 0.06 * hunger) * (0.5 + 0.5 * Math.sin(time * 1.6));
    if (step === 3) return 0.35 + 0.65 * Math.abs(Math.sin(time * (38 + hunger * 20))) * (Math.sin(time * 9) > -0.3 ? 1 : 0.2);
    if (time > this.proximityNext) {
      const gap = step === 2 ? 0.7 + Math.random() * 1.1 : 2.6 + Math.random() * 3.4;
      this.proximityNext = time + gap / (1 + hunger * 0.8);
      this.proximityGlitch = time + 0.08 + Math.random() * (step === 2 ? 0.22 : 0.12);
    }
    return time < this.proximityGlitch ? 0.2 + 0.4 * Math.abs(Math.sin(time * 80)) : 1;
  }

  /** Immediate local feedback for the held focus beam (server `focusing` remains authoritative). */
  setFocusBeam(on: boolean) {
    this.focusOverride = on;
  }

  // ---------------------------------------------------------------------------------------------
  // Players

  /** Idempotent; safe to call every frame with interpolated players. Allocates only for new ids. */
  updatePlayers(players: PlayerState[], localId: string, now: number) {
    this.latestLocalId = localId;
    this.localPlayer = undefined;
    const stamp = ++this.playerStamp;
    for (const player of players) {
      let avatar = this.avatars.get(player.id);
      if (avatar && !avatar.matches(player)) {
        this.removeAvatar(player.id);
        avatar = undefined;
      }
      if (!avatar) {
        avatar = createAvatar(player, this.avatarContext);
        this.scene.add(avatar.group);
        this.avatars.set(player.id, avatar);
        this.playerMeshes.set(player.id, avatar.group);
      }
      this.avatarStamps.set(player.id, stamp);
      this.latestPlayers.set(player.id, player);
      if (player.id === localId) this.localPlayer = player;
    }
    for (const id of this.avatars.keys()) {
      if (this.avatarStamps.get(id) !== stamp) this.removeAvatar(id);
    }
    // Position immediately so callers that render right after see the new state.
    for (const [id, avatar] of this.avatars) {
      const player = this.latestPlayers.get(id);
      if (player) avatar.place(player, shouldRenderFirstPersonAvatar(id, localId));
    }
  }

  /** Per-frame avatar animation (manifest shimmer, gait). Called by render(); safe to call directly. */
  updatePlayerEffects(now: number, localId: string) {
    if (this.avatarFrame === this.frameIndex) return;
    this.avatarFrame = this.frameIndex;
    const time = this.clock.elapsedTime;
    for (const [id, avatar] of this.avatars) {
      const player = this.latestPlayers.get(id);
      if (player) avatar.update(player, now, time, this.frameDt, shouldRenderFirstPersonAvatar(id, localId));
    }
  }

  private removeAvatar(id: string) {
    this.avatars.get(id)?.dispose();
    this.avatars.delete(id);
    this.avatarStamps.delete(id);
    this.latestPlayers.delete(id);
    this.playerMeshes.delete(id);
  }

  private rebuildAvatars() {
    for (const id of [...this.avatars.keys()]) {
      const player = this.latestPlayers.get(id);
      this.avatars.get(id)?.dispose();
      this.avatars.delete(id);
      this.playerMeshes.delete(id);
      if (!player) continue;
      const avatar = createAvatar(player, this.avatarContext);
      this.scene.add(avatar.group);
      this.avatars.set(id, avatar);
      this.playerMeshes.set(id, avatar.group);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Props

  /** Idempotent; safe to call every frame. Prop geometry/materials are shared per kind. */
  updateProps(props: PropState[]) {
    const stamp = ++this.propStamp;
    const local = this.localPlayer;
    const carrying = !!local?.carrying;
    let nearest: PropState | undefined;
    let nearestDistance = GRAB_RANGE;
    for (const prop of props) {
      let mesh = this.propMeshes.get(prop.id);
      if (mesh && shouldReplaceCachedKind(this.propKinds.get(prop.id), prop.kind)) {
        mesh.removeFromParent();
        mesh = undefined;
      }
      if (!mesh) {
        mesh = this.propVisuals.create(prop.kind);
        this.scene.add(mesh);
        this.propMeshes.set(prop.id, mesh);
        this.propKinds.set(prop.id, prop.kind);
      }
      this.propStamps.set(prop.id, stamp);
      mesh.position.set(prop.position.x, prop.position.y, prop.position.z);
      mesh.rotation.y = prop.rotation;
      if (local && local.alive && !carrying && prop.carrierId === undefined) {
        const distance = Math.hypot(prop.position.x - local.position.x, prop.position.z - local.position.z);
        if (distance < nearestDistance) { nearestDistance = distance; nearest = prop; }
      }
    }
    for (const id of this.propMeshes.keys()) {
      if (this.propStamps.get(id) === stamp) continue;
      this.propMeshes.get(id)?.removeFromParent();
      this.propMeshes.delete(id);
      this.propKinds.delete(id);
      this.propStamps.delete(id);
    }
    if (nearest) {
      this.grabRing.position.set(nearest.position.x, 0.04, nearest.position.z);
      const size = nearest.kind === 'barrier' || nearest.kind === 'case' ? 1.5 : nearest.kind === 'bottle' ? 0.6 : 1.05;
      this.grabRing.scale.set(size, 1, size);
      this.grabRing.visible = true;
    } else {
      this.grabRing.visible = false;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Noises

  updateNoises(noises: NoiseInput[]) {
    const stamp = ++this.noiseStamp;
    const now = Date.now();
    const role = this.localPlayer?.role;
    for (const raw of noises) {
      const kind = displayNoiseKind(raw.kind, role);
      const noise = kind === raw.kind ? raw : { id: raw.id, position: raw.position, expiresAt: raw.expiresAt, kind };
      let visual = this.noises.get(noise.id);
      if (visual && visual.mesh.userData.kind !== noise.kind) {
        this.noiseVisuals.dispose(visual);
        visual = undefined;
      }
      if (!visual) {
        visual = this.noiseVisuals.create(noise.kind, now, noise.expiresAt);
        visual.mesh.userData.kind = noise.kind;
        this.scene.add(visual.mesh);
        this.noises.set(noise.id, visual);
        this.noiseMeshes.set(noise.id, visual.mesh);
        if (noise.kind === 'whisper' || noise.kind === 'disturb') this.effects.play(noise.kind, noise.position);
      }
      visual.expiresAt = noise.expiresAt;
      visual.mesh.position.set(noise.position.x, 0.06, noise.position.z);
      this.noiseStamps.set(noise.id, stamp);
    }
    for (const id of this.noises.keys()) {
      if (this.noiseStamps.get(id) === stamp) continue;
      const visual = this.noises.get(id);
      if (visual) this.noiseVisuals.dispose(visual);
      this.noises.delete(id);
      this.noiseMeshes.delete(id);
      this.noiseStamps.delete(id);
    }
  }

  updateNoiseEffects(now: number) {
    for (const visual of this.noises.values()) this.noiseVisuals.update(visual, now);
  }

  // ---------------------------------------------------------------------------------------------
  // Effects, flashlight, camera

  /** Short visual effect. Without a position it plays just in front of the camera. */
  playEffect(kind: VisualEffectKind, position?: { x: number; y: number; z: number }) {
    this.camera.updateMatrixWorld();
    this.effects.play(kind, position);
  }

  setFlashlight(on: boolean) {
    if (on && !this.flashlightOn) this.flashlightPower = 0.15;
    this.flashlightOn = on;
  }

  setCameraPose(p: { x: number; y: number; z: number }, yaw: number, pitch: number, opts: CameraPoseOptions = {}) {
    const now = performance.now();
    const dt = this.lastPoseAt ? Math.min(0.1, (now - this.lastPoseAt) / 1000) : 1;
    this.lastPoseAt = now;
    const target = opts.crouching ? CROUCHED_EYE : STANDING_EYE;
    this.eyeHeight += (target - this.eyeHeight) * Math.min(1, dt * 12);
    this.camera.position.set(p.x, p.y + this.eyeHeight + (opts.bobY ?? 0), p.z);
    this.camera.rotation.set(pitch, yaw, opts.roll ?? 0, 'YXZ');
    const fov = BASE_FOV + (opts.fovOffset ?? 0);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  setCameraPosition(p: { x: number; y: number; z: number }, yaw: number, pitch: number, crouching = false) {
    this.setCameraPose(p, yaw, pitch, { crouching });
  }

  private updateFlashlight(dt: number, time: number) {
    this.camera.updateMatrixWorld();
    this.scratch.copy(this.flashOffset).applyMatrix4(this.camera.matrixWorld);
    this.desiredDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    // A little lag behind the view: the beam feels hand-held.
    this.flashDir.lerp(this.desiredDir, 1 - Math.exp(-dt * 16)).normalize();
    this.flashlight.position.copy(this.scratch);
    this.flashlight.target.position.copy(this.scratch).addScaledVector(this.flashDir, 6);
    this.flashlight.target.updateMatrixWorld();

    const local = this.localPlayer;
    const focusing = this.flashlightOn && local?.role === 'human' && !veilOf(local).lantern && (this.focusOverride || !!veilOf(local).focusing);
    this.focus += ((focusing ? 1 : 0) - this.focus) * Math.min(1, dt * 14);
    this.flashlight.angle = FLASHLIGHT_ANGLE + (FOCUS_ANGLE - FLASHLIGHT_ANGLE) * this.focus;
    this.flashlight.distance = 32 + this.focus * 8;
    this.flashlight.color.copy(this.flashColor).lerp(this.focusColor, this.focus);
    const serverNow = Date.now() + this.serverTimeOffset;
    const blackout = blackoutStrengthAt(this.worldBlackouts, this.camera.position.x, this.camera.position.z, serverNow);
    this.flashBlackout += (blackout - this.flashBlackout) * Math.min(1, dt * (blackout > this.flashBlackout ? 8 : 2));
    const targetPower = this.flashlightOn ? 1 : 0;
    this.flashlightPower += (targetPower - this.flashlightPower) * Math.min(1, dt * (this.flashlightOn ? 14 : 22));
    // Random brown-outs are gone: any torch flicker now means the Unseen is near (proximityFactor).
    const glitch = 1;
    // Intensity, never `visible`: toggling visibility changes light counts and recompiles shaders.
    // Inside a blackout the torch sputters near-dead.
    const sputter = this.flashBlackout > 0.01 ? 1 - this.flashBlackout * (0.92 - 0.25 * Math.max(0, Math.sin(time * 37)) * (Math.sin(time * 5.3) > 0.6 ? 1 : 0)) : 1;
    const proximity = this.proximityFactor(dt, time);
    this.flashlight.intensity = FLASHLIGHT_INTENSITY * (1 + (FOCUS_BOOST - 1) * this.focus) * this.flashlightPower * glitch * sputter * proximity;

    const dust = this.dust.material.uniforms;
    dust.uTime.value = time;
    (dust.uOrigin.value as THREE.Vector3).copy(this.scratch);
    (dust.uDir.value as THREE.Vector3).copy(this.flashDir);
    dust.uCos.value = Math.cos(this.flashlight.angle * 0.92);
    dust.uBeam.value = this.flashlightPower * glitch * sputter * proximity * (1 + this.focus * 0.6);
  }

  // ---------------------------------------------------------------------------------------------
  // Frame

  render() {
    if (document.visibilityState !== 'visible') {
      this.monitor.reset();
      this.lastFrameAt = 0;
      return;
    }
    // Keep drawing while another window has focus (voice chat, second monitor), but don't let
    // background throttling drive the automatic quality downgrade.
    if (!document.hasFocus()) this.monitor.reset();
    const frameTime = performance.now();
    this.frameDt = this.lastFrameAt ? Math.min(0.1, Math.max(0, (frameTime - this.lastFrameAt) / 1000)) : 1 / 60;
    this.lastFrameAt = frameTime;
    this.frameIndex++;
    if (Math.abs((window.devicePixelRatio || 1) - this.currentDevicePixelRatio) > 0.01) {
      this.syncRendererSize(true);
      this.monitor.reset();
    }
    this.handleFrameVerdict(frameTime);

    const dt = this.frameDt;
    const time = this.clock.getElapsedTime();
    const now = Date.now();

    const serverNow = now + this.serverTimeOffset;
    this.avatarContext.serverNow = serverNow;
    this.avatarContext.entityVision = this.entityVision;
    this.updatePlayerEffects(now, this.latestLocalId);
    this.updateNoiseEffects(now);
    if (this.built) {
      const lights = this.built.lights;
      for (let i = 0; i < lights.length; i++) {
        const p = lights[i].planned.position;
        const target = blackoutStrengthAt(this.worldBlackouts, p.x, p.z, serverNow);
        const current = this.lightDim[i] ?? 0;
        this.lightDim[i] = current + (target - current) * Math.min(1, dt * (target > current ? 6 : 1.5));
        lights[i].dim = this.lightDim[i];
      }
      updateMapLights(lights, time);
    }
    const regionFill = this.wardLights.length ? this.updateWardLights(dt, time, serverNow) : 1;
    this.objectives.syncRevives(this.worldPlayers, serverNow);
    this.objectives.update(dt, time, this.reducedMotion, serverNow);
    this.updateCarriedFlame(dt, time);
    this.updateFlashlight(dt, time);

    const local = this.localPlayer;
    const entityTarget = local?.role === 'entity' ? 1 : 0;
    this.entityVision += (entityTarget - this.entityVision) * Math.min(1, dt * 3);
    // Predator sense lifts the world for the Unseen: never darker than the human view.
    const echo = !!local && !!(local as PlayerState & { echo?: boolean }).echo;
    this.echoVision += ((echo ? 1 : 0) - this.echoVision) * Math.min(1, dt * 3);
    this.avatarContext.echoVision = this.echoVision;
    this.hemisphereLight.intensity = this.mood.hemiIntensity * (1 + this.entityVision * 0.6 + this.echoVision * 0.4) * regionFill;
    this.effects.lowHealth = local && local.role === 'human' && local.alive && local.health < 45 ? (45 - Math.max(0, local.health)) / 45 : 0;
    this.effects.update(dt, time);
    this.hazeTexture.offset.set(time * 0.06, -time * 0.14);

    if (this.grabRing.visible) {
      this.grabRing.material.opacity = 0.32 + Math.sin(time * 4.2) * 0.14;
    }

    if (this.post.enabled) {
      const u = this.post.uniforms;
      u.uTime.value = time;
      u.uPulse.value = this.effects.pulse;
      u.uDesaturate.value = Math.min(1, this.effects.desaturate * 0.85 + (local && !local.alive && !echo ? 0.55 : 0));
      u.uEcho.value = this.echoVision;
      u.uEntityVision.value = this.entityVision;
      u.uDamage.value = this.effects.screenDamage * 0.6;
      this.post.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
