import { DoorVisuals } from './visual/doors';
import * as THREE from 'three';
import type { BlackoutState, ShotVisual, MapId, NoiseState, PlayerState, PropState, RoomSnapshot, WardState } from '../shared/protocol';
import { GlassShards } from './visual/shatter';
import { getMap } from '../shared/maps/registry';
import { isSoloSandbox } from './clientInput';
import { shouldReplaceCachedKind } from './clientVisuals';
import { type Avatar, createAvatar, disguiseSource, type AvatarContext } from './visual/avatars';
import { BeamDust, EffectsSystem, type EffectKind, type NoiseVisual, NoiseVisuals } from './visual/effects';
import { Atmosphere, installGroundMist, type PlaceEvent } from './visual/atmosphere';
import { applyLightStutter, type BuiltLight, type BuiltMap, buildMapVisuals, disposeMapVisuals, updateMapLights } from './visual/mapBuilder';
import type { GrayboxMap } from '../shared/maps/types';
import type { OmenState, PhotoEvent, WeaponKind } from '../shared/wave3';
import { CombatEffects } from './visual/combat';
import { MirrorVisuals } from './visual/mirrors';
import { PolaroidRenderer } from './visual/polaroid';
import { SoundSight } from './visual/soundSight';
import { PurgeGear } from './visual/purgeGear';
import { MimicMarker } from './visual/mimicMarker';
import { DreadScene } from './visual/dreadScene';
import { HauntVisual } from './visual/haunt';
import type { HauntKind } from '../shared/fear';
import { Viewmodel } from './visual/viewmodel';
import { groundAt } from '../shared/maps/mapRules';
import { MachineView } from './visual/machine';
import { ReactiveVisuals } from './visual/reactive';
import { rayWallDistance, collisionSpans, segmentBoxEntry } from '../shared/wave3Rules';
import { HandsView, type HandGesture, type HandsState } from './visual/hands';
import type { CreatureMoment, CreatureMotion } from './visual/clawHands';
import { drawsTracer, inferShotWeapon, omenGrade, omenStutter, WEAPON_FEEL, type OmenGrade } from './visual/wave3Math';
import type { MapMood } from './visual/mapMood';
import { blackoutStrengthAt, ObjectiveVisuals } from './visual/objectives';
import { createLanternModel, veilOf } from './visual/avatars';
import { unseenManifestTarget } from './visual/unseenAvatar';
import { PostFX } from './visual/postfx';
import { PropVisuals } from './visual/props';
import { beamDim, lowerQuality, QUALITY_PROFILES, type QualityLevel, qualityPixelRatio, ResolutionScaler } from './visual/quality';
import { LightRig } from './visual/lightRig';
import { createWarmStage, drawEverythingOnce } from './visual/warmStage';
import { TextureLibrary } from './visual/textures';
import { installToneMapping } from './visual/toneMap';
import { installShaderTuning } from './visual/shaderTuning';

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

type NoiseInput = Pick<NoiseState, 'id' | 'position' | 'expiresAt' | 'stride'> & { kind: string };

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
/** Longest the picture waits for shaders (ms); after that they compile as they are met. */
const WARM_LIMIT_MS = 6000;
/**
 * Lower decay than physical light: 1.6x wider rooms need the beam to carry (over 2x brighter at 15 m)
 * without blowing out the wall in front of your nose.
 */
const FLASHLIGHT_INTENSITY = 38;
const FLASHLIGHT_DECAY = 1;
const FLASHLIGHT_RANGE = 42;
/** Closer than this (m) the beam starts to dim itself. */
const NEAR_WALL = 6;
const FLASHLIGHT_ANGLE = 0.46;
/** Focus beam: narrower, brighter, hotter (burns the Unseen's veil). */
const FOCUS_ANGLE = 0.2;
const FOCUS_BOOST = 2.1;
const GRAB_RANGE = 2.1;
/** Regional ward light: warm, wide, soft falloff. Reuses map point lights (fixed light count). */
const WARD_LIGHT_INTENSITY = 16;
const WARD_LIGHT_COLOR = 0xffb066;
const DEFAULT_WARD_REGION = 14;
const BLOOD_MOON = new THREE.Color(0xff2a1c);
const BLOOD_SKY = new THREE.Color(0x5a1612);
const BLOOD_FOG = new THREE.Color(0x2a0806);

export type { ShotVisual } from '../shared/protocol';
type Vec3Like = { x: number; y: number; z: number };
/** One-shot wave-3 world effects routed from the feel controller. */
export type Wave3EffectKind = 'blast' | 'clingDust' | 'pounceLand' | 'killed' | 'feed' | 'knockdown';

/** Below this health a human bleeds onto the floor, one drop every so many metres. */
const BLEEDING_HEALTH = 35;
/** Muzzle light keeps this far from walls (m). */
const MUZZLE_CLEAR = 0.45;
const DRIP_STEP = 1.5;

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
  camera = new THREE.PerspectiveCamera(BASE_FOV, innerWidth / innerHeight, 0.05, 260);
  /** The canvas only ever receives the finished picture (PostFX): smoothing and depth live in its own target. */
  renderer = new THREE.WebGLRenderer({ antialias: false, depth: false, powerPreference: 'high-performance' });
  /** Player id -> avatar root group (kept public for callers that inspect avatars). */
  playerMeshes = new Map<string, THREE.Group>();
  propMeshes = new Map<string, THREE.Object3D>();
  noiseMeshes = new Map<string, THREE.Mesh>();
  flashlight = new THREE.SpotLight(0xdfe8ff, FLASHLIGHT_INTENSITY, FLASHLIGHT_RANGE, FLASHLIGHT_ANGLE, 0.5, FLASHLIGHT_DECAY);
  /** Real point lights of the current map (flicker is driven internally). */
  flickerLights: THREE.PointLight[] = [];
  clock = new THREE.Clock();

  private readonly textures = new TextureLibrary();
  private readonly hazeTexture = this.textures.hazeNormal();
  private readonly propVisuals = new PropVisuals(this.textures);
  private readonly noiseVisuals = new NoiseVisuals();
  private readonly effects: EffectsSystem;
  private readonly dust = new BeamDust(QUALITY_PROFILES.high.dustMotes);
  private readonly atmosphere = new Atmosphere();
  private skyMaterial?: THREE.MeshBasicMaterial;
  private lightningLit = false;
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
  private readonly scaler = new ResolutionScaler();
  private readonly rig = new LightRig();
  /** Shaders to compile before the next picture (new map, new shadow type). */
  private warmDue = true;
  private warmingSince = 0;
  private warmStage?: THREE.Group;
  /** The previous map, kept until the new one is compiled: they share most shaders. */
  private readonly retired: THREE.Group[] = [];
  private currentDevicePixelRatio = 0;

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

  // ---- Wave 3 ----
  private readonly combat: CombatEffects;
  dread?: DreadScene;
  private haunt?: HauntVisual;
  private readonly viewmodel: Viewmodel;
  private calmMotion = this.reducedMotion;
  private readonly hands: HandsView;
  private readonly shards = new GlassShards();
  /** Barrel end of the player who just fired, or zero when unknown. */
  private readonly shotFrom = new THREE.Vector3();
  /** Where each badly hurt player last left a drop. */
  private readonly drips = new Map<string, { x: number; z: number }>();
  private readonly handsState: HandsState = { mode: 'none', light: 0, focus: 0 };
  private readonly soundSight: SoundSight;
  private readonly gear: PurgeGear;
  private senseLevel = 0;
  private readonly mimicMarker: MimicMarker;
  private readonly mirrors: MirrorVisuals;
  private readonly machine: MachineView;
  private readonly reactive: ReactiveVisuals;
  private nearWall = 1;
  private nearWallTarget = 1;
  private polaroid?: PolaroidRenderer;
  private activeMap?: GrayboxMap;
  private doors?: DoorVisuals;
  private readonly collisionTops = new Map<string, number>();
  private omen?: OmenState;
  private omenLevels: OmenGrade = { stutter: 0, blood: 0, wind: 0, hush: 0 };
  private bloodApplied = 0;
  private viewWeaponOverride: WeaponKind | null | undefined;
  private snapshotWeapon: WeaponKind | null = null;
  private reloadUntil?: number;
  private localSpeed = 0;
  private readonly lastCamera = new THREE.Vector3();
  private lastCameraValid = false;
  private lastLocalFireAt = -Infinity;
  private wave3Snapshot?: RoomSnapshot;
  private readonly mirrorEntity = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly v3 = new THREE.Vector3();

  private readonly flashOffset = new THREE.Vector3(0.2, -0.2, -0.05);
  private readonly flashDir = new THREE.Vector3(0, 0, -1);
  private readonly desiredDir = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    installToneMapping();
    installGroundMist();
    installShaderTuning();
    this.renderer.toneMapping = THREE.CustomToneMapping;
    this.renderer.transmissionResolutionScale = 0.5;
    this.renderer.shadowMap.enabled = true;
    // Redrawn only while the torch is lit.
    this.renderer.shadowMap.autoUpdate = false;
    container.appendChild(this.renderer.domElement);

    this.camera.position.set(0, STANDING_EYE, 16);
    this.scene.add(this.camera);
    this.scene.add(this.hemisphereLight);
    this.moonLight.position.set(-12, 24, 16);
    this.scene.add(this.moonLight);
    this.scene.add(this.atmosphere.group);

    this.flashlight.map = this.textures.flashlightCookie();
    this.flashlight.shadow.camera.near = 0.1;
    this.flashlight.shadow.camera.far = FLASHLIGHT_RANGE;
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
    this.combat = new CombatEffects(this.textures);
    this.scene.add(this.combat.root, this.shards.mesh);
    this.viewmodel = new Viewmodel(this.textures);
    this.camera.add(this.viewmodel.root);
    this.hands = new HandsView(this.textures);
    this.camera.add(this.hands.root);
    this.soundSight = new SoundSight(this.textures);
    this.scene.add(this.soundSight.root);
    this.gear = new PurgeGear(this.textures);
    this.scene.add(this.gear.root);
    this.mimicMarker = new MimicMarker(this.textures);
    this.scene.add(this.mimicMarker.root);
    this.mirrors = new MirrorVisuals(this.textures);
    this.machine = new MachineView(this.textures, this.effects);
    this.reactive = new ReactiveVisuals(this.textures, this.effects);
    this.scene.add(this.machine.group, this.reactive.root);
    this.scene.add(this.mirrors.root);
    this.post = new PostFX(this.renderer, this.scene, this.camera);

    this.grabRing = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.7, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xf0dca8, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.grabRing.visible = false;
    this.grabRing.renderOrder = 3;
    this.scene.add(this.grabRing);
    this.scene.add(this.rig.group);
    this.rig.adopt(this.scene);
    this.scene.onBeforeRender = (_renderer, _scene, camera) => this.rig.pack(camera);

    this.loadMap(this.activeMapId);
    this.applyQuality(this.quality);
    addEventListener('resize', () => {
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
      this.syncRendererSize();
      this.scaler.reset();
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
    this.scaler.reset();
  }

  private applyQuality(level: QualityLevel) {
    const profile = QUALITY_PROFILES[level];
    this.quality = level;
    const type = profile.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    // Only the shadow type is part of the shaders; everything else changes without compiling.
    const recompile = this.renderer.shadowMap.type !== type;
    this.renderer.shadowMap.type = type;
    this.flashlight.castShadow = true;
    if (this.flashlight.shadow.mapSize.x !== profile.shadowMapSize) {
      this.flashlight.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
      this.flashlight.shadow.map?.dispose();
      this.flashlight.shadow.map = null;
    }
    this.dust.setCount(profile.dustMotes);
    this.atmosphere.setRich(profile.mist);
    this.post.configure(profile);
    if (this.avatarContext.refraction !== profile.refraction) {
      this.avatarContext.refraction = profile.refraction;
      this.rebuildAvatars();
    }
    if (recompile) {
      this.scene.traverse((object) => {
        const material = (object as THREE.Mesh).material;
        if (!material) return;
        for (const m of Array.isArray(material) ? material : [material]) m.needsUpdate = true;
      });
      this.warmDue = true;
    }
    this.scaler.restart();
    this.syncRendererSize();
  }

  /** Sizes the canvas to the screen and the picture inside it to the current render scale. */
  private syncRendererSize() {
    this.currentDevicePixelRatio = window.devicePixelRatio || 1;
    const pixelRatio = qualityPixelRatio(this.quality, this.currentDevicePixelRatio, innerWidth, innerHeight);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(innerWidth, innerHeight);
    this.applyScale();
  }

  /** The render scale touches the scene's own target only, never the canvas. */
  private applyScale() {
    const pixelRatio = this.renderer.getPixelRatio();
    this.post.setSize(innerWidth, innerHeight, pixelRatio, this.scaler.scale);
    const bufferHeight = innerHeight * pixelRatio * this.scaler.scale;
    this.effects.setPixelScale(bufferHeight);
    this.combat.setPixelScale(bufferHeight);
    this.dust.material.uniforms.uScale.value = bufferHeight * 0.5;
    this.atmosphere.setPixelScale(bufferHeight);
  }

  /** Keeps the pace: render scale first, a lower level only when the smallest scale is still too slow. */
  private keepPace(now: number) {
    if (!this.autoQuality) return;
    const step = this.scaler.frame(now);
    if (!step) return;
    if (step.lowerLevel) {
      // Quality never climbs back by itself (no oscillation); the scale does.
      if (this.quality !== 'low') this.applyQuality(lowerQuality(this.quality));
      return;
    }
    this.applyScale();
  }

  /**
   * Compiles every shader the scene can need, the hidden and the not yet met included, without blocking:
   * the driver works on them side by side while the last picture stays up (in the lobby nobody sees it).
   */
  private warmUp(now: number): boolean {
    if (this.warmDue) {
      this.warmDue = false;
      this.warmingSince = now;
      if (!this.warmStage) {
        this.warmStage = createWarmStage(this.textures, this.propVisuals, this.camera.position);
        this.scene.add(this.warmStage);
        this.rig.adopt(this.warmStage);
        this.rig.release(this.warmStage);
      }
      this.renderer.setRenderTarget(this.post.target);
      this.renderer.compile(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      return true;
    }
    if (!this.warmingSince) return false;
    const ready = (this.renderer.info.programs ?? []).every((program) => (program as unknown as { isReady(): boolean }).isReady());
    if (!ready && now - this.warmingSince < WARM_LIMIT_MS) return true;
    this.warmingSince = 0;
    drawEverythingOnce(this.renderer, this.scene, this.camera);
    for (const group of this.retired.splice(0)) disposeMapVisuals(group);
    this.scaler.reset();
    return false;
  }

  // ---------------------------------------------------------------------------------------------
  // Map

  setMap(mapId: MapId) {
    if (this.activeMapId === mapId) return;
    this.activeMapId = mapId;
    this.clearDynamicVisuals();
    this.effects.clear();
    this.combat.clear(); this.shards.clear();
    this.soundSight.clear();
    this.gear.clear();
    this.loadMap(mapId);
  }

  private loadMap(mapId: MapId) {
    this.dread?.dispose();
    if (this.built) { this.rig.release(this.built.group); this.built.group.removeFromParent(); this.retired.push(this.built.group); }
    this.warmDue = true;
    const map = getMap(mapId);
    const built = buildMapVisuals(map, this.textures, MAP_POINT_LIGHTS);
    this.built = built;
    const steel = ['research-facility','halcyon-ferry','starfall-galleria'].includes(mapId);
    this.doors = new DoorVisuals(mapId,built.group,this.textures.surface(steel?'metal':'wood',built.theme),steel);
    this.dread = new DreadScene(this.scene,map,built,this.renderer);
    this.scene.add(built.group);
    this.rig.adopt(built.group);
    this.atmosphere.setTheme(built.theme, built.mood.fogColor);
    this.skyMaterial = (built.group.getObjectByName('sky') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | undefined)?.material;
    this.activeMap = map;
    this.collisionTops.clear();
    for (const box of map.geometry) if (box.collisionId) this.collisionTops.set(box.collisionId, box.position.y + box.size.y / 2);
    this.mirrors.build(map.mirrors, built.theme);
    this.machine.setMap(map);
    this.reactive.setMap(mapId);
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
  updateWorldState(snapshot: RoomSnapshot, localId: string, now: number, collisionMap: GrayboxMap) {
    if (snapshot === this.lastWorldSnapshot) return;
    this.activeMap = collisionMap;
    this.doors?.sync(snapshot.doors,now,this.calmMotion || this.lastWorldSnapshot?.phase!=='playing' || snapshot.phase!=='playing');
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
    this.machine.setState(snapshot.phase === 'playing' ? snapshot.machine : undefined, snapshot.players.find((p) => p.channel?.kind === 'wreck')?.channel);
    this.reactive.sync(snapshot.reactive, serverNow);
    this.updateWave3(snapshot, localId, now);
  }

  // ---------------------------------------------------------------------------------------------
  // Wave 3: omens, Purge weapons, sound-sight, mirrors, instant camera

  /**
   * Snapshot-driven wave-3 state (omen, viewmodel weapon + reload, sound-sight rings). Idempotent per
   * snapshot and already called by updateWorldState; call directly only if updateWorldState is not used.
   */
  updateWave3(snapshot: RoomSnapshot, localId: string, now: number) {
    if (snapshot === this.wave3Snapshot) return;
    this.wave3Snapshot = snapshot;
    this.serverTimeOffset = snapshot.serverTime - now;
    this.omen = snapshot.phase === 'playing' ? snapshot.omen : undefined;
    const local = snapshot.players.find((p) => p.id === localId);
    if (snapshot.phase !== 'playing' || !local?.alive || (local.role !== 'human' && !isSoloSandbox(snapshot))) this.clearHaunt();
    const soldier = !!local && local.alive && local.role === 'human' && snapshot.phase === 'playing' && !!local.weapon;
    this.snapshotWeapon = soldier ? local!.weapon!.equipped : null;
    this.reloadUntil = soldier ? local!.weapon!.reloadUntil : undefined;
    const seer = !!local && local.alive && local.role === 'entity' && snapshot.phase === 'playing';
    this.soundSight.setEnabled(seer);
    if (local) this.soundSight.ingest(snapshot.noises, local.position, localId, snapshot.players, now);
  }

  /** Override the first-person weapon (e.g. a predicted swap). `undefined` returns to the snapshot's. */
  setViewWeapon(kind: WeaponKind | null | undefined) {
    this.viewWeaponOverride = kind;
  }

  /** Local trigger pull (predicted): viewmodel recoil, muzzle flash and light. */
  fireLocal(kind?: WeaponKind) {
    const weapon = kind ?? this.viewmodel.kind ?? this.snapshotWeapon;
    if (!weapon) return;
    this.lastLocalFireAt = performance.now();
    this.viewmodel.fire(weapon);
    if (this.viewmodel.kind !== weapon) return;
    this.camera.updateMatrixWorld();
    this.viewmodel.muzzleWorld(this.v3);
    this.combat.muzzleLight(this.clearOfWall(this.v3), WEAPON_FEEL[weapon].flashLight, this.lastLocalFireAt);
  }

  /** The end of the barrel, held back from a wall the gun is poked at: light that close would white it out. */
  private clearOfWall(muzzle: THREE.Vector3): THREE.Vector3 {
    if (!this.activeMap) return muzzle;
    const eye = this.camera.position, d = this.desiredDir.copy(muzzle).sub(eye), reach = d.length();
    if (reach < 0.01) return muzzle;
    d.divideScalar(reach);
    const free = rayWallDistance(this.activeMap, eye, d, reach + MUZZLE_CLEAR) - MUZZLE_CLEAR;
    return free < reach ? muzzle.copy(eye).addScaledVector(d, Math.max(0, free)) : muzzle;
  }

  /**
   * A 'shot' event: a tracer for some rounds, a small muzzle flash at the shooter (skipped for the
   * local shooter's own predicted shot), a subtle dust puff and a bullet hole where it
   * lands, and blood + a faint shimmer on the Unseen when it was hit. A shot reveals its shooter,
   * but nothing here may hide the target: blood is the only effect meant to stand out.
   */
  onShot(shot: ShotVisual, localId: string, weapon?: WeaponKind) {
    if (!shot || !shot.from || !Array.isArray(shot.to)) return;
    const now = performance.now();
    const shooter = this.latestPlayers.get(shot.by);
    const kind = inferShotWeapon(weapon ?? shooter?.weapon?.equipped, shot.to.length);
    const feel = WEAPON_FEEL[kind];
    const own = shot.by === localId;
    const predicted = own && now - this.lastLocalFireAt < 450;
    if (own && !predicted) this.fireLocal(kind);
    this.shotFrom.set(0, 0, 0);
    if (!own) {
      // A teammate firing right beside you must not fill your view.
      const near = this.camera.position.distanceTo(this.scratch.set(shot.from.x, shot.from.y, shot.from.z));
      // From the gun they are seen holding, not from the eye the server traced it from.
      const barrel = (this.avatars.get(shot.by) as (Avatar & { muzzleWorld?: (out: THREE.Vector3) => boolean }) | undefined);
      const lit = barrel?.muzzleWorld?.(this.shotFrom) ? this.shotFrom : shot.from;
      this.combat.muzzleFlash(lit, Math.min(feel.flashSize, near * 0.12), feel.flashLight, now);
    }
    // Use the barrel for the direction of blood spray as well as remote tracers.
    const origin = own ? this.viewmodel.muzzleWorld(this.v3) : shot.from;
    const from = own && this.viewmodel.kind ? origin : !own && this.avatars.has(shot.by) && this.shotFrom.lengthSq() > 0 ? this.shotFrom : shot.from;
    let entity: PlayerState | undefined;
    if (shot.hit) for (const p of this.latestPlayers.values()) if (p.role === 'entity') { entity = p; break; }
    let hitPoint: Vec3Like | undefined;
    let hitDist = Infinity;
    const round = this.combat.countShot(own);
    for (let i = 0; i < shot.to.length; i++) {
      const to = shot.to[i];
      if (!to) continue;
      if (drawsTracer(kind, own, round, i)) this.combat.tracer(from, to, now, 0.003, 0.4);
      if (entity) {
        const d = Math.hypot(to.x - entity.position.x, to.z - entity.position.z);
        if (d < hitDist) { hitDist = d; hitPoint = to; }
      }
    }
    // Even a clear miss has an endpoint. Never turn it into a floating effect.
    // A shotgun leaves individual holes but only a couple of small dust puffs.
    let dustBudget = kind === 'shotgun' ? 2 : 1;
    for (let i = 0; i < shot.to.length; i++) {
      const to = shot.to[i];
      if (!to || (shot.surfaceMask !== undefined && !(shot.surfaceMask & (1 << i)))) continue;
      if (shot.surfaceMask === undefined && hitPoint === to && hitDist < 1.2) continue;
      const normal = this.surfaceNormalAt(to);
      if (!normal) continue;
      this.combat.decal(to, normal);
      if (dustBudget > 0) {
        this.combat.dust(to, normal, kind === 'shotgun' ? 0.04 : 0.055);
        dustBudget--;
      }
    }
    if (entity && hitPoint && hitDist < 1.2) {
      const len = Math.hypot(hitPoint.x - from.x, hitPoint.y - from.y, hitPoint.z - from.z) || 1;
      const dir = this.desiredDir.set((hitPoint.x - from.x) / len, (hitPoint.y - from.y) / len, (hitPoint.z - from.z) / len);
      this.combat.ichor(hitPoint, dir, kind === 'shotgun' ? 34 : 16, kind === 'shotgun' ? 1.3 : 1, this.floorAt(hitPoint));
      this.stainFrom(hitPoint, dir, kind === 'shotgun' ? 1 : 0.4);
      const avatar = this.avatars.get(entity.id) as (Avatar & { flare?: (amount: number) => void }) | undefined;
      avatar?.flare?.(kind === 'shotgun' ? 0.5 : 0.2);
      if (entity.id === localId) this.effects.addPulse(0.5);
    }
    // The Unseen sees every shot ripple, even far through walls.
    if (!own) this.soundSight.spawn('gunfire', shot.from, Date.now());
  }

  /** Instant-camera flash: a white world light at the photographer and a screen flash for nearby eyes. */
  onPhoto(photo: PhotoEvent, localId: string) {
    if (!photo?.position) return;
    this.combat.lightFlash(photo.position, 0xf4f6ff, 95, 0.32, 18);
    const own = photo.byId === localId;
    if (own) this.effects.screenFlash(0.55);
    else {
      const d = this.camera.position.distanceTo(this.v3.set(photo.position.x, photo.position.y, photo.position.z));
      if (d < 14) {
        // Facing the flash makes it worse.
        this.v3.sub(this.camera.position).normalize();
        this.desiredDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        const facing = Math.max(0, this.v3.dot(this.desiredDir));
        this.effects.screenFlash((0.12 + 0.6 * facing * facing) * (1 - d / 14));
      }
    }
    if (photo.caught) {
      for (const [id, p] of this.latestPlayers) {
        if (p.role !== 'entity') continue;
        (this.avatars.get(id) as (Avatar & { flare?: (amount: number) => void }) | undefined)?.flare?.(1.2);
      }
    }
  }

  /**
   * Develop a polaroid for a photo: the scene from the photographer's eye, flash-lit, with the
   * Unseen fully visible (solid silhouette, pale eyes) when `photo.caught`. Returns a canvas
   * (360 x 322 including the white instant-film border) for the UI to show.
   */
  renderPolaroid(photo: PhotoEvent): HTMLCanvasElement {
    this.polaroid ??= new PolaroidRenderer(this.renderer);
    return this.polaroid.render(this.scene, photo, {
      prepare: () => {
        const hidden: THREE.Object3D[] = [];
        const hide = (o: THREE.Object3D) => { if (o.visible) { o.visible = false; hidden.push(o); } };
        if (this.haunt) hide(this.haunt.root);
        if (this.dread) hide(this.dread.visions.root);
        hide(this.viewmodel.root);
        hide(this.hands.root);
        hide(this.heldLantern.group);
        hide(this.soundSight.root);
        hide(this.gear.root);
        hide(this.grabRing);
        for (const [id, p] of this.latestPlayers) if (p.role === 'entity') { const a = this.avatars.get(id); if (a) hide(a.group); }
        const restoreOverlays = this.effects.hideOverlays();
        return () => { for (const o of hidden) o.visible = true; restoreOverlays(); };
      },
      flash: (at) => {
        const light = this.combat.flashLight;
        const before = { intensity: light.intensity, distance: light.distance, color: light.color.getHex(), x: light.position.x, y: light.position.y, z: light.position.z };
        light.position.copy(at);
        light.color.set(0xf8f8ff);
        light.distance = 20;
        light.intensity = 140;
        return () => {
          light.intensity = before.intensity;
          light.distance = before.distance;
          light.color.setHex(before.color);
          light.position.set(before.x, before.y, before.z);
        };
      },
    });
  }

  /** One-shot wave-3 world effects (cling dust, pounce landing, death, feeding, knockdown). */
  /** A thrown bottle bursts: shards fly on the way it was going and lie on the floor for a while. */
  shatter(position: Vec3Like, velocity: Vec3Like = { x: 0, y: 0, z: 0 }) { this.shards.burst(position, velocity, (p) => this.floorAt(p)); }

  private floorAt(p: Vec3Like) { return this.activeMap ? groundAt(this.activeMap, p.x, p.z) : 0; }

  /** Blood that stays: on the floor beyond the wound, and on the wall behind if one is near. `amount` 0..1. */
  private stainFrom(p: Vec3Like, dir: Vec3Like | undefined, amount: number) {
    const angle = Math.random() * Math.PI * 2, d = dir ?? { x: Math.cos(angle), y: 0, z: Math.sin(angle) };
    const flat = Math.hypot(d.x, d.z);
    if (!this.activeMap || flat < 0.05) return;
    const reach = 2.6, away = { x: d.x / flat, y: 0, z: d.z / flat };
    const wall = rayWallDistance(this.activeMap, { x: p.x, y: p.y, z: p.z }, away, reach);
    if (wall < reach) {
      const at = { x: p.x + away.x * wall, y: p.y + (Math.random() - 0.5) * 0.3, z: p.z + away.z * wall };
      const normal = this.surfaceNormalAt(at);
      if (normal && normal.y === 0) this.combat.wallStain(at, normal, 0.55 + 0.75 * amount);
    }
    const far = Math.min(wall - 0.25, 0.35 + Math.random() * 0.9);
    const x = p.x + away.x * far, z = p.z + away.z * far;
    this.combat.stain(x, this.floorAt({ x, y: 0, z }), z, 0.35 + 0.55 * amount + Math.random() * 0.2);
  }

  /** Somebody human was hurt: blood away from the blow, stains, and their body gives. */
  wound(w: { playerId: string; position: Vec3Like; from?: Vec3Like; damage: number; local: boolean; down: boolean }) {
    const amount = Math.min(1, w.damage / 50);
    let dir: { x: number; y: number; z: number } | undefined;
    if (w.from) {
      const dx = w.position.x - w.from.x, dz = w.position.z - w.from.z, l = Math.hypot(dx, dz);
      if (l > 0.05) dir = { x: dx / l, y: 0.1, z: dz / l };
    }
    const at = { x: w.position.x, y: w.position.y + (w.down ? 0.9 : 1.25), z: w.position.z };
    // Never in your own eyes: the red at the edge of the screen says it for you.
    if (!w.local) this.combat.ichor(at, dir, 14 + Math.round(16 * amount), 0.8 + 0.4 * amount, this.floorAt(at));
    this.stainFrom(at, dir, amount);
    if (w.down) this.combat.pool(w.position.x, this.floorAt(w.position), w.position.z, 1.7);
    (this.avatars.get(w.playerId) as (Avatar & { flinch?: (x: number, z: number, amount: number) => void }) | undefined)?.flinch?.(dir?.x ?? 0, dir?.z ?? 0, 0.5 + 0.5 * amount);
  }

  /** The badly hurt leave drops behind them as they move. */
  private drip(player: PlayerState) {
    const last = this.drips.get(player.id);
    if (player.role !== 'human' || !player.alive || !(player.health <= BLEEDING_HEALTH)) { if (last) this.drips.delete(player.id); return; }
    if (!last) { this.drips.set(player.id, { x: player.position.x, z: player.position.z }); return; }
    if (Math.hypot(player.position.x - last.x, player.position.z - last.z) < DRIP_STEP) return;
    last.x = player.position.x; last.z = player.position.z;
    this.combat.stain(last.x + (Math.random() - 0.5) * 0.3, this.floorAt(player.position), last.z + (Math.random() - 0.5) * 0.3, 0.14 + Math.random() * 0.16);
  }

  playWave3Effect(kind: Wave3EffectKind, position?: Vec3Like) {
    if (!position) return;
    const p = this.scratch.set(position.x, position.y, position.z);
    switch (kind) {
      case 'clingDust':
        // A faint drip of plaster grit from where the claws bit in.
        p.y = Math.max(p.y, 2.2);
        this.effects.burst(p, 14, 0xb8b0a0, { speed: 0.5, up: 0, life: 1.4, size: 0.04, gravity: 3.2, drag: 1.2, jitter: 0.5, alpha: 0.35 });
        break;
      case 'pounceLand':
        p.y = 0.15;
        this.effects.burst(p, 18, 0x9a9184, { speed: 2.2, up: 0.5, life: 0.9, size: 0.08, gravity: 1, drag: 2.6, jitter: 0.4, alpha: 0.35 });
        if (this.camera.position.distanceTo(p) < 4) this.effects.addPulse(0.6);
        break;
      case 'blast':
        this.combat.lightFlash(p, 0xffa050, 26, 0.28, 16);
        this.effects.burst(p, 46, 0x8d8478, { speed: 5.5, up: 1.6, life: 1.5, size: 0.16, gravity: 2.4, drag: 2.2, jitter: 0.3, alpha: 0.4 });
        this.effects.burst(p, 18, 0xffb060, { speed: 8, up: 1.2, life: 0.45, size: 0.06, gravity: 5, drag: 1.4, jitter: 0.1, alpha: 0.8 });
        break;
      case 'knockdown':
        this.effects.play('hit', undefined);
        break;
      case 'killed':
        p.y = Math.max(1.2, p.y + 1.2);
        this.combat.ichor(p, undefined, 90, 1.7, this.floorAt(p));
        for (let i = 0; i < 4; i++) this.stainFrom(p, undefined, 1);
        this.combat.pool(p.x, this.floorAt(p), p.z, 2.4);
        this.combat.lightFlash(p, 0xff3a2a, 40, 0.9, 14);
        this.effects.play('reveal', p);
        break;
      case 'feed':
        p.y = Math.max(0.3, p.y + 0.3);
        this.combat.ichor(p, undefined, 10, 0.4, this.floorAt(p));
        this.stainFrom(p, undefined, 0.6);
        break;
    }
  }

  showHaunt(kind: HauntKind, position: Vec3Like, now: number) {
    this.haunt ??= new HauntVisual();
    this.haunt.show(kind, position, this.camera, this.scene, now);
  }

  clearHaunt() { this.haunt?.clear(); }

  /** Clear transient combat and haunting effects on a round restart. */
  resetWave3() {
    this.dread?.clear();
    this.clearHaunt();
    this.drips.clear();
    this.combat.clear(); this.shards.clear();
    this.soundSight.clear();
    this.gear.clear();
  }

  /** Outward surface normal at an impact point from map collision data (undefined in open air). */
  private surfaceNormalAt(p: Vec3Like): Vec3Like | undefined {
    const map = this.activeMap;
    if (p.y <= (map ? groundAt(map, p.x, p.z) : 0) + 0.08) return { x: 0, y: 1, z: 0 };
    if (!map) return undefined;
    let best: Vec3Like | undefined;
    let bestGap = 0.14;
    for (const c of map.collisions) {
      if (p.x < c.minX - 0.12 || p.x > c.maxX + 0.12 || p.z < c.minZ - 0.12 || p.z > c.maxZ + 0.12) continue;
      const top = this.collisionTops.get(c.id) ?? 4;
      if (p.y > top + 0.12) continue;
      if (Math.abs(p.y - top) < bestGap && p.x > c.minX && p.x < c.maxX && p.z > c.minZ && p.z < c.maxZ) { bestGap = Math.abs(p.y - top); best = { x: 0, y: 1, z: 0 }; }
      const faces: Array<[number, number, number]> = [[Math.abs(p.x - c.minX), -1, 0], [Math.abs(p.x - c.maxX), 1, 0], [Math.abs(p.z - c.minZ), 0, -1], [Math.abs(p.z - c.maxZ), 0, 1]];
      for (const [gap, nx, nz] of faces) if (gap < bestGap) { bestGap = gap; best = { x: nx, y: 0, z: nz }; }
    }
    return best;
  }

  /** What the local player has in hand, from server state. Soldiers' hands are on their gun. */
  private updateHands(dt: number, time: number, serverNow: number) {
    const p = this.localPlayer, s = this.handsState;
    const gun = this.viewWeaponOverride !== undefined ? this.viewWeaponOverride : this.snapshotWeapon;
    const disguised = !!p && !!disguiseSource(p,this.worldPlayers,serverNow);
    s.mode = !p || !p.alive ? 'none' : disguised ? 'torch' : p.role === 'entity' ? 'claws' : p.carrying ? 'carry' : gun ? 'none' : veilOf(p).lantern ? 'lantern' : 'torch';
    s.tool = !disguised && p?.tool && (p.toolCharges ?? 1) > 0 ? p.tool : undefined;
    s.light = (disguised ? 1 : this.flashlightPower) * (1 - 0.9 * this.flashBlackout);
    s.focus = this.focus;
    // Its own hands show it how well it can be seen: solid in any light, or when it has shown itself.
    s.solid = p?.role !== 'entity' ? 0 : unseenManifestTarget(p, serverNow) > 0 ? 1 : (p.exposedUntil ?? 0) > serverNow ? 0.8 : 0;
    this.hands.update(dt, time, this.camera, this.localSpeed, s, this.calmMotion);
  }

  /** The walkie-talkie: in hand while the key is held, its lamp lit while it is really sending. */
  setRadio(state: 'held' | 'live' | undefined) { this.handsState.radio = state; }

  /** Where the Unseen's stolen voice is coming from (nothing for anyone else). */
  setMimicMarker(position: Vec3Like | undefined, level = 0) { this.mimicMarker.set(position, level); }

  /** The local player's hands act out an ability the moment the key is pressed. */
  playGesture(gesture: HandGesture) { this.hands.play(gesture); if (gesture === 'slash') this.effects.slashSide = this.hands.cutting; }
  /** What the local Unseen's body is doing, for its hands. */
  setCreature(motion: CreatureMotion | undefined) { this.handsState.creature = motion; }
  creatureMoment(moment: CreatureMoment, strength?: number) { this.hands.creatureMoment(moment, strength); }
  /** The camera-motion setting. Flicker and flashes keep following the system's own preference. */
  setCalmMotion(calm: boolean) { this.calmMotion = calm; }

  /** The local player's flare flies until it meets a wall. */
  throwFlare() {
    this.camera.updateMatrixWorld();
    const p = this.camera.position, d = this.v3.set(0, 0, -1).applyQuaternion(this.camera.quaternion), reach = 9;
    let travel = reach;
    if (this.activeMap) {
      const end = { x: p.x + d.x * reach, z: p.z + d.z * reach }, spans = collisionSpans(this.activeMap);
      for (const c of this.activeMap.collisions) {
        const t = segmentBoxEntry(p, end, c), span = spans.get(c.id);
        if (t === undefined || t <= 0) continue;
        const y = p.y + d.y * reach * t;
        if (span && (y < span[0] || y > span[1])) continue;
        travel = Math.min(travel, reach * t);
      }
    }
    this.effects.throwFlare(travel);
  }

  private updateWave3Frame(dt: number, time: number, now: number, serverNow: number) {
    // Omens.
    const grade = omenGrade(this.omen, serverNow);
    this.omenLevels = grade;
    if (grade.stutter > 0.001 && this.built) {
      const amount = this.reducedMotion ? grade.stutter * 0.4 : grade.stutter;
      applyLightStutter(this.built.lights, time, (t, seed) => omenStutter(t, seed, amount));
    }
    if (grade.blood > 0.001 || this.bloodApplied > 0) {
      this.bloodApplied = grade.blood;
      const mood = this.mood;
      this.moonLight.color.set(mood.moonColor).lerp(BLOOD_MOON, grade.blood * 0.85);
      this.moonLight.intensity = mood.moonIntensity * (1 + grade.blood * 1.2);
      this.hemisphereLight.color.set(mood.hemiSky).lerp(BLOOD_SKY, grade.blood * 0.55);
      if (this.scene.background instanceof THREE.Color) this.scene.background.set(mood.background).lerp(BLOOD_SKY, grade.blood * 0.4);
      const fog = this.scene.fog as THREE.FogExp2 | null;
      if (fog) {
        if (!this.wardLights.length) fog.color.copy(this.baseFog);
        fog.color.lerp(BLOOD_FOG, grade.blood * 0.5);
      }
    }
    this.avatarContext.wind = grade.wind;

    // Project travel onto camera right so strafing shifts the weapon with the shoulder.
    let strafe = 0;
    if (this.lastCameraValid && dt > 0) {
      const dx = this.camera.position.x - this.lastCamera.x, dz = this.camera.position.z - this.lastCamera.z;
      const moved = Math.hypot(dx, dz), yaw = this.camera.rotation.y;
      if (moved <= 2) strafe = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / dt;
      const instant = moved > 2 ? 0 : moved / dt;
      this.localSpeed += (instant - this.localSpeed) * Math.min(1, dt * 8);
    }
    this.lastCamera.copy(this.camera.position);
    this.lastCameraValid = true;

    const local = this.localPlayer;
    const wanted = this.viewWeaponOverride !== undefined ? this.viewWeaponOverride : this.snapshotWeapon;
    this.viewmodel.setKind(local && local.alive && local.role === 'human' && !local.carrying ? wanted : null);
    this.viewmodel.update(dt, time, this.camera.rotation.y, this.camera.rotation.x, this.localSpeed, serverNow, this.reloadUntil, this.calmMotion, strafe);

    this.haunt?.update(this.camera, now, this.calmMotion);
    this.dread?.update(this.camera,now,this.calmMotion,this.worldPlayers);
    this.updateHands(dt, time, serverNow);
    this.combat.update(dt, performance.now());
    this.shards.update(dt);
    this.soundSight.update(dt, now);
    const scene = this.wave3Snapshot, sensing = !!scene && scene.phase === 'playing' && !!local && local.alive && local.role === 'entity' && (local.senseUntil ?? 0) > serverNow;
    this.senseLevel += ((sensing ? 1 : 0) - this.senseLevel) * Math.min(1, dt * 6);
    this.gear.update(scene?.bombs ?? [], scene?.alarms ?? [], serverNow, dt);
    this.gear.sense([...this.latestPlayers.values()], this.senseLevel, scene?.settings.humanHealth ?? 100, time);
    this.mimicMarker.update(dt);

    // Even a borrowed human face casts the true silhouette in mirrors.
    let entityShown = false;
    if (this.mirrors.count) {
      for (const [id, p] of this.latestPlayers) {
        if (p.role !== 'entity' || !p.alive) continue;
        const avatar = this.avatars.get(id);
        if (!avatar) continue;
        const g = avatar.group.position;
        this.mirrorEntity.x = g.x; this.mirrorEntity.y = g.y; this.mirrorEntity.z = g.z;
        this.mirrorEntity.yaw = avatar.group.rotation.y;
        entityShown = true;
        break;
      }
      this.mirrors.update(dt, time, entityShown ? this.mirrorEntity : undefined, this.camera.position);
    }
  }

  /** The place acts up (called with the sound): distant lightning, or a sag in the mains. */
  playPlaceEvent(event: PlaceEvent) {
    if (this.reducedMotion) return;
    this.atmosphere.trigger(event, this.clock.getElapsedTime());
  }

  private updatePlaceEvents(time: number) {
    this.atmosphere.update(time);
    if (this.built && this.atmosphere.sagging(time)) applyLightStutter(this.built.lights, time, (t, seed) => this.atmosphere.sag(t, seed));
    const flash = this.atmosphere.lightning(time);
    // One extra frame after the flash puts the moon and sky back exactly.
    if (flash <= 0.002 && !this.lightningLit) return;
    this.lightningLit = flash > 0.002;
    this.moonLight.intensity = this.mood.moonIntensity * (1 + this.omenLevels.blood * 1.2) + flash * 4.5;
    this.hemisphereLight.intensity *= 1 + flash * 1.1;
    this.skyMaterial?.color.setScalar(1 + flash * 5);
  }

  /** Current omen grade (diagnostics; HUD/audio derive their own from the snapshot). */
  get omenGrade(): OmenGrade { return this.omenLevels; }
  /** Live sound-sight rings (diagnostics). */
  get soundSightRings(): number { return this.soundSight.activeCount; }
  /** Mirrors currently showing the Unseen (diagnostics). */
  get mirrorsShowing(): number { return this.mirrors.showing; }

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
    const wind = this.omenLevels.wind;
    const flick = this.reducedMotion ? 1 - 0.1 * wind : 0.86 - 0.12 * wind + (0.14 + 0.3 * wind) * Math.sin(time * (17 + 11 * wind)) * Math.sin(time * 6.1);
    this.carrierLight.intensity = 7 * this.carry * flick;
    this.heldLantern.sprite.position.x = this.reducedMotion ? 0 : 0.05 * wind * (0.7 + 0.3 * Math.sin(time * 3.3));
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
      const source = player.id === localId ? undefined : disguiseSource(player,players,now + this.serverTimeOffset);
      let avatar = this.avatars.get(player.id);
      if (avatar && !avatar.matches(player,source)) {
        this.removeAvatar(player.id);
        avatar = undefined;
      }
      if (!avatar) {
        avatar = createAvatar(player, this.avatarContext, source);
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
      if (!player) continue;
      avatar.update(player, now, time, this.frameDt, shouldRenderFirstPersonAvatar(id, localId));
      this.drip(player);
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
      const source = id === this.latestLocalId ? undefined : disguiseSource(player,this.worldPlayers,Date.now()+this.serverTimeOffset);
      const avatar = createAvatar(player, this.avatarContext, source);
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
      // Gunshots and sprints already have Unseen-only sound rings.
      if (raw.kind === 'gunfire' || raw.stride) continue;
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
    // Lamps caught in a blackout spit a few sparks as they die.
    if (kind === 'blackout' && position && this.built) {
      let popped = 0;
      for (const { planned } of this.built.lights) {
        if (popped >= 5 || Math.hypot(planned.position.x - position.x, planned.position.z - position.z) > 9) continue;
        popped++;
        this.effects.burst(planned.position, 5, 0xffc890, { speed: 1.6, up: 0, life: 0.8, size: 0.025, gravity: 6, drag: 0.8 });
      }
    }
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

  /** Eyes adjust: a beam on a wall at arm's length would otherwise bleach it to white. Looks only. */
  private nearWallDim(dt: number): number {
    if (this.activeMap && this.frameIndex % 4 === 0) {
      const at = this.flashlight.position, near = rayWallDistance(this.activeMap, at, this.flashDir, NEAR_WALL);
      const floor = this.flashDir.y < -0.05 ? (at.y - groundAt(this.activeMap, at.x, at.z)) / -this.flashDir.y : NEAR_WALL;
      this.nearWallTarget = beamDim(Math.min(near, floor), NEAR_WALL);
    }
    this.nearWall += (this.nearWallTarget - this.nearWall) * Math.min(1, dt * 9);
    return this.nearWall;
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
    this.flashlight.distance = FLASHLIGHT_RANGE + this.focus * 8;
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
    this.flashlight.intensity = FLASHLIGHT_INTENSITY * this.nearWallDim(dt) * (1 + (FOCUS_BOOST - 1) * this.focus) * this.flashlightPower * glitch * sputter * proximity;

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
      this.scaler.reset();
      this.lastFrameAt = 0;
      return;
    }
    // Keep drawing while another window has focus (voice chat, second monitor), but don't let
    // background throttling drive the automatic quality downgrade.
    if (!document.hasFocus()) this.scaler.reset();
    const frameTime = performance.now();
    this.frameDt = this.lastFrameAt ? Math.min(0.1, Math.max(0, (frameTime - this.lastFrameAt) / 1000)) : 1 / 60;
    this.lastFrameAt = frameTime;
    this.frameIndex++;
    if (Math.abs((window.devicePixelRatio || 1) - this.currentDevicePixelRatio) > 0.01) {
      this.syncRendererSize();
      this.scaler.reset();
    }
    // The browser's own frame time: free of the jitter of when this code gets to run.
    this.keepPace(Number(document.timeline?.currentTime) || frameTime);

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
        const target = Math.max(blackoutStrengthAt(this.worldBlackouts, p.x, p.z, serverNow), this.reactive.lightDim(p), this.dread?.dim(i,now,this.calmMotion) ?? 0);
        const current = this.lightDim[i] ?? 0;
        this.lightDim[i] = current + (target - current) * Math.min(1, dt * (target > current ? 6 : 1.5));
        lights[i].dim = this.lightDim[i];
      }
      updateMapLights(lights, time);
      this.built.update?.(time, this.worldBlackouts, serverNow, this.entityVision, this.machine.spot);
    }
    this.machine.update(dt, time, this.calmMotion, serverNow);
    this.doors?.update(now);
    this.reactive.update(time, serverNow, this.camera.position, this.calmMotion);
    const regionFill = this.wardLights.length ? this.updateWardLights(dt, time, serverNow) : 1;
    this.updateWave3Frame(dt, time, now, serverNow);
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
    this.updatePlaceEvents(time);
    this.effects.lowHealth = local && local.role === 'human' && local.alive && local.health < 45 ? (45 - Math.max(0, local.health)) / 45 : 0;
    this.effects.update(dt, time);
    this.hazeTexture.offset.set(time * 0.06, -time * 0.14);

    if (this.grabRing.visible) {
      this.grabRing.material.opacity = 0.32 + Math.sin(time * 4.2) * 0.14;
    }

    const u = this.post.uniforms;
    u.uTime.value = time;
    u.uPulse.value = this.effects.pulse;
    u.uDesaturate.value = Math.min(1, this.effects.desaturate * 0.85 + (local && !local.alive && !echo ? 0.55 : 0));
    u.uEcho.value = this.echoVision;
    u.uFaded.value = local && !local.alive && local.role === 'human' ? 0.8 : 0;
    u.uEntityVision.value = this.entityVision;
    u.uDamage.value = this.effects.screenDamage * 0.6;
    if (this.warmUp(frameTime)) return;
    this.renderer.shadowMap.needsUpdate = this.flashlight.intensity > 0.01;
    this.post.render(dt);
  }
}
