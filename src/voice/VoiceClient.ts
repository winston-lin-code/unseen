/**
 * Browser half of proximity voice: full-mesh WebRTC (audio-only, mono Opus), receiver-side
 * spatial/radio/whisper mixing in Web Audio, sender-side gating, and the Unseen's MIMIC
 * (bounded ring-buffer capture of consenting humans + replay with a tape-warble tell).
 *
 * Nothing here is authoritative: radio transmit state, mimic windows and consent come from
 * the server (snapshot.voice / voice-* messages). Stolen clips live only in this tab's memory.
 */
import { NerveMeter } from './nerves';
import { getMap } from '../../shared/maps/registry';
import type { BlackoutState, Vec3 } from '../../shared/protocol';
import {
  DEFAULT_ICE_SERVERS, MIMIC_CLIP_MS, VOICE_LOS_INTERVAL_MS,
  horizontalDistance, isPolitePeer, isVoiceMessageType, mayCaptureVoice, mimicVoiceMix, proximityVoiceMix,
  radioReception, shouldSendVoice, voiceClass, voiceLineBlocked,
  type ClientVoiceMessage, type RadioReception, type ServerVoiceMessage, type VoiceClass, type VoiceErrorCode, type VoiceIceServer,
  type VoiceMix, type VoicePlayerLike, type VoiceSignal, type VoiceSnapshotFields,
} from '../../shared/voiceProtocol';
import { StolenVoiceStore, type StolenVoiceInfo } from './clipStore';
import { CAPTURE_PROCESSOR_NAME, VoiceRingCapture, captureWorkletSource } from './ringCapture';

export interface VoiceAudioHost {
  getContext?(): AudioContext | undefined;
  getVoiceBus?(): AudioNode | undefined;
  setVoiceActivity?(level: number): void;
}
export type MicState = 'off' | 'requesting' | 'on' | 'denied' | 'unsupported' | 'error';
export interface VoiceListenerPose { position: Vec3; yaw: number }
/** RoomSnapshot satisfies this structurally (voice is optional until merged into protocol). */
export interface VoiceSnapshotView {
  phase: 'lobby' | 'playing';
  mapId: string;
  roundEndsAt: number;
  serverTime: number;
  hostId?: string;
  players: readonly VoicePlayerLike[];
  blackouts?: readonly BlackoutState[];
  voice?: VoiceSnapshotFields;
}
export interface VoiceUiState {
  micState: MicState;
  radioBattery: number;
  /** V is down, whether or not anything is going out. */
  radioHeld: boolean;
  /** The battery gave out during this press: nothing more goes out until V is let go and pressed again. */
  radioFlat: boolean;
  radioTransmitting: boolean;
  radioJammed: boolean;
  /** Your own voice was picked up a moment ago. */
  micSpeaking: boolean;
  /** Not one non-zero sample for a long time: muted outside the game. */
  micSilent: boolean;
  /** The browser has not let audio start yet, so nothing goes out. */
  micAsleep: boolean;
  lastError?: string;
}

export type MimicRefusalCode = Extract<VoiceErrorCode, `mimic-${string}` | 'not-allowed'>;
/** News for the Unseen about its own stolen voices. */
export type MimicEvent =
  | { kind: 'stolen'; sourceId: string; name: string }
  | { kind: 'start'; sourceId: string; name: string; onlyFor?: string }
  /** `cut`: ended early (unveiled, or its owner left). */
  | { kind: 'end'; sourceId: string; name: string; onlyFor?: string; cut: boolean }
  | { kind: 'refused'; sourceId: string; code: MimicRefusalCode; targeted: boolean };
export interface PlayingMimic { sourceId: string; name: string; startedAt: number; until: number; onlyFor?: string }
/** Playing right now: where the server put it, and how loud it is this moment (0..1). */
export interface LiveMimic extends PlayingMimic { position?: Vec3; level: number }

/** Own-mic meter: about 30 readings a second. */
const METER_MS = 33;
/** The level at which other players' browsers count it as speech (CAPTURE_OPTS.threshold). */
const SPEAKING_LEVEL = 0.3;
const SPEAKING_HOLD_MS = 450;
/** Real microphones hiss; this long without a single non-zero sample is a mute switch. */
const MIC_SILENT_MS = 20_000;
const MIC_SILENT_MUTED_MS = 1500;
/** RMS to the 0..1 of the meters. */
const meterLevel = (samples: Float32Array, from = 0, to = samples.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  return to > from ? Math.min(1, Math.sqrt(Math.sqrt(sum / (to - from)) * 6)) : 0;
};

const CAPTURE_OPTS = { threshold: 0.015, minSpeechMs: 700, hangoverMs: 450 };
const SMOOTH = 0.08;

interface PeerGraph {
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  proxFilter: BiquadFilterNode;
  proxGain: GainNode;
  whisperFilter: BiquadFilterNode;
  whisperChop: GainNode;
  whisperGain: GainNode;
  panner: PannerNode;
  radioGain: GainNode;
  nodes: AudioNode[];
}
interface PeerCapture { node: AudioNode; port?: MessagePort; fallback?: VoiceRingCapture; enabled: boolean; sink: GainNode }
interface Peer {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  queue: Promise<void>;
  transceiver?: RTCRtpTransceiver;
  sendingTrack: MediaStreamTrack | null;
  wantSend: boolean;
  stream?: MediaStream;
  element?: HTMLAudioElement;
  graph?: PeerGraph;
  capture?: PeerCapture;
  sourcePos?: Vec3;
  flat: boolean;
  effectiveGain: number;
  wasTransmitting: boolean;
  closed: boolean;
}
interface LocalGraph {
  ctx: AudioContext;
  bus: AudioNode;
  ownBus?: GainNode;
  outDest: MediaStreamAudioDestinationNode;
  micGain: GainNode;
  staticGain: GainNode;
  mimicIn: GainNode;
  noise: AudioBuffer;
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
}

const toTarget = (param: AudioParam, value: number, ctx: AudioContext) => param.setTargetAtTime(value, ctx.currentTime, SMOOTH);

export class VoiceClient {
  private sendFn?: (msg: ClientVoiceMessage) => void;
  private iceServers: VoiceIceServer[] = DEFAULT_ICE_SERVERS.map(s => ({ ...s }));
  private readonly peers = new Map<string, Peer>();
  private readonly store = new StolenVoiceStore();
  private readonly listeners = new Set<(s: VoiceUiState) => void>();
  private localId = '';
  private snapshot?: VoiceSnapshotView;
  private pose?: VoiceListenerPose;
  private serverOffset = 0;
  private lastServerTime = 0;
  private lastMixAt = 0;
  private ownCtx?: AudioContext;
  private graph?: LocalGraph;
  private micStream?: MediaStream;
  private micSource?: MediaStreamAudioSourceNode;
  private micState: MicState = 'off';
  private micRequest = 0;
  private radioHeld = false;
  private radioFlat = false;
  private micLevel = 0;
  private meterAt = 0;
  private spokeAt = 0;
  private zeroSince = 0;
  private micSilent = false;
  private readonly mimicListeners = new Set<(e: MimicEvent) => void>();
  private playing?: PlayingMimic & { samples: Float32Array; rate: number };
  private radioSent = false;
  private selfWasTransmitting = false;
  private mimicPending?: { slot: number; sourceId: string; at: number; targeted: boolean };
  private mimicSource?: AudioBufferSourceNode;
  private mimicPlayingUntil = 0;
  /** The playing mimic is meant for this player alone. */
  private mimicOnlyFor?: string;
  private nerves = new NerveMeter();
  private nerveAnalyser?: AnalyserNode;
  private nerveFrame?: Float32Array<ArrayBuffer>;
  private nerveFedAt = 0;
  private nerveSentAt = 0;
  private nerveSent = 0;
  private workletReady?: Promise<boolean>;
  private lastError?: string;
  private lastUiKey = '';
  private disposed = false;
  /** Signals that arrived before our first snapshot told us our id. */
  private pendingSignals: Extract<ServerVoiceMessage, { type: 'voice-signal' }>[] = [];

  constructor(private readonly host: VoiceAudioHost = {}) {}

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------
  /** Begin voice for this socket session. Entering a room is agreeing to the disclosure shown before it. */
  start(sendFn: (msg: ClientVoiceMessage) => void) {
    this.sendFn = sendFn;
    this.disposed = false;
    this.send({ type: 'voice-consent', allow: true });
  }

  /** Route a server message. Returns true if it was a voice-* message. */
  handleServerMessage(raw: { type: string } | ServerVoiceMessage): boolean {
    if (!raw || !isVoiceMessageType(raw.type)) return false;
    const msg = raw as ServerVoiceMessage;
    switch (msg.type) {
      case 'voice-config':
        if (Array.isArray(msg.iceServers) && msg.iceServers.length) {
          this.iceServers = msg.iceServers;
          for (const p of this.peers.values()) try { p.pc.setConfiguration({ iceServers: this.iceServers }); } catch { /* older browsers */ }
        }
        break;
      case 'voice-signal': {
        if (!this.localId) { if (this.pendingSignals.length < 200) this.pendingSignals.push(msg); break; }
        if (msg.from === this.localId) break;
        const peer = this.peers.get(msg.from) ?? this.createPeer(msg.from);
        if (!peer) break;
        peer.queue = peer.queue.then(() => this.onSignal(peer, msg.signal)).catch(err => console.warn('[voice] signal', err));
        break;
      }
      case 'voice-mimic-start':
        this.playMimic(msg);
        break;
      case 'voice-error':
        this.lastError = msg.text;
        if (msg.code === 'radio-empty' && this.radioHeld) { this.radioFlat = true; this.playSquelch(false, undefined, 0.2); }
        if (this.mimicPending && (msg.code.startsWith('mimic') || msg.code === 'not-allowed')) {
          const { sourceId, targeted } = this.mimicPending;
          this.mimicPending = undefined;
          this.tell({ kind: 'refused', sourceId, targeted, code: msg.code as MimicRefusalCode });
        }
        this.emit(true);
        break;
    }
    return true;
  }

  /** Per-frame update with the latest snapshot and the local camera pose. */
  update(snapshot: VoiceSnapshotView, localId: string, listenerPose: VoiceListenerPose) {
    if (this.disposed || !this.sendFn) return;
    if (localId !== this.localId) { this.closeAllPeers(); this.store.purgeAll('room-leave'); this.store.resetHistory(); this.localId = localId; }
    if (!localId) return;
    if (snapshot.serverTime !== this.lastServerTime) { this.lastServerTime = snapshot.serverTime; this.serverOffset = snapshot.serverTime - Date.now(); }
    this.snapshot = snapshot;
    this.pose = listenerPose;
    this.ensureGraph();
    this.reconcilePeers();
    if (this.pendingSignals.length) { const queued = this.pendingSignals; this.pendingSignals = []; for (const m of queued) this.handleServerMessage(m); }
    const local = this.localPlayer();
    const voice = snapshot.voice;
    const consenting = new Set((voice?.roster ?? []).filter(r => r.consent).map(r => r.id));
    this.store.reconcile({
      localRole: local?.role, phase: snapshot.phase, roundKey: `${snapshot.phase}:${snapshot.roundEndsAt}`,
      mimicEnabled: voice?.mimicEnabled ?? false, presentIds: new Set(snapshot.players.map(p => p.id)), consentingIds: consenting,
    });
    if (local && voiceClass(local) !== 'human' && this.radioSent) this.setPushToTalkRadio(false);
    this.radioEdges();
    // The server ended it early (unveiled, its owner left): stop here too.
    if (this.playing && snapshot.serverTime > this.playing.startedAt && snapshot.serverTime < this.playing.until - 300 && !voice?.mimics.some(m => m.id === localId)) this.stopMimic(true);
    const now = Date.now();
    if (now - this.lastMixAt >= VOICE_LOS_INTERVAL_MS) { this.lastMixAt = now; this.recomputeMixes(); }
    this.applyPanning();
    this.readNerves(now);
    this.emit(false);
  }

  /** Open the microphone, required to enter a room. Call from a click or key press so audio can start. */
  async openMic(): Promise<MicState> {
    const request = ++this.micRequest;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      this.micState = 'unsupported'; this.emit(true); return this.micState;
    }
    this.ensureContext(true);
    this.micState = 'requesting'; this.emit(true);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false,
      });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (request !== this.micRequest) return this.micState;
      this.stopMic();
      this.micState = name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error';
      this.emit(true);
      return this.micState;
    }
    if (request !== this.micRequest || this.disposed) { stream.getTracks().forEach(t => t.stop()); return this.micState; }
    this.stopMic();
    this.micStream = stream;
    // Unplugged or taken away mid-game: try the next microphone once, by itself.
    stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (this.micStream === stream) void this.openMic(); });
    this.ensureGraph();
    this.connectMic();
    this.micState = 'on';
    void this.graph?.ctx.resume().catch(() => undefined);
    this.lastMixAt = 0;
    this.emit(true);
    return this.micState;
  }

  /** Walkie-talkie push-to-talk (hold V). The server decides whether we are actually transmitting. */
  setPushToTalkRadio(held: boolean) {
    if (held !== this.radioHeld) { this.radioHeld = held; this.radioFlat = false; this.emit(true); }
    const local = this.localPlayer();
    const canTalk = this.micState === 'on' && !!local && voiceClass(local) === 'human' && local.alive;
    const want = held && canTalk;
    if (want === this.radioSent) return;
    this.radioSent = want;
    this.send({ type: 'voice-radio', active: want });
    this.lastMixAt = 0;
  }

  private sendNerve(level: number, now: number) {
    if (level === this.nerveSent && (level === 0 || now - this.nerveSentAt < 1000)) return;
    this.nerveSent = level; this.nerveSentAt = now;
    this.send({ type: 'voice-nerve', level });
  }

  /** Our own mic: the meter thirty times a second, nerves ten; at most two small messages a second. */
  private readNerves(now: number) {
    const local = this.localPlayer(), analyser = this.nerveAnalyser;
    if (!analyser || this.micState !== 'on' || now - this.meterAt < METER_MS) return;
    const gap = now - this.meterAt;
    this.meterAt = now;
    this.nerveFrame ??= new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(this.nerveFrame);
    this.micLevel = meterLevel(this.nerveFrame);
    if (this.micLevel >= SPEAKING_LEVEL) this.spokeAt = now;
    // Only an unbroken run of readings from a running context says anything about a mute switch.
    if (this.micLevel > 0 || gap > 1000 || analyser.context.state !== 'running') this.zeroSince = now;
    this.micSilent = now - this.zeroSince > (this.micStream?.getAudioTracks()[0]?.muted ? MIC_SILENT_MUTED_MS : MIC_SILENT_MS);
    if (now - this.nerveFedAt < 100) return;
    this.nerveFedAt = now;
    const level = this.nerves.feed(this.nerveFrame, analyser.context.sampleRate);
    if (this.snapshot?.phase !== 'playing' || !local || voiceClass(local) !== 'human' || !local.alive) return;
    if (now - this.nerveSentAt >= 500) this.sendNerve(level < 0.05 ? 0 : Math.round(level * 20) / 20, now);
  }

  /** Entity: replay stolen voice `slot` (0-based) at a world position. Returns false if not possible locally. */
  mimic(slot: number, targetPosition: Vec3, targetId?: string): boolean {
    const local = this.localPlayer();
    const clip = this.store.get(slot);
    const now = this.serverNow();
    if (!local || local.role !== 'entity' || !clip || !this.snapshot?.voice?.mimicEnabled) return false;
    if (clip.readyAt > now || this.mimicPlayingUntil > now || (this.mimicPending && Date.now() - this.mimicPending.at < 1500)) return false;
    const durationMs = Math.min(MIMIC_CLIP_MS, Math.round(clip.samples.length / clip.sampleRate * 1000));
    this.mimicPending = { slot, sourceId: clip.sourceId, at: Date.now(), targeted: !!targetId };
    this.send({ type: 'voice-mimic', slot, sourceId: clip.sourceId, position: { x: targetPosition.x, y: targetPosition.y, z: targetPosition.z }, durationMs, ...(targetId ? { targetId } : {}) });
    return true;
  }

  getStolenVoices(): StolenVoiceInfo[] { return this.store.list(); }
  /** The stolen voice we are speaking in right now. */
  getMimic(): LiveMimic | undefined {
    const p = this.playing;
    if (!p) return undefined;
    const at = Math.max(0, Math.floor((this.serverNow() - p.startedAt) / 1000 * p.rate));
    const position = this.snapshot?.voice?.mimics.find(m => m.id === this.localId)?.position;
    return { sourceId: p.sourceId, name: p.name, startedAt: p.startedAt, until: p.until, onlyFor: p.onlyFor, position, level: meterLevel(p.samples, Math.min(at, p.samples.length), Math.min(at + 2048, p.samples.length)) };
  }
  onMimic(cb: (e: MimicEvent) => void): () => void { this.mimicListeners.add(cb); return () => this.mimicListeners.delete(cb); }
  /** How loud the player's own microphone is right now, 0..1 (display only). */
  getMicLevel(): number { return this.micState === 'on' ? this.micLevel : 0; }
  getMicState(): MicState { return this.micState; }
  getUiState(): VoiceUiState {
    const self = this.snapshot?.voice?.radio.find(r => r.id === this.localId);
    return {
      micState: this.micState,
      micSpeaking: this.micState === 'on' && Date.now() - this.spokeAt < SPEAKING_HOLD_MS, micSilent: this.micState === 'on' && this.micSilent,
      micAsleep: this.micState === 'on' && this.graph?.ctx.state !== 'running',
      radioHeld: this.radioHeld, radioFlat: this.radioFlat, radioBattery: self?.battery ?? 1, radioTransmitting: !!self?.transmitting, radioJammed: !!self?.jammed, lastError: this.lastError,
    };
  }
  onChange(cb: (s: VoiceUiState) => void): () => void { this.listeners.add(cb); cb(this.getUiState()); return () => this.listeners.delete(cb); }

  /** Leaving the room: close every peer, stop the mic, purge clips. */
  leaveRoom() {
    this.closeAllPeers();
    this.store.purgeAll('room-leave');
    this.store.resetHistory();
    this.stopMimic(true);
    if (this.radioSent) this.setPushToTalkRadio(false);
    this.stopMic();
    if (this.micState === 'on' || this.micState === 'requesting') this.micState = 'off';
    this.micRequest++;
    this.snapshot = undefined;
    this.localId = '';
    this.pendingSignals = [];
    this.mimicPending = undefined;
    this.radioHeld = false; this.radioSent = false; this.selfWasTransmitting = false;
    this.emit(true);
  }

  dispose() {
    this.leaveRoom();
    this.store.purgeAll('dispose');
    if (this.graph) {
      for (const s of this.graph.sources) try { s.stop(); } catch { /* already stopped */ }
      for (const n of this.graph.nodes) try { n.disconnect(); } catch { /* ignore */ }
    }
    this.graph = undefined;
    void this.ownCtx?.close().catch(() => undefined);
    this.ownCtx = undefined;
    this.sendFn = undefined;
    this.disposed = true;
    this.listeners.clear();
    this.mimicListeners.clear();
  }

  // -------------------------------------------------------------------------
  // Internals: state helpers
  // -------------------------------------------------------------------------
  private send(msg: ClientVoiceMessage) { this.sendFn?.(msg); }
  private serverNow() { return Date.now() + this.serverOffset; }
  private localPlayer() { return this.snapshot?.players.find(p => p.id === this.localId); }
  private tell(event: MimicEvent) { for (const cb of this.mimicListeners) cb(event); }
  private emit(force: boolean) {
    if (!this.listeners.size) return;
    const s = this.getUiState();
    const key = JSON.stringify([s.micState, Math.round(s.radioBattery * 20), s.radioHeld, s.radioFlat, s.radioTransmitting, s.radioJammed, s.micSilent, s.micAsleep, s.lastError]);
    if (!force && key === this.lastUiKey) return;
    this.lastUiKey = key;
    for (const cb of this.listeners) cb(s);
  }

  // -------------------------------------------------------------------------
  // Audio graph
  // -------------------------------------------------------------------------
  private ensureContext(allowCreate: boolean): AudioContext | undefined {
    const hostCtx = this.host.getContext?.();
    if (hostCtx && hostCtx.state !== 'closed') return hostCtx;
    if (this.ownCtx) return this.ownCtx;
    if (!allowCreate || typeof window === 'undefined' || !window.AudioContext) return undefined;
    try { this.ownCtx = new AudioContext(); void this.ownCtx.resume().catch(() => undefined); } catch { return undefined; }
    return this.ownCtx;
  }

  private ensureGraph(): LocalGraph | undefined {
    if (this.graph && this.graph.ctx.state !== 'closed') return this.graph;
    if (this.graph) {
      // The context was closed underneath us: forget every node bound to it.
      this.graph = undefined; this.micSource = undefined; this.workletReady = undefined;
      for (const p of this.peers.values()) { p.graph = undefined; p.capture = undefined; }
    }
    const ctx = this.ensureContext(false);
    if (!ctx) return undefined;
    const hostBus = this.host.getVoiceBus?.();
    let bus: AudioNode; let ownBus: GainNode | undefined;
    if (hostBus && hostBus.context === ctx) bus = hostBus;
    else { ownBus = ctx.createGain(); ownBus.gain.value = 0.9; ownBus.connect(ctx.destination); bus = ownBus; }

    const outDest = ctx.createMediaStreamDestination();
    outDest.channelCount = 1; outDest.channelCountMode = 'explicit';
    const micGain = ctx.createGain(); micGain.connect(outDest);

    // Static bed for radio (shared by all transmissions).
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const staticSrc = ctx.createBufferSource(); staticSrc.buffer = noise; staticSrc.loop = true;
    const staticFilter = ctx.createBiquadFilter(); staticFilter.type = 'bandpass'; staticFilter.frequency.value = 2400; staticFilter.Q.value = 0.6;
    const staticGain = ctx.createGain(); staticGain.gain.value = 0;
    staticSrc.connect(staticFilter).connect(staticGain).connect(bus);
    staticSrc.start();

    // Mimic chain: tape warble (LFO-modulated delay) + a reverb that does not match the room.
    const mimicIn = ctx.createGain();
    const warble = ctx.createDelay(0.05); warble.delayTime.value = 0.012;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 5.3;
    const lfoDepth = ctx.createGain(); lfoDepth.gain.value = 0.0022;
    lfo.connect(lfoDepth).connect(warble.delayTime); lfo.start();
    const dry = ctx.createGain(); dry.gain.value = 0.85;
    const verbDelay = ctx.createDelay(0.5); verbDelay.delayTime.value = 0.085;
    const verbFilter = ctx.createBiquadFilter(); verbFilter.type = 'lowpass'; verbFilter.frequency.value = 2200;
    const verbFb = ctx.createGain(); verbFb.gain.value = 0.38;
    const wet = ctx.createGain(); wet.gain.value = 0.35;
    const mimicOut = ctx.createGain();
    const monitor = ctx.createGain(); monitor.gain.value = 0.25;
    mimicIn.connect(warble);
    warble.connect(dry).connect(mimicOut);
    warble.connect(verbDelay).connect(verbFilter).connect(verbFb).connect(verbDelay);
    verbFilter.connect(wet).connect(mimicOut);
    mimicOut.connect(outDest);
    mimicOut.connect(monitor).connect(bus);

    this.graph = {
      ctx, bus, ownBus, outDest, micGain, staticGain, mimicIn, noise,
      nodes: [micGain, staticFilter, staticGain, mimicIn, warble, lfoDepth, dry, verbDelay, verbFilter, verbFb, wet, mimicOut, monitor, ...(ownBus ? [ownBus] : [])],
      sources: [staticSrc, lfo],
    };
    this.connectMic();
    for (const p of this.peers.values()) if (p.stream && !p.graph) this.buildPeerGraph(p);
    return this.graph;
  }

  private connectMic() {
    const g = this.graph;
    if (!g || !this.micStream || this.micSource) return;
    try {
      this.micSource = g.ctx.createMediaStreamSource(this.micStream);
      this.micSource.connect(g.micGain);
      this.nerveAnalyser = g.ctx.createAnalyser();
      this.nerveAnalyser.fftSize = 2048;
      this.nerveFrame = undefined;
      this.nerves = new NerveMeter();
      this.micSource.connect(this.nerveAnalyser);
    } catch (err) { console.warn('[voice] mic graph', err); }
  }

  private stopMic() {
    try { this.micSource?.disconnect(); } catch { /* ignore */ }
    this.micSource = undefined;
    this.nerveAnalyser = undefined;
    this.micLevel = 0; this.meterAt = 0; this.micSilent = false;
    this.micStream?.getTracks().forEach(t => t.stop());
    this.micStream = undefined;
    for (const p of this.peers.values()) this.applySendGate(p, false);
  }

  private outgoingTrack(): MediaStreamTrack | null {
    return this.graph?.outDest.stream.getAudioTracks()[0] ?? null;
  }

  private buildPeerGraph(peer: Peer) {
    const g = this.graph;
    if (!g || !peer.stream || peer.graph) return;
    const ctx = g.ctx;
    let source: MediaStreamAudioSourceNode;
    try { source = ctx.createMediaStreamSource(peer.stream); } catch { return; }
    const analyser = ctx.createAnalyser(); analyser.fftSize = 256;
    const proxFilter = ctx.createBiquadFilter(); proxFilter.type = 'lowpass'; proxFilter.frequency.value = 16000;
    const proxGain = ctx.createGain(); proxGain.gain.value = 0;
    const whisperFilter = ctx.createBiquadFilter(); whisperFilter.type = 'bandpass'; whisperFilter.frequency.value = 1800; whisperFilter.Q.value = 1.4;
    const whisperChop = ctx.createGain();
    const whisperGain = ctx.createGain(); whisperGain.gain.value = 0;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF'; panner.distanceModel = 'linear'; panner.rolloffFactor = 0; panner.refDistance = 1; panner.maxDistance = 10000;
    const radioHp = ctx.createBiquadFilter(); radioHp.type = 'highpass'; radioHp.frequency.value = 300;
    const radioLp = ctx.createBiquadFilter(); radioLp.type = 'lowpass'; radioLp.frequency.value = 3000;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) { const x = i / (curve.length - 1) * 2 - 1; curve[i] = Math.tanh(3 * x) / Math.tanh(3); }
    shaper.curve = curve;
    const radioGain = ctx.createGain(); radioGain.gain.value = 0;
    source.connect(analyser);
    source.connect(proxFilter).connect(proxGain).connect(panner);
    source.connect(whisperFilter).connect(whisperChop).connect(whisperGain).connect(panner);
    panner.connect(g.bus);
    source.connect(radioHp).connect(radioLp).connect(shaper).connect(radioGain).connect(g.bus);
    peer.graph = { source, analyser, proxFilter, proxGain, whisperFilter, whisperChop, whisperGain, panner, radioGain, nodes: [source, analyser, proxFilter, proxGain, whisperFilter, whisperChop, whisperGain, panner, radioHp, radioLp, shaper, radioGain] };
    this.lastMixAt = 0;
  }

  private teardownPeerGraph(peer: Peer) {
    for (const n of peer.graph?.nodes ?? []) try { n.disconnect(); } catch { /* ignore */ }
    peer.graph = undefined;
    this.destroyCapture(peer);
  }

  // -------------------------------------------------------------------------
  // Peers / signaling (perfect negotiation, polite = lower id)
  // -------------------------------------------------------------------------
  private reconcilePeers() {
    const snap = this.snapshot!;
    const ids = new Set(snap.players.filter(p => !p.bot && p.id !== this.localId).map(p => p.id));
    for (const id of ids) if (!this.peers.has(id)) this.createPeer(id);
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this.closePeer(id);
  }

  private createPeer(id: string): Peer | undefined {
    if (typeof RTCPeerConnection === 'undefined' || !this.localId) return undefined;
    let pc: RTCPeerConnection;
    try { pc = new RTCPeerConnection({ iceServers: this.iceServers }); } catch (err) { console.warn('[voice] peer', err); return undefined; }
    const peer: Peer = {
      id, pc, polite: isPolitePeer(this.localId, id), makingOffer: false, ignoreOffer: false, queue: Promise.resolve(),
      sendingTrack: null, wantSend: false, flat: false, effectiveGain: 0, wasTransmitting: false, closed: false,
    };
    this.peers.set(id, peer);
    if (!peer.polite) {
      const t = pc.addTransceiver('audio', { direction: 'sendrecv' });
      this.preferOpus(t);
      peer.transceiver = t;
    }
    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) this.sendSignal(id, { kind: 'description', description: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      } catch (err) { console.warn('[voice] negotiation', err); } finally { peer.makingOffer = false; }
    };
    pc.onicecandidate = ({ candidate }) => this.sendSignal(id, { kind: 'candidate', candidate: candidate ? candidate.toJSON() : null });
    pc.ontrack = (event) => {
      if (!peer.transceiver) { peer.transceiver = event.transceiver; this.preferOpus(event.transceiver); }
      this.attachStream(peer, event.streams[0] ?? new MediaStream([event.track]));
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') try { pc.restartIce(); } catch { /* ignore */ }
    };
    return peer;
  }

  private async onSignal(peer: Peer, signal: VoiceSignal) {
    if (peer.closed) return;
    const pc = peer.pc;
    if (signal.kind === 'description') {
      const description = signal.description as RTCSessionDescriptionInit;
      const offerCollision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
      peer.ignoreOffer = !peer.polite && offerCollision;
      if (peer.ignoreOffer) return;
      await pc.setRemoteDescription(description);
      if (description.type === 'offer') {
        if (!peer.transceiver) peer.transceiver = pc.getTransceivers().find(t => t.receiver.track?.kind === 'audio');
        if (peer.transceiver) { peer.transceiver.direction = 'sendrecv'; this.preferOpus(peer.transceiver); }
        await pc.setLocalDescription();
        if (pc.localDescription) this.sendSignal(peer.id, { kind: 'description', description: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
        this.applySendGate(peer, peer.wantSend);
      }
      return;
    }
    try { await pc.addIceCandidate(signal.candidate ?? undefined); } catch (err) { if (!peer.ignoreOffer) console.warn('[voice] ice', err); }
  }

  private sendSignal(target: string, signal: VoiceSignal) { this.send({ type: 'voice-signal', target, signal }); }

  private preferOpus(t: RTCRtpTransceiver) {
    try {
      const caps = typeof RTCRtpReceiver !== 'undefined' ? RTCRtpReceiver.getCapabilities?.('audio') : null;
      if (!caps || !t.setCodecPreferences) return;
      const opus = caps.codecs.filter(c => /opus/i.test(c.mimeType));
      if (opus.length) t.setCodecPreferences([...opus, ...caps.codecs.filter(c => !/opus/i.test(c.mimeType))]);
    } catch { /* not supported: browser default is Opus anyway */ }
  }

  private attachStream(peer: Peer, stream: MediaStream) {
    if (peer.stream === stream) return;
    this.teardownPeerGraph(peer);
    peer.stream = stream;
    // Chrome only pulls remote WebRTC audio into Web Audio if a media element consumes the stream.
    try {
      if (!peer.element) { peer.element = new Audio(); peer.element.muted = true; peer.element.autoplay = true; }
      peer.element.srcObject = stream;
      void peer.element.play().catch(() => undefined);
    } catch { /* non-browser */ }
    this.buildPeerGraph(peer);
  }

  private closePeer(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    peer.closed = true;
    this.teardownPeerGraph(peer);
    if (peer.element) { peer.element.pause(); peer.element.srcObject = null; }
    try { peer.pc.close(); } catch { /* ignore */ }
    this.peers.delete(id);
    this.store.purgeSource(id, 'source-left');
  }
  private closeAllPeers() { for (const id of [...this.peers.keys()]) this.closePeer(id); }

  /** Attach / detach our outgoing track for one peer (no renegotiation needed). */
  private applySendGate(peer: Peer, want: boolean) {
    peer.wantSend = want;
    const sender = peer.transceiver?.sender;
    if (!sender || peer.closed) return;
    const track = want ? this.outgoingTrack() : null;
    if (sender.track === track || peer.sendingTrack === track) return;
    peer.sendingTrack = track;
    void sender.replaceTrack(track).catch(err => console.warn('[voice] replaceTrack', err));
  }

  // -------------------------------------------------------------------------
  // Mixing (≈5 Hz) and panning (per frame)
  // -------------------------------------------------------------------------
  private recomputeMixes() {
    const snap = this.snapshot, local = this.localPlayer(), g = this.graph;
    if (!snap || !local) return;
    const now = this.serverNow();
    const phase = snap.phase;
    const collisions = getMap(snap.mapId).collisions;
    const localClass = voiceClass(local);
    const voice = snap.voice;
    const consent = new Map((voice?.roster ?? []).map(r => [r.id, r.consent]));
    const selfRadio = voice?.radio.find(r => r.id === local.id);
    const selfMimicActive = this.mimicPlayingUntil > now;
    let staticLevel = selfRadio?.transmitting && selfRadio.jammed ? 0.08 : 0;
    let activity = 0;
    if (g) toTarget(g.micGain.gain, localClass === 'entity' && phase !== 'lobby' ? 0 : 1, g.ctx);
    const micLive = this.micState === 'on' && (localClass !== 'entity' || phase === 'lobby');

    for (const peer of this.peers.values()) {
      const speaker = snap.players.find(p => p.id === peer.id);
      if (!speaker) continue;
      const speakerClass = voiceClass(speaker);
      const distance = horizontalDistance(local.position, speaker.position);
      // --- outgoing gate
      const gate = shouldSendVoice({
        speaker: localClass, receiver: speakerClass, distance, phase,
        radioTransmitting: !!selfRadio?.transmitting && !selfRadio.jammed, mimicActive: selfMimicActive, currentlySending: !!peer.sendingTrack,
      });
      const meant = !selfMimicActive || !this.mimicOnlyFor || this.mimicOnlyFor === peer.id;
      this.applySendGate(peer, gate && meant && (micLive || selfMimicActive));

      // --- incoming mix
      const mimic = speakerClass === 'entity' ? voice?.mimics.find(m => m.id === speaker.id && m.until > now && m.startedAt <= now + 250 && (!m.onlyFor || m.onlyFor === local.id)) : undefined;
      const sourcePos = mimic ? mimic.position : speaker.position;
      const srcDistance = horizontalDistance(local.position, sourcePos);
      const blocked = srcDistance > 0.5 && voiceLineBlocked(collisions, local.position, sourcePos);
      const mix: VoiceMix = mimic ? mimicVoiceMix(localClass, srcDistance, blocked) : proximityVoiceMix(localClass, speakerClass, srcDistance, blocked, phase);
      const tx = voice?.radio.find(r => r.id === speaker.id && r.transmitting);
      const reception: RadioReception = tx ? radioReception(local, { ...speaker, jammed: tx.jammed }, snap.blackouts, now) : { mode: 'none', gain: 0 };
      if (reception.mode === 'static') staticLevel = Math.max(staticLevel, 0.1 * reception.gain / 0.5);
      else if (reception.mode === 'radio') staticLevel = Math.max(staticLevel, 0.025);

      let proxGain = mix.mode === 'spatial' || mix.mode === 'flat' ? mix.gain : 0;
      let lowpass = mix.lowpass;
      if (reception.mode === 'overheard' && reception.gain > proxGain) { proxGain = reception.gain; lowpass = 1200; }
      const whisper = mix.mode === 'whisper' ? mix.gain : 0;
      const radio = reception.mode === 'radio' ? reception.gain : 0;
      peer.sourcePos = sourcePos;
      peer.flat = mix.mode === 'flat';
      peer.effectiveGain = Math.max(proxGain, whisper, radio);

      if (g && peer.graph) {
        const pg = peer.graph;
        toTarget(pg.proxGain.gain, proxGain, g.ctx);
        toTarget(pg.proxFilter.frequency, lowpass, g.ctx);
        toTarget(pg.whisperGain.gain, whisper, g.ctx);
        toTarget(pg.whisperFilter.frequency, mix.muffled ? 1200 : 1800, g.ctx);
        toTarget(pg.whisperChop.gain, whisper > 0 && Math.random() < 0.35 ? 0.05 : 1, g.ctx); // broken whisper
        toTarget(pg.radioGain.gain, radio, g.ctx);
        if (peer.effectiveGain > 0) {
          const buf = new Float32Array(pg.analyser.fftSize);
          pg.analyser.getFloatTimeDomainData(buf);
          let sum = 0; for (const v of buf) sum += v * v;
          activity = Math.max(activity, Math.sqrt(sum / buf.length) * peer.effectiveGain * 6);
        }
      }

      // --- capture (entity only, consenting humans it can currently hear)
      const capture = mayCaptureVoice({
        localClass, phase, mimicEnabled: !!voice?.mimicEnabled, sourceClass: speakerClass, consent: consent.get(speaker.id) === true, distance,
      }) && mix.mode !== 'silent';
      this.setCaptureEnabled(peer, capture);
    }
    if (g) toTarget(g.staticGain.gain, staticLevel, g.ctx);
    this.host.setVoiceActivity?.(Math.max(0, Math.min(1, activity)));
  }

  private applyPanning() {
    const pose = this.pose;
    if (!pose) return;
    const cos = Math.cos(pose.yaw), sin = Math.sin(pose.yaw);
    for (const peer of this.peers.values()) {
      const panner = peer.graph?.panner;
      if (!panner || !peer.sourcePos || peer.effectiveGain <= 0) continue;
      // Listener-relative coordinates; Web Audio's default listener faces -Z with +X to the right.
      let x = 0, y = 0, z = -1;
      if (!peer.flat) {
        const dx = peer.sourcePos.x - pose.position.x, dz = peer.sourcePos.z - pose.position.z;
        x = dx * cos - dz * sin;
        const forward = -dx * sin - dz * cos;
        z = -forward;
        y = (peer.sourcePos.y - pose.position.y) * 0.5;
        if (Math.hypot(x, z) < 0.3) { x = 0; z = -0.3; }
      }
      this.setPannerPosition(panner, x, y, z);
    }
  }

  private setPannerPosition(panner: PannerNode, x: number, y: number, z: number) {
    if (panner.positionX) {
      const t = panner.context.currentTime;
      panner.positionX.setTargetAtTime(x, t, 0.03);
      panner.positionY.setTargetAtTime(y, t, 0.03);
      panner.positionZ.setTargetAtTime(z, t, 0.03);
    } else (panner as PannerNode & { setPosition(x: number, y: number, z: number): void }).setPosition(x, y, z);
  }

  // -------------------------------------------------------------------------
  // Radio squelch edges
  // -------------------------------------------------------------------------
  private radioEdges() {
    const snap = this.snapshot!, local = this.localPlayer();
    if (!local || !snap.voice) return;
    const now = this.serverNow();
    const self = snap.voice.radio.find(r => r.id === local.id);
    const selfTx = !!self?.transmitting;
    if (selfTx !== this.selfWasTransmitting) { this.selfWasTransmitting = selfTx; if (!selfTx && this.radioHeld) this.radioFlat = true; this.playSquelch(selfTx, undefined, 0.24); }
    for (const peer of this.peers.values()) {
      const tx = snap.voice.radio.find(r => r.id === peer.id);
      const on = !!tx?.transmitting;
      if (on === peer.wasTransmitting) continue;
      peer.wasTransmitting = on;
      const speaker = snap.players.find(p => p.id === peer.id);
      if (!speaker || !tx) continue;
      const rec = radioReception(local, { ...speaker, jammed: tx.jammed }, snap.blackouts, now);
      if (rec.mode === 'radio' || (rec.mode === 'static' && voiceClass(local) === 'human')) this.playSquelch(on, undefined, 0.22);
      else if (rec.mode === 'overheard' || rec.mode === 'static') this.playSquelch(on, speaker.position, Math.max(0.05, rec.gain * 0.5));
    }
  }

  private playSquelch(open: boolean, at: Vec3 | undefined, level: number) {
    const g = this.graph;
    if (!g || g.ctx.state !== 'running') return;
    const ctx = g.ctx, t = ctx.currentTime;
    const burst = ctx.createBufferSource(); burst.buffer = g.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = open ? 2200 : 1600; bp.Q.value = 1.2;
    const env = ctx.createGain(); env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, t + (open ? 0.07 : 0.14));
    const tone = ctx.createOscillator(); tone.type = 'square'; tone.frequency.value = open ? 1400 : 900;
    const toneGain = ctx.createGain(); toneGain.gain.setValueAtTime(level * 0.25, t); toneGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    let out: AudioNode = g.bus;
    const extra: AudioNode[] = [];
    if (at && this.pose) {
      const muffle = ctx.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 1500;
      const panner = ctx.createPanner(); panner.panningModel = 'HRTF'; panner.rolloffFactor = 0;
      const dx = at.x - this.pose.position.x, dz = at.z - this.pose.position.z;
      const c = Math.cos(this.pose.yaw), s = Math.sin(this.pose.yaw);
      this.setPannerPosition(panner, dx * c - dz * s, 0, dx * s + dz * c);
      muffle.connect(panner).connect(g.bus);
      out = muffle; extra.push(muffle, panner);
    }
    burst.connect(bp).connect(env).connect(out);
    tone.connect(toneGain).connect(out);
    burst.start(t, Math.random()); burst.stop(t + 0.2);
    tone.start(t); tone.stop(t + 0.05);
    burst.onended = () => { for (const n of [bp, env, tone, toneGain, ...extra]) try { n.disconnect(); } catch { /* ignore */ } };
  }

  // -------------------------------------------------------------------------
  // Mimic capture & playback
  // -------------------------------------------------------------------------
  private loadWorklet(ctx: AudioContext): Promise<boolean> {
    if (!this.workletReady) {
      if (!ctx.audioWorklet || typeof Blob === 'undefined' || typeof URL === 'undefined') this.workletReady = Promise.resolve(false);
      else {
        const url = URL.createObjectURL(new Blob([captureWorkletSource()], { type: 'application/javascript' }));
        this.workletReady = ctx.audioWorklet.addModule(url).then(() => true, (err) => { console.warn('[voice] worklet', err); return false; })
          .finally(() => URL.revokeObjectURL(url));
      }
    }
    return this.workletReady;
  }

  private setCaptureEnabled(peer: Peer, enabled: boolean) {
    if (!enabled) {
      if (peer.capture?.enabled) {
        peer.capture.enabled = false;
        peer.capture.port?.postMessage({ enabled: false });
        peer.capture.fallback?.reset();
      }
      return;
    }
    if (!peer.graph || !this.graph) return;
    if (peer.capture) {
      if (!peer.capture.enabled) { peer.capture.enabled = true; peer.capture.port?.postMessage({ enabled: true }); }
      return;
    }
    const ctx = this.graph.ctx;
    const graph = peer.graph;
    const capacity = Math.round(ctx.sampleRate * MIMIC_CLIP_MS / 1000);
    const sink = ctx.createGain(); sink.gain.value = 0; sink.connect(ctx.destination);
    // Placeholder so we do not double-create while the worklet module loads.
    peer.capture = { node: sink, enabled: true, sink };
    void this.loadWorklet(ctx).then((ok) => {
      if (!peer.capture || peer.capture.node !== sink || peer.graph !== graph || peer.closed) return;
      const wasEnabled = peer.capture.enabled;
      if (ok) {
        const node = new AudioWorkletNode(ctx, CAPTURE_PROCESSOR_NAME, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { capacity, opts: CAPTURE_OPTS } });
        node.port.onmessage = (e: MessageEvent) => { if (e.data instanceof Float32Array) this.onClip(peer.id, e.data, ctx.sampleRate); };
        node.port.postMessage({ enabled: wasEnabled });
        graph.source.connect(node); node.connect(sink);
        peer.capture = { node, port: node.port, enabled: wasEnabled, sink };
      } else {
        const fallback = new VoiceRingCapture(capacity, ctx.sampleRate, CAPTURE_OPTS);
        const node = ctx.createScriptProcessor(4096, 1, 1);
        const cap: PeerCapture = { node, fallback, enabled: wasEnabled, sink };
        node.onaudioprocess = (e) => {
          if (!cap.enabled) return;
          const clip = fallback.push(e.inputBuffer.getChannelData(0));
          if (clip) this.onClip(peer.id, clip, ctx.sampleRate);
        };
        graph.source.connect(node); node.connect(sink);
        peer.capture = cap;
      }
    });
  }

  private destroyCapture(peer: Peer) {
    const c = peer.capture;
    if (!c) return;
    try { peer.graph?.source.disconnect(c.node); } catch { /* ignore */ }
    try { c.node.disconnect(); c.sink.disconnect(); } catch { /* ignore */ }
    if (c.port) { c.port.onmessage = null; c.port.postMessage({ enabled: false, reset: true }); c.port.close(); }
    if (c.node instanceof ScriptProcessorNode) c.node.onaudioprocess = null;
    c.fallback?.reset();
    peer.capture = undefined;
  }

  private onClip(sourceId: string, samples: Float32Array, sampleRate: number) {
    const snap = this.snapshot, local = this.localPlayer();
    const source = snap?.players.find(p => p.id === sourceId);
    if (!snap || !local || !source) return;
    const consent = snap.voice?.roster.find(r => r.id === sourceId)?.consent === true;
    // Re-check every rule at storage time: a clip finished after consent was revoked is discarded.
    if (!mayCaptureVoice({ localClass: voiceClass(local), phase: snap.phase, mimicEnabled: !!snap.voice?.mimicEnabled, sourceClass: voiceClass(source), consent, distance: horizontalDistance(local.position, source.position) })) return;
    const fresh = !this.store.list().some(v => v.sourceId === sourceId), name = source.name ?? 'Unknown';
    this.store.put(sourceId, name, samples, sampleRate, this.serverNow());
    if (fresh) this.tell({ kind: 'stolen', sourceId, name });
  }

  private playMimic(msg: Extract<ServerVoiceMessage, { type: 'voice-mimic-start' }>) {
    this.mimicPending = undefined;
    const clip = this.store.get(msg.slot);
    this.store.setReadyAt(msg.sourceId, msg.cooldownUntil);
    const g = this.graph;
    if (!clip || clip.sourceId !== msg.sourceId || !g) return;
    this.stopMimic(true);
    const ctx = g.ctx;
    const buffer = ctx.createBuffer(1, clip.samples.length, clip.sampleRate);
    buffer.copyToChannel(new Float32Array(clip.samples), 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 0.985; // subtle pitch sag: part of the tape tell
    src.connect(g.mimicIn);
    const seconds = Math.max(0.05, (msg.until - msg.startedAt) / 1000);
    src.start(ctx.currentTime, 0, seconds);
    src.onended = () => { if (this.mimicSource === src) { this.mimicSource = undefined; this.mimicPlayingUntil = 0; this.lastMixAt = 0; this.endPlaying(false); } try { src.disconnect(); } catch { /* ignore */ } };
    this.mimicSource = src;
    this.mimicPlayingUntil = msg.until;
    this.mimicOnlyFor = msg.onlyFor;
    this.playing = { sourceId: msg.sourceId, name: clip.name, startedAt: msg.startedAt, until: msg.until, onlyFor: msg.onlyFor, samples: buffer.getChannelData(0), rate: clip.sampleRate };
    this.tell({ kind: 'start', sourceId: msg.sourceId, name: clip.name, onlyFor: msg.onlyFor });
    this.lastMixAt = 0;
    this.recomputeMixes();
  }

  private stopMimic(cut: boolean) {
    if (!this.mimicSource) return;
    const src = this.mimicSource;
    this.mimicSource = undefined;
    this.mimicPlayingUntil = 0;
    try { src.stop(); src.disconnect(); } catch { /* ignore */ }
    this.endPlaying(cut);
  }

  private endPlaying(cut: boolean) {
    const p = this.playing;
    this.playing = undefined;
    if (p) this.tell({ kind: 'end', sourceId: p.sourceId, name: p.name, onlyFor: p.onlyFor, cut });
  }
}

export type { VoiceClass };
