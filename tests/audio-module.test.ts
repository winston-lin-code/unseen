import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_TUNING, calculateSpatialAudioMix, DEFAULT_VOLUME, GameAudio, MASTER_CAP, motionBearingMix, roundEndCue } from '../src/audio';

class MockAudioParam {
  value = 0;
  readonly targetCalls: Array<[number, number, number]> = [];
  setValueAtTime(value: number) { this.value = value; }
  linearRampToValueAtTime(value: number) { this.value = value; }
  exponentialRampToValueAtTime(value: number) { this.value = value; }
  setTargetAtTime(value: number, time: number, constant: number) {
    this.value = value;
    this.targetCalls.push([value, time, constant]);
  }
  cancelScheduledValues() {}
}

class MockNode {
  readonly connect = vi.fn();
  readonly disconnect = vi.fn();
}

class MockGainNode extends MockNode {
  readonly gain = new MockAudioParam();
}

class MockFilterNode extends MockNode {
  type = 'lowpass';
  readonly gain = new MockAudioParam();
  readonly frequency = new MockAudioParam();
  readonly Q = new MockAudioParam();
}

class MockPannerNode extends MockNode {
  readonly pan = new MockAudioParam();
}

class MockCompressorNode extends MockNode {
  readonly threshold = new MockAudioParam();
  readonly knee = new MockAudioParam();
  readonly ratio = new MockAudioParam();
  readonly attack = new MockAudioParam();
  readonly release = new MockAudioParam();
}

class MockSourceNode extends MockNode {
  onended: (() => void) | null = null;
  readonly start = vi.fn();
  readonly stop = vi.fn();
  readonly frequency = new MockAudioParam();
  type = 'sine';
  buffer: unknown;
  loop = false;
  readonly playbackRate = new MockAudioParam();
  finish() { this.onended?.(); }
}

class MockAudioBuffer {
  constructor(private readonly length: number) {}
  getChannelData() { return new Float32Array(this.length); }
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  static resumeFailures = 0;
  state: AudioContextState = 'suspended';
  currentTime = 10;
  readonly sampleRate = 1000;
  readonly destination = new MockNode();
  readonly gains: MockGainNode[] = [];
  readonly sources: MockSourceNode[] = [];
  readonly panners: MockPannerNode[] = [];
  readonly compressors: MockCompressorNode[] = [];
  readonly resume = vi.fn(async () => {
    if (MockAudioContext.resumeFailures > 0) {
      MockAudioContext.resumeFailures--;
      throw new Error('resume rejected');
    }
    this.state = 'running';
  });
  readonly close = vi.fn(async () => { this.state = 'closed'; });

  constructor() { MockAudioContext.instances.push(this); }
  createGain() {
    const node = new MockGainNode();
    this.gains.push(node);
    return node as unknown as GainNode;
  }
  createBiquadFilter() { return new MockFilterNode() as unknown as BiquadFilterNode; }
  createOscillator() {
    const node = new MockSourceNode();
    this.sources.push(node);
    return node as unknown as OscillatorNode;
  }
  createBufferSource() {
    const node = new MockSourceNode();
    this.sources.push(node);
    return node as unknown as AudioBufferSourceNode;
  }
  createBuffer(_channels: number, length: number) { return new MockAudioBuffer(length) as unknown as AudioBuffer; }
  createDynamicsCompressor() {
    const node = new MockCompressorNode();
    this.compressors.push(node);
    return node as unknown as DynamicsCompressorNode;
  }
  createStereoPanner() {
    const node = new MockPannerNode();
    this.panners.push(node);
    return node as unknown as StereoPannerNode;
  }
}

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function installAudioEnvironment(userActivation = true) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { AudioContext: MockAudioContext as unknown as typeof AudioContext },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userActivation: { isActive: userActivation } },
  });
}

function restoreGlobal(name: 'window' | 'navigator', descriptor?: PropertyDescriptor) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else Reflect.deleteProperty(globalThis, name);
}

describe('GameAudio module', () => {
  beforeEach(() => {
    MockAudioContext.instances = [];
    MockAudioContext.resumeFailures = 0;
    installAudioEnvironment();
  });

  afterEach(() => {
    restoreGlobal('window', originalWindow);
    restoreGlobal('navigator', originalNavigator);
  });

  it('retains the context for rejoin and stops active one-shots when ambience stops', async () => {
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(true);
    audio.startAmbience();
    audio.playCue('attack');

    const context = MockAudioContext.instances[0];
    const oneShots = context.sources.filter(source => source.start.mock.calls.length > 0 && source.stop.mock.calls.length > 0);
    expect(oneShots.length).toBeGreaterThan(0);

    audio.stopAmbience();
    expect(oneShots.every(source => source.stop.mock.calls.some(([when]) => when !== undefined && when <= context.currentTime + 0.3))).toBe(true);

    expect(await audio.unlock()).toBe(true);
    audio.startAmbience();
    audio.pickup();
    expect(MockAudioContext.instances).toHaveLength(1);
    expect(context.sources.some(source => source.start.mock.calls.length > 0 && !oneShots.includes(source))).toBe(true);
    // The faded first ambience graph was scheduled to stop; a fresh graph started on rejoin.
    const startedBefore = oneShots.length;
    expect(context.sources.filter(source => source.start.mock.calls.length > 0 && source.stop.mock.calls.length === 0).length).toBeGreaterThan(0);
    expect(context.sources.filter(source => source.start.mock.calls.length > 0).length).toBeGreaterThan(startedBefore);
    audio.dispose();
  });

  it('exposes normalized volume and mute state while applying the capped master gain', async () => {
    const audio = new GameAudio();
    expect(audio.volumeLevel).toBeCloseTo(DEFAULT_VOLUME);
    expect(audio.isMuted).toBe(false);
    expect(await audio.unlock()).toBe(true);

    audio.setVolume(4);
    expect(audio.volumeLevel).toBe(1);
    const master = MockAudioContext.instances[0].gains[0];
    expect(master.gain.targetCalls.at(-1)?.[0]).toBeCloseTo(MASTER_CAP);
    audio.setVolume(DEFAULT_VOLUME);
    // Default level is clearly audible (≈ −8 dB master) yet below unity; the old default was ≈ 0.06.
    expect(master.gain.targetCalls.at(-1)?.[0]).toBeGreaterThan(0.3);
    expect(master.gain.targetCalls.at(-1)?.[0]).toBeLessThan(0.5);
    audio.setVolume(1);

    expect(audio.toggleMute()).toBe(true);
    expect(audio.isMuted).toBe(true);
    expect(master.gain.targetCalls.at(-1)?.[0]).toBe(0);
    audio.setVolume(-1);
    expect(audio.volumeLevel).toBe(0);
    audio.setMuted(false);
    expect(master.gain.targetCalls.at(-1)?.[0]).toBe(0);
    expect(audio.isMuted).toBe(false);
    audio.dispose();
  });

  it('allows unlock to be retried after a resume rejection', async () => {
    MockAudioContext.resumeFailures = 1;
    const audio = new GameAudio();

    expect(await audio.unlock()).toBe(false);
    expect(audio.isUnlocked).toBe(false);
    expect(await audio.unlock()).toBe(true);
    expect(audio.isUnlocked).toBe(true);
    expect(MockAudioContext.instances).toHaveLength(1);
    expect(MockAudioContext.instances[0].resume).toHaveBeenCalledTimes(2);
    audio.dispose();
  });

  it('does not construct a context outside user activation, then succeeds on gesture retry', async () => {
    installAudioEnvironment(false);
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(false);
    expect(MockAudioContext.instances).toHaveLength(0);

    installAudioEnvironment(true);
    expect(await audio.unlock()).toBe(true);
    expect(MockAudioContext.instances).toHaveLength(1);
    audio.dispose();
  });

  it('gracefully remains silent when Web Audio is unavailable', async () => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(false);
    expect(audio.isUnlocked).toBe(false);
    expect(() => {
      audio.setVolume(0.5);
      audio.setMuted(true);
      audio.playCue('danger');
      audio.noise('whisper', { x: 1, y: 0, z: 0 }, { position: { x: 0, y: 0, z: 0 }, yaw: 0 });
      audio.stopAmbience();
    }).not.toThrow();
    audio.dispose();
  });

  it('computes bounded listener-relative pan and attenuation', () => {
    const listener = { position: { x: 0, y: 0, z: 0 }, yaw: 0 };
    expect(calculateSpatialAudioMix({ x: 0, y: 0, z: -5 }, listener)).toMatchObject({ pan: 0, attenuation: expect.any(Number) });
    expect(calculateSpatialAudioMix({ x: 5, y: 0, z: 0 }, listener).pan).toBeCloseTo(0.92);
    expect(calculateSpatialAudioMix({ x: -5, y: 0, z: 0 }, listener).pan).toBeCloseTo(-0.92);
    // Something at arm's length is not in one ear only, nor is something overhead.
    expect(calculateSpatialAudioMix({ x: 0.5, y: 0, z: 0 }, listener).pan).toBeLessThan(0.7);
    const midDistance = calculateSpatialAudioMix({ x: 0, y: 0, z: -16 }, listener);
    expect(midDistance.attenuation).toBeGreaterThan(0);
    expect(midDistance.attenuation).toBeLessThan(1);
    expect(calculateSpatialAudioMix({ x: 0, y: 0, z: -40 }, listener).attenuation).toBe(0);

    const rotated = calculateSpatialAudioMix({ x: 0, y: 0, z: -5 }, { ...listener, yaw: Math.PI / 2 });
    expect(rotated.pan).toBeCloseTo(0.92);
    expect(calculateSpatialAudioMix({ x: 0, y: 0, z: 0 }, listener).attenuation).toBe(1);
  });

  it('routes explicitly positioned noise through a clamped stereo panner', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    audio.noise('whisper');
    expect(MockAudioContext.instances[0].panners).toHaveLength(0);
    audio.noise('whisper', { x: 5, y: 0, z: 0 }, { position: { x: 0, y: 0, z: 0 }, yaw: 0 });

    const context = MockAudioContext.instances[0];
    expect(context.panners.length).toBeGreaterThan(0);
    expect(context.panners.every(panner => panner.pan.value > 0.9 && panner.pan.value <= 0.92)).toBe(true);
    audio.dispose();
  });

  it('routes the master through a limiter before the destination', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    expect(context.compressors).toHaveLength(1);
    expect(context.gains[0].connect).toHaveBeenCalledWith(context.compressors[0]);
    expect(context.compressors[0].connect).toHaveBeenCalledWith(context.destination);
    audio.dispose();
  });

  it('builds distinct per-map ambience and crossfades on map change', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    audio.startAmbience('hollow-lane');
    expect(audio.currentAmbienceMap).toBe('hollow-lane');
    const context = MockAudioContext.instances[0];
    const firstGraph = context.sources.filter(source => source.start.mock.calls.length > 0);
    expect(firstGraph.length).toBeGreaterThan(3);
    expect(firstGraph.every(source => source.stop.mock.calls.length === 0)).toBe(true);

    audio.setAmbienceMap('ashgrove-manor');
    expect(firstGraph.every(source => source.stop.mock.calls.some(([when]) => typeof when === 'number' && when > context.currentTime))).toBe(true);
    const secondGraph = context.sources.filter(source => source.start.mock.calls.length > 0 && !firstGraph.includes(source));
    expect(secondGraph.length).toBeGreaterThan(3);

    // Once the faded graph ends its nodes are disconnected and no restart loops occur.
    const countBefore = context.sources.length;
    for (const source of firstGraph) source.finish();
    expect(context.sources.length).toBe(countBefore);
    audio.setAmbienceMap('ashgrove-manor');
    expect(context.sources.length).toBe(countBefore);
    audio.dispose();
  });

  it('speeds up both the paired thuds and the breaths, then fades the last breath on recovery', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    const clips = vi.spyOn(audio as unknown as {playClip(name:string, voice:{gain:number; rate:number}):unknown}, 'playClip');
    function hear(level:number) {
      clips.mockClear();
      audio.setHeartbeat(level);
      // The random rest can put the same number of breaths in both five-second windows.
      // Measure onset spacing directly, excluding the rest inherited from the previous level.
      const onsets: number[] = [];
      for (let i = 0; i < 300; i++) {
        const before = clips.mock.calls.length;
        context.currentTime += 1 / 60;
        audio.update();
        if (clips.mock.calls.slice(before).some(([name]) => name === 'pant')) onsets.push(context.currentTime);
      }
      const calls = (name:string) => clips.mock.calls.filter(c=>c[0]===name);
      return { beats: calls('heart'), breaths: calls('pant'), interval: onsets.length >= 2 ? onsets[1] - onsets[0] : undefined };
    }
    const low = hear(0.12);
    expect(low.beats.length).toBeGreaterThan(0);
    expect(low.breaths).toHaveLength(0);
    const rising = hear(0.35);
    expect(rising.breaths.length).toBeGreaterThanOrEqual(2);
    const racing = hear(1);
    expect(racing.beats.length).toBeGreaterThan(rising.beats.length);
    expect(racing.beats.length % 2).toBe(0);
    expect(racing.breaths.length).toBeGreaterThanOrEqual(2);
    expect(racing.interval!).toBeLessThan(rising.interval!);
    expect(racing.breaths[0][1].gain).toBeGreaterThan(rising.breaths[0][1].gain);
    expect(racing.breaths[0][1].rate).toBeGreaterThan(rising.breaths[0][1].rate);
    const lastPant = clips.mock.calls.map(c=>c[0]).lastIndexOf('pant');
    const graph = clips.mock.results[lastPant].value as {sources:MockSourceNode[]};
    audio.setHeartbeat(0);
    expect(graph.sources[0].stop).toHaveBeenLastCalledWith(context.currentTime + 0.27);
    expect(hear(0)).toEqual({beats:[],breaths:[]});
    audio.dispose();
  });

  it('schedules heartbeats ahead of time without duplicating beats in one frame', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    audio.setHeartbeat(1);
    audio.update();
    const afterFirst = context.sources.length;
    expect(afterFirst).toBeGreaterThan(0);
    audio.update();
    audio.update();
    expect(context.sources.length).toBe(afterFirst);
    context.currentTime += AUDIO_TUNING.heartbeatFast + 0.01;
    audio.update();
    expect(context.sources.length).toBeGreaterThan(afterFirst);
    audio.setHeartbeat(0);
    const silent = context.sources.length;
    context.currentTime += 5;
    audio.update();
    expect(context.sources.length).toBe(silent);
    audio.dispose();
  });

  it('disconnects one-shot voices when they end and caps concurrent voices', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    audio.playCue('hit');
    expect(audio.activeVoiceCount).toBeGreaterThan(0);
    for (const source of context.sources) source.finish();
    expect(audio.activeVoiceCount).toBe(0);

    for (let i = 0; i < 200; i++) audio.playCue('roundStart');
    expect(audio.activeVoiceCount).toBeLessThanOrEqual(72);
    audio.stopAmbience();
    expect(audio.activeVoiceCount).toBe(0);
    audio.dispose();
  });

  it('positions cues and remote footsteps only with a listener and silences distant sources', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    audio.footstep('entity', { position: { x: 3, y: 0, z: 0 } });
    expect(context.sources).toHaveLength(0);

    audio.setListener({ position: { x: 0, y: 1.6, z: 0 }, yaw: 0 });
    audio.footstep('entity', { position: { x: 3, y: 0, z: 0 }, crouch: true });
    expect(context.panners.length).toBeGreaterThan(0);
    expect(context.panners.every(panner => panner.pan.value > 0)).toBe(true);

    const before = context.sources.length;
    audio.playCue('reveal', { x: 0, y: 0, z: -80 });
    audio.impact('bottle', 9, { x: 0, y: 0, z: 60 });
    expect(context.sources.length).toBe(before);
    audio.impact('crate', 6, { x: 0, y: 0, z: -4 });
    expect(context.sources.length).toBeGreaterThan(before);
    audio.dispose();
  });

  it('keeps every new API a silent no-op before unlock', () => {
    const audio = new GameAudio();
    expect(() => {
      audio.setListener({ position: { x: 0, y: 0, z: 0 }, yaw: 0 });
      audio.setHeartbeat(0.8);
      audio.setTension(1);
      audio.setAmbienceMap('hollow-lane');
      audio.startAmbience('ashgrove-manor');
      audio.update();
      audio.footstep('human', { sprint: true });
      audio.impact('chair', 5);
      audio.playCue('incapacitated');
      audio.noise('disturb', { x: 1, y: 0, z: 1 });
      audio.tone(220, 0.2);
    }).not.toThrow();
    expect(MockAudioContext.instances).toHaveLength(0);
    expect(audio.currentAmbienceMap).toBe('ashgrove-manor');
    audio.dispose();
  });

  it('muffles sources behind the listener more than sources in front', () => {
    const listener = { position: { x: 0, y: 0, z: 0 }, yaw: 0 };
    const front = calculateSpatialAudioMix({ x: 0, y: 0, z: -8 }, listener);
    const back = calculateSpatialAudioMix({ x: 0, y: 0, z: 8 }, listener);
    expect(back.lowpass!).toBeLessThan(front.lowpass!);
    expect(back.attenuation).toBeCloseTo(front.attenuation);
    const near = calculateSpatialAudioMix({ x: 0, y: 0, z: -3 }, listener);
    expect(near.attenuation).toBeGreaterThan(front.attenuation);
  });
});
describe('GameAudio feature cues', () => {
  beforeEach(() => {
    MockAudioContext.instances = [];
    MockAudioContext.resumeFailures = 0;
    installAudioEnvironment();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    restoreGlobal('window', originalWindow);
    restoreGlobal('navigator', originalNavigator);
  });

  it('maps motion bearings to pan and muffling', () => {
    expect(motionBearingMix('ahead')).toMatchObject({ pan: 0 });
    expect(motionBearingMix('left')!.pan).toBeLessThan(-0.5);
    expect(motionBearingMix('right')!.pan).toBeGreaterThan(0.5);
    expect(motionBearingMix('behind')!.pan).toBe(0);
    expect(motionBearingMix('behind')!.lowpass).toBeLessThan(motionBearingMix('ahead')!.lowpass / 4);
    expect(motionBearingMix(undefined)).toBeUndefined();
  });

  it('pans motion pings by bearing and plays an unpanned blip for no motion', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    audio.motionPing('left');
    expect(context.panners.length).toBeGreaterThan(0);
    expect(context.panners.every(p => p.pan.value === -AUDIO_TUNING.motionPan)).toBe(true);
    const panners = context.panners.length;
    audio.motionPing('right');
    expect(context.panners.slice(panners).every(p => p.pan.value === AUDIO_TUNING.motionPan)).toBe(true);
    const before = context.sources.length;
    const pannersBefore = context.panners.length;
    audio.motionPing(undefined);
    expect(context.sources.length).toBeGreaterThan(before);
    expect(context.panners.length).toBe(pannersBefore);
    audio.dispose();
  });

  it('plays decoys through exactly the same footstep path as real footsteps', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.37);
    const listener = { position: { x: 0, y: 1.6, z: 0 }, yaw: 0 };
    const record = async (kind: string) => {
      MockAudioContext.instances = [];
      const audio = new GameAudio();
      await audio.unlock();
      const context = MockAudioContext.instances[0];
      audio.noise(kind, { x: 4, y: 0, z: -3 }, listener);
      const out = {
        sources: context.sources.map(s => [s.type, s.frequency.value, s.start.mock.calls[0]?.[0]]),
        pans: context.panners.map(p => p.pan.value),
      };
      audio.dispose();
      return out;
    };
    const real = await record('footsteps');
    const decoy = await record('decoy');
    expect(real.sources.length).toBe(AUDIO_TUNING.footstepTrailSteps);
    expect(decoy).toEqual(real);
  });

  it('chooses round-end music from the local perspective', () => {
    expect(roundEndCue('humans', 'human')).toBe('roundWinHumans');
    expect(roundEndCue('humans', 'entity')).toBe('roundLose');
    expect(roundEndCue('entity', 'entity')).toBe('roundWinEntity');
    expect(roundEndCue('entity', 'human')).toBe('roundLose');
    expect(roundEndCue('none', 'human')).toBe('roundEnd');
    expect(roundEndCue(undefined, 'human')).toBe('roundEnd');
  });

  it('starts, retunes and fades persistent layers without leaking', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    audio.setChannel('ward', 0);
    expect(audio.activeLayerCount).toBe(1);
    const started = context.sources.length;
    audio.setChannel('ward', 0.5);
    expect(context.sources.length).toBe(started); // retuned, not rebuilt
    audio.setHunger(0.9, true);
    audio.setExposed(true);
    audio.setFocus(true, false);
    audio.setPain(0.8);
    expect(audio.activeLayerCount).toBe(5);
    audio.setChannel(undefined);
    audio.setHunger(0, false);
    expect(audio.activeLayerCount).toBe(3);
    audio.stopAmbience();
    expect(audio.activeLayerCount).toBe(0);
    expect(context.sources.every(s => s.stop.mock.calls.length > 0)).toBe(true);
    audio.dispose();
  });

  it('muffles the mix through a shared low-pass for blackouts', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    audio.setMuffle(1);
    expect(audio.muffleLevel).toBe(1);
    audio.setMuffle(0);
    expect(audio.muffleLevel).toBe(0);
    audio.dispose();
  });

  it('keeps ward pulses audible and directional for the entity even when far away', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    const listener = { position: { x: 0, y: 1.6, z: 0 }, yaw: 0 };
    audio.wardPulse({ x: 45, y: 0, z: 0 }, false, listener);
    expect(context.sources).toHaveLength(0);
    audio.wardPulse({ x: 45, y: 0, z: 0 }, true, listener);
    expect(context.sources.length).toBeGreaterThan(0);
    expect(context.panners.every(p => p.pan.value > 0.9)).toBe(true);
    audio.dispose();
  });

  it('plays every new cue and escalating containment without throwing', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    for (const cue of ['wardLit', 'wardPulse', 'revive', 'blackout', 'blackoutDistant', 'blackoutCast', 'decoyCast', 'motionClear', 'exposedHiss', 'exposeSting', 'empowered', 'batteryLow', 'batteryDead', 'roundWinHumans', 'roundWinEntity', 'roundLose', 'veilSizzle', 'unveiled', 'bindSeal', 'snuff', 'snuffDistant', 'bindingHour', 'longDark', 'clockTick', 'pingBell', 'pingCast'] as const) {
      for (const s of context.sources) s.finish();
      const before = context.sources.length;
      audio.playCue(cue);
      expect(context.sources.length, cue).toBeGreaterThan(before);
    }
    for (const s of context.sources) s.finish();
    let before = context.sources.length;
    audio.containment(1, 4);
    const one = context.sources.length - before;
    for (const s of context.sources) s.finish();
    before = context.sources.length;
    audio.containment(4, 4);
    expect(context.sources.length - before).toBeGreaterThan(one * 3);
    audio.reviveRelief();
    audio.dispose();
  });
});

describe('GameAudio voice bus and objective layers', () => {
  beforeEach(() => {
    MockAudioContext.instances = [];
    MockAudioContext.resumeFailures = 0;
    installAudioEnvironment();
  });
  afterEach(() => {
    restoreGlobal('window', originalWindow);
    restoreGlobal('navigator', originalNavigator);
  });

  it('exposes the context and a pre-limiter voice bus, and ducks ambience for voices', async () => {
    const audio = new GameAudio();
    expect(audio.getContext()).toBeUndefined();
    expect(audio.getVoiceBus()).toBeUndefined();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    expect(audio.getContext()).toBe(context);
    const voice = audio.getVoiceBus() as unknown as MockGainNode;
    const master = context.gains[0];
    expect(voice.connect).toHaveBeenCalledWith(master);
    const ambience = context.gains[2];
    audio.setVoiceActivity(1);
    const ducked = ambience.gain.targetCalls.at(-1)![0];
    audio.setVoiceActivity(0);
    const full = ambience.gain.targetCalls.at(-1)![0];
    expect(ducked / full).toBeCloseTo(1 - AUDIO_TUNING.voiceDuck);
    audio.dispose();
    expect(audio.getVoiceBus()).toBeUndefined();
  });

  it('raises the ambience bed when wards are dark and adds warmth when lit', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    const ambience = context.gains[2];
    audio.setLightBalance(0);
    const dark = ambience.gain.targetCalls.at(-1)![0];
    expect(audio.activeLayerCount).toBe(0);
    audio.setLightBalance(1);
    const lit = ambience.gain.targetCalls.at(-1)![0];
    expect(dark).toBeGreaterThan(lit);
    expect(audio.activeLayerCount).toBe(1);
    audio.setLightBalance(undefined);
    expect(audio.activeLayerCount).toBe(0);
    audio.setBindingHour(true);
    audio.setLongDark(true);
    audio.setPresence(0.66, -0.5);
    expect(audio.activeLayerCount).toBe(3);
    expect(context.panners.some(p => p.pan.value === -0.5)).toBe(true);
    audio.setEcho(true);
    audio.setEcho(false);
    audio.dispose();
  });

  it('keeps map-wide snuff thuds and ping bells audible and directional', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    const listener = { position: { x: 0, y: 1.6, z: 0 }, yaw: 0 };
    audio.snuffed({ x: -60, y: 0, z: 0 }, false, listener);
    expect(context.panners.length).toBeGreaterThan(0);
    expect(context.panners.every(p => p.pan.value < -0.9)).toBe(true);
    const before = context.panners.length;
    audio.pingBell({ x: 50, y: 0, z: 0 }, listener);
    expect(context.panners.slice(before).every(p => p.pan.value > 0.9)).toBe(true);
    const sources = context.sources.length;
    audio.snuffed({ x: 1, y: 0, z: 0 }, true, listener);
    expect(context.sources.length).toBeGreaterThan(sources);
    audio.dispose();
  });
});

describe('GameAudio flicker and fire loops', () => {
  beforeEach(() => {
    MockAudioContext.instances = [];
    MockAudioContext.resumeFailures = 0;
    installAudioEnvironment();
  });
  afterEach(() => {
    restoreGlobal('window', originalWindow);
    restoreGlobal('navigator', originalNavigator);
  });

  it('schedules denser flashlight crackles at higher flicker steps and stops at 0', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    const count = (step: number) => {
      audio.setFlicker(step);
      const before = context.sources.length;
      for (let i = 0; i < 300; i++) { context.currentTime += 1 / 60; audio.update(); }
      return context.sources.length - before;
    };
    const low = count(1);
    const high = count(3);
    expect(low).toBeGreaterThan(0);
    expect(high).toBeGreaterThan(low * 2);
    expect(count(0)).toBe(0);
    expect(audio.flickerStep).toBe(0);
    audio.dispose();
  });

  it('spatializes one fire loop per flame, louder for the local carrier, and fades removed ones', async () => {
    const audio = new GameAudio();
    await audio.unlock();
    const context = MockAudioContext.instances[0];
    audio.setListener({ position: { x: 0, y: 1.6, z: 0 }, yaw: 0 });
    audio.setFireSources([
      { id: 'me', position: { x: 0, y: 1, z: 0 }, local: true },
      { id: 'ally', position: { x: 6, y: 1, z: 0 } },
      { id: 'drop', position: { x: -5, y: 0, z: 0 }, sputter: 0.9 },
      { id: 'far', position: { x: 80, y: 0, z: 0 } },
    ]);
    expect(audio.activeFireCount).toBe(3);
    const started = context.sources.length;
    audio.setFireSources([{ id: 'me', position: { x: 0, y: 1, z: 0 }, local: true }, { id: 'ally', position: { x: 6, y: 1, z: 0 } }]);
    expect(audio.activeFireCount).toBe(2);
    expect(context.panners.some(p => p.pan.value > 0.5)).toBe(true);
    // Updating existing flames does not rebuild them (pops aside).
    expect(context.sources.length - started).toBeLessThanOrEqual(1);
    audio.stopAmbience();
    expect(audio.activeFireCount).toBe(0);
    audio.dispose();
  });
});

describe('GameAudio wave 3 (Purge, omens, tools)', () => {
  beforeEach(() => {
    MockAudioContext.instances = [];
    MockAudioContext.resumeFailures = 0;
    installAudioEnvironment();
  });
  afterEach(() => {
    restoreGlobal('window', originalWindow);
    restoreGlobal('navigator', originalNavigator);
  });

  it('caps rapid remote gunfire per window and never exceeds the voice pool', async () => {
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(true);
    audio.setListener({ position: { x: 0, y: 1.6, z: 0 }, yaw: 0 });
    for (let i = 0; i < 40; i++) audio.shot('rifle', { x: 5, y: 1.4, z: -3 });
    expect(audio.recentShotCount).toBeLessThanOrEqual(AUDIO_TUNING.maxShotsPerWindow);
    expect(audio.activeVoiceCount).toBeLessThanOrEqual(72);
    // The listener's own shots always sound (degraded to one layer when the pool is busy).
    const before = MockAudioContext.instances[0].sources.length;
    audio.shot('shotgun');
    expect(MockAudioContext.instances[0].sources.length).toBeGreaterThan(before);
    // Time moves on: the window clears.
    MockAudioContext.instances[0].currentTime += 1;
    expect(audio.recentShotCount).toBe(0);
  });

  it('plays distinct rifle, shotgun and pistol reports, and a distant report beyond 30 m', async () => {
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(true);
    audio.setListener({ position: { x: 0, y: 1.6, z: 0 }, yaw: 0 });
    const context = MockAudioContext.instances[0];
    const count = (fn: () => void) => { const n = context.sources.length; fn(); context.currentTime += 1; return context.sources.length - n; };
    const rifle = count(() => audio.shot('rifle', { x: 3, y: 1.4, z: 0 }));
    const shotgun = count(() => audio.shot('shotgun', { x: 3, y: 1.4, z: 0 }));
    const pistol = count(() => audio.shot('pistol', { x: 3, y: 1.4, z: 0 }));
    const far = count(() => audio.shot('rifle', { x: 80, y: 1.4, z: 0 }));
    expect(rifle).toBeGreaterThan(0);
    expect(shotgun).toBeGreaterThan(0);
    expect(pistol).toBeGreaterThan(0);
    // Distant: still heard (map-wide) but a lighter, muffled report.
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(rifle);
  });

  it('mutes footsteps and ducks the ambience under the Hush; Cold Wind adds a wind layer', async () => {
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(true);
    const context = MockAudioContext.instances[0];
    const n = context.sources.length;
    audio.setOmen('hush', 1);
    expect(audio.hushAmount).toBe(1);
    audio.footstep('human', { sprint: true });
    expect(context.sources.length).toBe(n);
    audio.setOmen(undefined);
    audio.footstep('human');
    expect(context.sources.length).toBeGreaterThan(n);
    const layers = audio.activeLayerCount;
    audio.setOmen('coldWind', 1);
    expect(audio.activeLayerCount).toBe(layers + 1);
    audio.setOmen(undefined);
    expect(audio.activeLayerCount).toBe(layers);
  });

  it('reaches full silence when the Hush ramps in tiny steps', async () => {
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(true);
    for (let level = 0; level < 1; level += 0.009) audio.setOmen('hush', level);
    audio.setOmen('hush', 1);
    expect(audio.hushAmount).toBe(1);
    audio.dispose();
  });

  it('sounds the bell, wail, pounce, cling, camera, scanner, med kit, feed, reload and omen cues', async () => {
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(true);
    audio.setListener({ position: { x: 0, y: 1.6, z: 0 }, yaw: 0 });
    const context = MockAudioContext.instances[0];
    const cues: Array<() => void> = [
      () => audio.bell({ x: 60, y: 0, z: 0 }), () => audio.deathWail({ x: 4, y: 0, z: 0 }), () => audio.pounce({ x: 2, y: 2, z: 0 }),
      () => audio.pounceLand(), () => audio.clingScrape({ x: 1, y: 2.4, z: 1 }), () => audio.cameraFlash(), () => audio.scanner('near'),
      () => audio.scanner(undefined), () => audio.medkit(), () => audio.feed({ x: 2, y: 0, z: 0 }), () => audio.reload('rifle', 2100),
      () => audio.reload('shotgun', 2600), () => audio.dryFire(), () => audio.weaponSwap(), () => audio.batterySwap(),
      () => audio.omen('flicker'), () => audio.omen('bloodMoon'), () => audio.omen('coldWind'), () => audio.omen('hush'), () => audio.omen('bell'),
    ];
    for (const cue of cues) {
      const n = context.sources.length;
      cue();
      expect(context.sources.length).toBeGreaterThan(n);
      for (const source of context.sources) source.finish();
    }
    // Every voice is stopped and released after its envelope.
    expect(audio.activeVoiceCount).toBe(0);
  });

  it('accepts the feed channel', async () => {
    const audio = new GameAudio();
    expect(await audio.unlock()).toBe(true);
    const layers = audio.activeLayerCount;
    audio.setChannel('feed', 0.5);
    expect(audio.activeLayerCount).toBe(layers + 1);
    audio.setChannel(undefined);
    expect(audio.activeLayerCount).toBe(layers);
  });
});

describe('GameAudio world sounds and landings', () => {
  beforeEach(() => { MockAudioContext.instances = []; MockAudioContext.resumeFailures = 0; installAudioEnvironment(); });
  afterEach(() => { vi.restoreAllMocks(); restoreGlobal('window', originalWindow); restoreGlobal('navigator', originalNavigator); });
  const KINDS = ['carAlarm', 'busHorn', 'garageDoor', 'television', 'mailbox', 'pumpkin', 'streetlight', 'window', 'doorbell'];
  const near = { x: 4, y: 1, z: 0 };
  async function ready() {
    const audio = new GameAudio();
    await audio.unlock();
    audio.setListener({ position: { x: 0, y: 1.6, z: 0 }, yaw: 0 });
    return { audio, context: MockAudioContext.instances.at(-1)! };
  }

  it('separates grunts, heavy cries, monster pain and door sounds',async()=>{
    const {audio}=await ready();
    const play=vi.spyOn(audio as unknown as {playClip:(name:string,options:unknown)=>unknown},'playClip');
    audio.hurt('human',35);
    audio.hurt('human',60,near);
    audio.hurt('entity',50,near);
    audio.door('+',near);
    audio.door('x',near);
    expect(play.mock.calls.map(c=>c[0])).toEqual(['grunt','painCry','beastHurt','creakDoor','slam','branch','slam','clatter']);
    audio.dispose();
  });

  it('hits once on the lunge, without warning or distance falloff, and leaves apparitions quiet', async () => {
    const { audio } = await ready();
    const play = vi.spyOn(audio as unknown as {playClip:(name:string,options:unknown)=>unknown},'playClip');
    audio.phantom('jumpscare', { x: 500, y: 0, z: 0 });
    expect(play.mock.calls).toEqual([['lunge', { gain: 0.7, rate: 1, delay: 0.13 }]]);
    play.mockClear();
    audio.phantom('apparition', near);
    expect(play.mock.calls.map(([name]) => name)).toEqual(['whisper']);
    audio.dispose();
  });

  it('plays one air rush per real throw and stops following props on landing or removal',async()=>{
    const {audio}=await ready();
    const playing=vi.spyOn(audio as unknown as {playClip:(name:string,options:unknown)=>unknown},'playClip');
    const velocity={x:0,y:5,z:-7};
    for(const kind of ['chair','bottle','crate','case','barrier'] as const){
      playing.mockClear();
      audio.launchProp({type:'propThrow',byId:'me',propId:'prop',kind,velocity,position:near},true);
      expect(playing.mock.calls.filter(([name])=>name==='airCut')).toHaveLength(1);
      const flights=(audio as unknown as {flights:Map<string,{position:typeof near}>}).flights;
      const prop={id:'prop',kind,velocity,position:{...near,x:8},rotation:0};
      audio.trackThrows([prop]);
      expect(flights.get('prop')?.position.x).toBe(8);
      audio.trackThrows([{...prop,velocity:{x:0,y:0,z:0}}]);
      expect(flights.size).toBe(0);
      playing.mockClear();
      audio.impact(kind,7,near);
      expect(playing.mock.calls.length).toBeGreaterThan(1);
    }
    audio.dispose();
  });
  it('a private silence only ducks the room and clears on timeout or restart',async()=>{
    const {audio,context}=await ready();
    const bus=(audio as unknown as {ambienceBus:MockGainNode}).ambienceBus;
    audio.dread('silence',near,'grand-aspen');
    expect(bus.gain.value).toBe(0);
    context.currentTime+=5;audio.update();
    expect(bus.gain.value).toBeGreaterThan(0);
    audio.dread('silence',near,'grand-aspen');
    audio.clearDread();
    expect(bus.gain.value).toBeGreaterThan(0);
    audio.dispose();
  });

  it('gives every kind a voice for start and sabotage, and ignores what it does not know', async () => {
    const { audio, context } = await ready();
    for (const kind of KINDS) {
      const before = context.sources.length;
      audio.reactive(kind, 'start', near, kind);
      expect(context.sources.length, kind).toBeGreaterThan(before);
      audio.reactive(kind, 'stop', near, kind);
      const broken = context.sources.length;
      context.currentTime += 3;
      audio.reactive(kind, 'sabotage', near, kind);
      expect(context.sources.length, kind).toBeGreaterThan(broken);
    }
    const count = context.sources.length;
    audio.reactive('teapot', 'start', near, 'x'); audio.reactive('teapot', 'stop', near, 'x');
    audio.reactive('carAlarm', 'start', { x: NaN, y: 0, z: 0 }, 'x');
    expect(context.sources.length).toBe(count);
    audio.dispose();
  });

  it('gives up by itself when nobody sends a stop, and never runs more than six at once', async () => {
    const { audio, context } = await ready();
    for (let i = 0; i < 12; i++) audio.reactive('carAlarm', 'start', { x: i, y: 1, z: 0 }, `car-${i}`);
    expect(audio.activeReactionCount).toBe(6);
    for (let i = 0; i < 60; i++) { context.currentTime += 1; audio.update(); }
    expect(audio.activeReactionCount).toBe(0);
    const count = context.sources.length;
    context.currentTime += 1; audio.update();
    expect(context.sources.length).toBe(count);
    audio.dispose();
  });

  it('breaks a thing once, whoever tells of it', async () => {
    const { audio, context } = await ready();
    audio.reactive('machine', 'sabotage', near, 'truck');
    const count = context.sources.length;
    audio.reactive('machine', 'sabotage', near, 'truck');
    audio.machineTurn('wrecked', near);
    expect(context.sources.length).toBe(count);
    audio.dispose();
  });

  it('plays one sound per step, and a landing in place of a step', async () => {
    const { audio, context } = await ready();
    const made = (run: () => void) => { const before = context.sources.length; run(); return context.sources.length - before; };
    expect(made(() => audio.footstep('human'))).toBe(1);
    expect(made(() => audio.footstep('entity'))).toBe(1);
    expect(made(() => audio.clingScrape(undefined, 1))).toBe(1);
    context.currentTime += 1;
    expect(made(() => audio.land('human', 4.5))).toBe(1);
    expect(made(() => audio.footstep('human'))).toBe(0);
    context.currentTime += 0.3;
    expect(made(() => audio.footstep('human'))).toBe(1);
    expect(made(() => audio.land('human', 1))).toBe(0);
    audio.dispose();
  });

  it('goes quiet by the clock alone: the same dice give the same lulls, whatever the players feel', async () => {
    const run = async (afraid: boolean) => {
      const dice = vi.spyOn(Math, 'random').mockImplementation(() => 0.5);
      const { audio, context } = await ready();
      audio.startAmbience();
      const lulls: number[] = [];
      for (let i = 0; i < 400; i++) {
        context.currentTime += 1;
        if (afraid) { audio.setTension(1); audio.setHeartbeat(1); audio.setPresence(1, 0.5); }
        audio.update();
        if ((audio as unknown as { lull: number }).lull) lulls.push(i);
      }
      audio.dispose(); dice.mockRestore();
      return lulls;
    };
    const calm = await run(false);
    expect(calm.length).toBeGreaterThan(5);
    expect(await run(true)).toEqual(calm);
  });
});
