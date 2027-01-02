// Round-end REVEAL REEL: full-screen overlay with a top-down replay of the round. The Unseen's
// trail is shown for the first time; near-misses are the star (autoplay pauses and zooms on them).
import type { RoundReel, ReelMoment } from '../../shared/wave3';
import { getMap } from '../../shared/maps/registry';
import { escapeHtml } from '../ui/markup';
import { activeMoment, defaultSpeed, ENTITY_COLOUR, fitView, focusView, formatReelTime, lerpView, mapExtent, momentLine, nextNearMiss, prepareTracks, REEL_SPEEDS, reelHeadline, sampleAt, trailBetween, type PreparedTrack, type ReelSpeed, type View, worldToCanvas } from './reelMath';

export interface ReelOptions {
  /** "Back to lobby" (button or Esc). The overlay is already removed when this runs. */
  onClose?: () => void;
  /** Highlights the local player's dot. */
  localId?: string;
  /** Room mode, for the headline ("THE SOLDIERS WIN" in Purge). */
  mode?: string;
  /** The most frightened human, named under the headline. */
  rattled?: { name: string; peak: number };
  /** Start playing immediately (default true). */
  autoplay?: boolean;
  /** Defaults to the prefers-reduced-motion media query. Disables zoom animation. */
  reducedMotion?: boolean;
}

export interface ReelHandle {
  readonly element: HTMLElement;
  /** Removes the overlay without calling onClose. */
  destroy(): void;
}

const HOLD_MS = 2600;
const ZOOM = 2.6;
const HUMAN_TRAIL_SEC = 20;
const ENTITY_HOT_TRAIL_SEC = 15;

const MOMENT_TONE: Record<ReelMoment['kind'], string> = {
  nearMiss: 'near', down: 'bad', kill: 'bad', feed: 'bad', pounce: 'bad', snuff: 'bad', mimic: 'bad',
  slam: 'good', ward: 'good', bind: 'good', photo: 'good',
};

function hexToRgb(hex: number): [number, number, number] { return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]; }

/**
 * Shows the reel over `container` (usually document.body). Replaces any reel already shown there.
 * Keyboard: Space play/pause, ←/→ scrub 5 s (Shift 15 s), Home/End, Esc back to lobby.
 */
export function showReel(container: HTMLElement, reel: RoundReel, opts: ReelOptions = {}): ReelHandle {
  container.querySelectorAll(':scope > .reel-overlay').forEach((el) => (el as HTMLElement & { __reel?: ReelHandle }).__reel?.destroy());
  const reduced = opts.reducedMotion ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const map = getMap(reel.mapId);
  const extent = mapExtent(map);
  const duration = Math.max(1, reel.durationSec || 1);
  const tracks = prepareTracks(reel.tracks ?? []);
  const moments = [...(reel.moments ?? [])].filter((m) => Number.isFinite(m.t)).sort((a, b) => a.t - b.t);
  const winnerClass = reel.winner === 'humans' ? 'result-human' : reel.winner === 'entity' ? 'result-entity' : 'result-neutral';
  const entityTrack = tracks.find((t) => t.role === 'entity');

  const overlay = document.createElement('div') as HTMLDivElement & { __reel?: ReelHandle };
  overlay.className = 'reel-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'reelHeadline');
  overlay.innerHTML = `<div class="reel-panel">
<header class="reel-head"><div class="reel-head-text"><div class="brand">The reveal · where the Unseen really was</div><h2 id="reelHeadline" class="reel-headline ${winnerClass}">${escapeHtml(reelHeadline(reel.winner, opts.mode))}</h2><p class="reel-sub">${escapeHtml(map.name)} · ${formatReelTime(duration)} round${moments.length ? ` · ${moments.length} highlight${moments.length === 1 ? '' : 's'}` : ''}${opts.rattled ? ` · Most rattled: ${escapeHtml(opts.rattled.name)} (${Math.round(opts.rattled.peak * 100)}% fear)` : ''}</p></div><button type="button" class="primary reel-close">Back to lobby</button></header>
<div class="reel-body">
<div class="reel-stage"><canvas class="reel-canvas" role="img" aria-label="Top-down replay of the round on ${escapeHtml(map.name)}"></canvas><div class="reel-caption hidden" aria-live="polite"></div><ul class="reel-legend" aria-label="Players">${tracks.map((t) => `<li class="${t.role === 'entity' ? 'is-entity' : ''}${t.id === opts.localId ? ' is-you' : ''}"><span class="reel-swatch" style="background:${t.colour}"></span>${escapeHtml(t.name)}${t.role === 'entity' ? ' · the Unseen' : ''}${t.id === opts.localId ? ' (you)' : ''}</li>`).join('')}</ul></div>
<aside class="reel-side" aria-labelledby="reelMomentsHeading"><div class="section-title" id="reelMomentsHeading">Highlights</div>${moments.length ? `<ol class="reel-moments">${moments.map((m, i) => `<li><button type="button" class="reel-moment tone-${MOMENT_TONE[m.kind] ?? 'neutral'}" data-moment="${i}"><span class="reel-moment-time">${formatReelTime(m.t)}</span><span class="reel-moment-text">${escapeHtml(m.text)}</span></button></li>`).join('')}</ol>` : '<p class="muted small">A quiet round. Nobody came close.</p>'}</aside>
</div>
<div class="reel-controls">
<button type="button" class="reel-play" aria-label="Play"><span class="reel-play-glyph" aria-hidden="true"></span><span class="reel-play-text">Play</span></button>
<span class="reel-time" aria-hidden="true">0:00 / ${formatReelTime(duration)}</span>
<div class="reel-timeline"><input type="range" class="reel-scrub" min="0" max="${duration}" step="0.1" value="0" aria-label="Replay time" aria-valuetext="0:00"><div class="reel-markers" aria-hidden="true">${moments.map((m, i) => `<span class="reel-marker tone-${MOMENT_TONE[m.kind] ?? 'neutral'}" data-moment="${i}" style="left:${((m.t / duration) * 100).toFixed(2)}%" title="${escapeHtml(momentLine(m))}"></span>`).join('')}</div></div>
<div class="reel-speeds" role="group" aria-label="Playback speed">${REEL_SPEEDS.map((s) => `<button type="button" class="reel-speed" data-speed="${s}" aria-pressed="false">${s}x</button>`).join('')}</div>
</div>
<p class="reel-keys"><kbd>Space</kbd> play / pause · <kbd>←</kbd><kbd>→</kbd> scrub · <kbd>Esc</kbd> back to lobby</p>
</div>`;
  container.append(overlay);

  const canvas = overlay.querySelector<HTMLCanvasElement>('.reel-canvas')!;
  const stage = overlay.querySelector<HTMLElement>('.reel-stage')!;
  const caption = overlay.querySelector<HTMLElement>('.reel-caption')!;
  const playBtn = overlay.querySelector<HTMLButtonElement>('.reel-play')!;
  const playText = overlay.querySelector<HTMLElement>('.reel-play-text')!;
  const scrub = overlay.querySelector<HTMLInputElement>('.reel-scrub')!;
  const timeEl = overlay.querySelector<HTMLElement>('.reel-time')!;
  const closeBtn = overlay.querySelector<HTMLButtonElement>('.reel-close')!;
  const momentButtons = [...overlay.querySelectorAll<HTMLButtonElement>('.reel-moment')];
  const markers = [...overlay.querySelectorAll<HTMLElement>('.reel-marker')];
  const ctx = canvas.getContext('2d');

  let t = 0;
  let playing = opts.autoplay !== false;
  let speed: ReelSpeed = defaultSpeed(duration);
  let hold: { moment: ReelMoment; until: number } | undefined;
  let zoomF = 0;
  let focus = { x: 0, z: 0 };
  const visited = new Set<ReelMoment>();
  let width = 0, height = 0, dpr = 1;
  let raf = 0;
  let last = performance.now();
  let destroyed = false;
  let lastActive = -2;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  function resize() {
    const r = stage.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    width = Math.max(1, Math.round(r.width));
    height = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    draw();
  }

  function syncControls() {
    playBtn.classList.toggle('is-playing', playing);
    playBtn.setAttribute('aria-label', playing ? 'Pause' : t >= duration ? 'Replay' : 'Play');
    playText.textContent = playing ? 'Pause' : t >= duration ? 'Replay' : 'Play';
    overlay.querySelectorAll<HTMLButtonElement>('.reel-speed').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === speed)));
  }

  function setTime(next: number, fromUser = false) {
    t = Math.max(0, Math.min(duration, next));
    if (fromUser) {
      hold = undefined;
      visited.clear();
      for (const m of moments) if (m.kind === 'nearMiss' && m.t < t - 0.05) visited.add(m);
    }
    draw();
  }

  function togglePlay() {
    if (!playing && t >= duration) setTime(0, true);
    playing = !playing;
    if (!playing) hold = undefined;
    syncControls();
  }

  function view(): View {
    const base = fitView(extent, width, height, Math.min(18, width * 0.04));
    if (zoomF <= 0.001) return base;
    const k = zoomF * zoomF * (3 - 2 * zoomF);
    return lerpView(base, focusView(base, width, height, focus, ZOOM), k);
  }

  function drawMap(c: CanvasRenderingContext2D, v: View) {
    if (!map.floors.length) {
      const p = worldToCanvas(v, extent.minX, extent.minZ);
      c.fillStyle = '#121a1a';
      c.fillRect(p.x, p.y, (extent.maxX - extent.minX) * v.scale, (extent.maxZ - extent.minZ) * v.scale);
    }
    for (const f of map.floors) {
      const [r, g, b] = hexToRgb(f.color);
      c.fillStyle = `rgb(${Math.round(r * 0.22 + 10)},${Math.round(g * 0.22 + 12)},${Math.round(b * 0.22 + 13)})`;
      const p = worldToCanvas(v, f.x - f.width / 2, f.z - f.depth / 2);
      c.fillRect(p.x, p.y, f.width * v.scale, f.depth * v.scale);
    }
    c.fillStyle = '#2a3533';
    c.strokeStyle = '#4a5d5a';
    c.lineWidth = 1;
    for (const col of map.collisions) {
      const p = worldToCanvas(v, col.minX, col.minZ);
      const w = (col.maxX - col.minX) * v.scale, h = (col.maxZ - col.minZ) * v.scale;
      c.fillRect(p.x, p.y, w, h);
      if (w > 3 && h > 3) c.strokeRect(p.x + 0.5, p.y + 0.5, w - 1, h - 1);
    }
    c.fillStyle = 'rgba(233,181,92,.55)';
    for (const w of map.wards ?? []) {
      const p = worldToCanvas(v, w.position.x, w.position.z);
      c.save(); c.translate(p.x, p.y); c.rotate(Math.PI / 4); c.fillRect(-3, -3, 6, 6); c.restore();
    }
  }

  function strokePath(c: CanvasRenderingContext2D, v: View, pts: Array<{ x: number; z: number }>, colour: string, widthPx: number, alpha: number) {
    if (pts.length < 2) return;
    c.save();
    c.globalAlpha = alpha;
    c.strokeStyle = colour;
    c.lineWidth = widthPx;
    c.lineJoin = c.lineCap = 'round';
    c.beginPath();
    pts.forEach((pt, i) => { const p = worldToCanvas(v, pt.x, pt.z); if (i) c.lineTo(p.x, p.y); else c.moveTo(p.x, p.y); });
    c.stroke();
    c.restore();
  }

  function drawCross(c: CanvasRenderingContext2D, x: number, y: number, size: number, colour: string) {
    c.save();
    c.strokeStyle = '#000'; c.lineWidth = 4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(x - size, y - size); c.lineTo(x + size, y + size); c.moveTo(x + size, y - size); c.lineTo(x - size, y + size); c.stroke();
    c.strokeStyle = colour; c.lineWidth = 2;
    c.beginPath(); c.moveTo(x - size, y - size); c.lineTo(x + size, y + size); c.moveTo(x + size, y - size); c.lineTo(x - size, y + size); c.stroke();
    c.restore();
  }

  function label(c: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string) {
    c.save();
    c.font = '600 11px "Segoe UI",system-ui,sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'bottom';
    c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.85)';
    c.strokeText(text, x, y);
    c.fillStyle = colour;
    c.fillText(text, x, y);
    c.restore();
  }

  function drawTrack(c: CanvasRenderingContext2D, v: View, tr: PreparedTrack) {
    const entity = tr.role === 'entity';
    if (entity) {
      const all = trailBetween(tr.samples, 0, t);
      strokePath(c, v, all, tr.colour, 2, 0.3);
      strokePath(c, v, trailBetween(tr.samples, t - ENTITY_HOT_TRAIL_SEC, t), tr.colour, 3, 0.9);
      c.save(); c.strokeStyle = tr.colour; c.globalAlpha = 0.55; c.lineWidth = 1.2;
      for (const s of all) if (s.clinging) { const p = worldToCanvas(v, s.x, s.z); c.beginPath(); c.arc(p.x, p.y, 3.2, 0, Math.PI * 2); c.stroke(); }
      c.restore();
    } else {
      strokePath(c, v, trailBetween(tr.samples, t - HUMAN_TRAIL_SEC, t), tr.colour, 2, 0.4);
    }
    for (const d of tr.deaths) if (d.t <= t) { const p = worldToCanvas(v, d.x, d.z); drawCross(c, p.x, p.y, 5, tr.colour); }
  }

  function drawDot(c: CanvasRenderingContext2D, v: View, tr: PreparedTrack) {
    const s = sampleAt(tr.samples, t);
    if (!s) return;
    const p = worldToCanvas(v, s.x, s.z);
    const entity = tr.role === 'entity';
    c.save();
    if (s.lantern && s.alive) {
      const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, 16);
      g.addColorStop(0, 'rgba(255,200,110,.55)'); g.addColorStop(1, 'rgba(255,200,110,0)');
      c.fillStyle = g; c.beginPath(); c.arc(p.x, p.y, 16, 0, Math.PI * 2); c.fill();
    }
    if (entity) { c.shadowColor = ENTITY_COLOUR; c.shadowBlur = 12; }
    c.globalAlpha = s.alive ? 1 : 0.45;
    c.fillStyle = tr.colour;
    c.beginPath(); c.arc(p.x, p.y, entity ? 6 : 5, 0, Math.PI * 2); c.fill();
    c.shadowBlur = 0;
    c.lineWidth = 1.5; c.strokeStyle = '#05070a'; c.stroke();
    if (entity && s.clinging) { c.setLineDash([3, 3]); c.strokeStyle = tr.colour; c.lineWidth = 2; c.beginPath(); c.arc(p.x, p.y, 11, 0, Math.PI * 2); c.stroke(); c.setLineDash([]); }
    if (tr.id === opts.localId) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); c.arc(p.x, p.y, entity ? 9 : 8, 0, Math.PI * 2); c.stroke(); }
    c.restore();
    label(c, entity ? `${tr.name} · Unseen` : tr.name, p.x, p.y - 9, entity ? '#ffb1bc' : tr.colour);
  }

  function drawMoments(c: CanvasRenderingContext2D, v: View) {
    const window = Math.max(3, speed * 0.6);
    for (const m of moments) {
      const age = t - m.t;
      if (age < 0 || age > window) continue;
      const p = worldToCanvas(v, m.position.x, m.position.z);
      const k = 1 - age / window;
      c.save();
      c.globalAlpha = 0.25 + 0.6 * k;
      c.strokeStyle = m.kind === 'nearMiss' ? '#ffd27d' : MOMENT_TONE[m.kind] === 'good' ? '#8fe0b0' : '#ff8a9c';
      c.lineWidth = 2;
      c.beginPath(); c.arc(p.x, p.y, 10 + (reduced ? 6 : 14 * (1 - k)), 0, Math.PI * 2); c.stroke();
      c.restore();
    }
    // During a near-miss hold, tie the Unseen to the human it slipped past.
    if (hold && entityTrack) {
      const e = sampleAt(entityTrack.samples, t);
      const human = tracks.find((tr) => tr.id === hold!.moment.playerId) ?? nearestHuman(e);
      const h = human ? sampleAt(human.samples, t) : undefined;
      if (e && h) {
        const a = worldToCanvas(v, e.x, e.z), b = worldToCanvas(v, h.x, h.z);
        c.save(); c.setLineDash([4, 4]); c.strokeStyle = '#ffd27d'; c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); c.restore();
        label(c, `${Math.hypot(e.x - h.x, e.z - h.z).toFixed(1)} m`, (a.x + b.x) / 2, (a.y + b.y) / 2 - 4, '#ffd27d');
      }
    }
  }

  function nearestHuman(e: { x: number; z: number } | undefined): PreparedTrack | undefined {
    if (!e) return undefined;
    let best: PreparedTrack | undefined, bd = Infinity;
    for (const tr of tracks) {
      if (tr.role !== 'human') continue;
      const s = sampleAt(tr.samples, t);
      if (!s) continue;
      const d = Math.hypot(s.x - e.x, s.z - e.z);
      if (d < bd) { bd = d; best = tr; }
    }
    return best;
  }

  function draw() {
    if (!ctx || destroyed) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#06080a';
    ctx.fillRect(0, 0, width, height);
    const v = view();
    drawMap(ctx, v);
    for (const tr of tracks) if (tr.role !== 'entity') drawTrack(ctx, v, tr);
    if (entityTrack) drawTrack(ctx, v, entityTrack);
    drawMoments(ctx, v);
    for (const tr of tracks) if (tr.role !== 'entity') drawDot(ctx, v, tr);
    if (entityTrack) drawDot(ctx, v, entityTrack);

    const value = t.toFixed(1);
    if (scrub.value !== value && document.activeElement !== scrub) scrub.value = value;
    else if (document.activeElement === scrub && Math.abs(Number(scrub.value) - t) > 0.05) scrub.value = value;
    scrub.setAttribute('aria-valuetext', formatReelTime(t));
    scrub.style.setProperty('--p', `${((t / duration) * 100).toFixed(2)}%`);
    const timeText = `${formatReelTime(t)} / ${formatReelTime(duration)}`;
    if (timeEl.textContent !== timeText) timeEl.textContent = timeText;

    const active = hold?.moment ?? activeMoment(moments, t, Math.max(2.5, speed * 0.6));
    const idx = active ? moments.indexOf(active) : -1;
    if (idx !== lastActive) {
      lastActive = idx;
      caption.textContent = active ? momentLine(active) : '';
      caption.classList.toggle('hidden', !active);
      caption.classList.toggle('near', active?.kind === 'nearMiss');
      momentButtons.forEach((b, i) => { if (i === idx) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
      markers.forEach((mk, i) => mk.classList.toggle('active', i === idx));
      if (idx >= 0) momentButtons[idx]?.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    }
  }

  function frame(now: number) {
    if (destroyed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (playing) {
      if (hold) {
        if (now >= hold.until) hold = undefined;
      } else {
        const next = t + dt * speed;
        const nm = nextNearMiss(moments, t, next);
        if (nm && !visited.has(nm)) {
          visited.add(nm);
          t = nm.t;
          focus = { x: nm.position.x, z: nm.position.z };
          hold = { moment: nm, until: now + HOLD_MS };
        } else {
          t = Math.min(duration, next);
          if (t >= duration) { playing = false; syncControls(); }
        }
      }
    }
    const target = hold && !reduced ? 1 : 0;
    zoomF = reduced ? 0 : zoomF + (target - zoomF) * Math.min(1, dt * 5);
    draw();
  }

  function onKey(e: KeyboardEvent) {
    if (destroyed) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); if (!e.repeat) togglePlay(); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const step = (e.shiftKey ? 15 : 5) * (e.key === 'ArrowLeft' ? -1 : 1);
      setTime(t + step, true);
      return;
    }
    if (e.key === 'Home') { e.preventDefault(); setTime(0, true); return; }
    if (e.key === 'End') { e.preventDefault(); setTime(duration, true); return; }
    if (e.key === 'Tab') {
      const focusables = [...overlay.querySelectorAll<HTMLElement>('button, input')].filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0], lastEl = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
      else if (!overlay.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }
  }
  // Space on a focused button would also click it on keyup; the key is ours while the reel is open.
  function onKeyUp(e: KeyboardEvent) { if (e.code === 'Space' || e.key === ' ') e.preventDefault(); }

  playBtn.addEventListener('click', togglePlay);
  closeBtn.addEventListener('click', close);
  scrub.addEventListener('input', () => setTime(Number(scrub.value), true));
  overlay.querySelectorAll<HTMLButtonElement>('.reel-speed').forEach((b) => b.addEventListener('click', () => { speed = Number(b.dataset.speed) as ReelSpeed; syncControls(); }));
  const jump = (i: number) => {
    const m = moments[i];
    if (!m) return;
    setTime(Math.max(0, m.t - (m.kind === 'nearMiss' ? 1.5 * Math.min(speed, 4) : 0.5)), true);
    if (!playing) { focus = { x: m.position.x, z: m.position.z }; draw(); }
  };
  momentButtons.forEach((b) => b.addEventListener('click', () => { jump(Number(b.dataset.moment)); if (!playing) togglePlay(); }));
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : undefined;
  ro?.observe(stage);
  window.addEventListener('resize', resize);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelAnimationFrame(raf);
    ro?.disconnect();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('resize', resize);
    overlay.remove();
    if (previousFocus?.isConnected) previousFocus.focus();
  }
  function close() {
    if (destroyed) return;
    destroy();
    opts.onClose?.();
  }

  const handle: ReelHandle = { element: overlay, destroy };
  overlay.__reel = handle;
  syncControls();
  resize();
  playBtn.focus();
  raf = requestAnimationFrame((now) => { last = now; frame(now); });
  return handle;
}
