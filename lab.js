// Echo Lab — drives the WebAssembly EchoCore (same C++ as the iPhone app).
import { roomMap } from './room-map.js?v=2cfb912';
import EchoModule from './echo.js?v=2cfb912';
import { Nav, WorldMap, Guide, VirtualRoom, drawRadar } from './radar.js?v=2cfb912';

const $ = (id) => document.getElementById(id);
const STATES = ['off', 'listening…', 'hold still', 'no breathing rhythm found', 'steady machine-like motion', 'living thing likely'];
const QUALITY = ['calibrating', 'good', 'weak echo', 'clipping'];
const F = { quality: 0, valid: 1, range: 2, strength: 3, state: 4, conf: 5, aliveRange: 6, bpm: 7, cv: 8, rms: 9,
            conc: 10, held: 11, small: 12, still: 13, frames: 14, offset: 15, direct: 16, rpb: 17, bins: 18, snr: 19,
            hr: 20, hrSnr: 21, hrLike: 22, hrStable: 23, fr: 24, trueHr: 25 };
const NF = 26;
const C = { accent: '#5ad8ff', alive: '#4ee38a', heart: '#ff7a8a', warn: '#ffb547', dim: '#8b97a6', line: '#1f2731', bg: '#0b0f14' };

let M; let inPtr, outPtr, magPtr, chirpPtr, wavePtr, peakPtr;
const sim = { started: false, running: false, motion: [], lastT: 0, raf: 0, bufPtr: 0 };

// ---------- units ----------
let imperial = true;   // feet & inches by default
try { imperial = localStorage.getItem('echoUnits') !== 'metric'; } catch {}
function dist(m) {
  if (!imperial) return m < 1 ? `${Math.round(m * 100)} cm` : `${m.toFixed(2)} m`;
  const inches = m * 39.3701;
  if (inches < 12) return `${inches.toFixed(inches < 10 ? 1 : 0)} in`;
  let ft = Math.floor(inches / 12), inch = Math.round(inches - ft * 12);
  if (inch === 12) { ft += 1; inch = 0; }
  return inch ? `${ft} ft ${inch} in` : `${ft} ft`;
}
const small = (mm) => imperial ? `${(mm / 25.4).toFixed(3)} in` : `${mm.toFixed(2)} mm`;
function gridSteps() { return imperial ? [1, 2, 3, 4, 5, 6, 7, 8, 9].map((f) => ({ m: f * 0.3048, label: `${f} ft` }))
                                       : [0.5, 1, 1.5, 2, 2.5, 3].map((m) => ({ m, label: `${m} m` })); }
function setUnits(imp) {
  imperial = imp;
  try { localStorage.setItem('echoUnits', imp ? 'imperial' : 'metric'); } catch {}
  $('uMetric').setAttribute('aria-pressed', !imp); $('uImperial').setAttribute('aria-pressed', imp);
  for (const id of Object.keys(sliders)) $(id).dispatchEvent(new Event('input'));
}

// ---------- engine helpers ----------
// band: 'ultra' 18–22 kHz (default) · 'narrow' 18–20.5 kHz · 'audible' 6–10 kHz (browsers that filter ultrasound)
function create(sr, band = 'ultra', level = 0.25) {
  if (band === true) band = 'narrow'; else if (band === false) band = 'ultra';
  sim.started = false;
  const [f0, f1] = band === 'audible' ? [6000, 10000] : band === 'narrow' ? [18000, 20500] : [18000, 22000];
  M._echo_create(sr, f0, f1, level);
  views.sim.reset(); views.live.reset();
}
function process(arr) { M.HEAPF32.set(arr, inPtr >> 2); M._echo_process(inPtr, arr.length); }
function snapshot() { M._echo_get(outPtr); return Array.from(M.HEAPF64.subarray(outPtr >> 3, (outPtr >> 3) + NF)); }
function mags() { const n = M._echo_mags(magPtr, 256); return M.HEAPF32.slice(magPtr >> 2, (magPtr >> 2) + n); }
function peaks() { const n = M._echo_peaks(peakPtr, 4); const a = M.HEAPF64.subarray(peakPtr >> 3, (peakPtr >> 3) + 2 * n); const out = []; for (let i = 0; i < n; i++) out.push([a[2 * i], a[2 * i + 1]]); return out; }
function wave(which) { const n = M._echo_wave(which, wavePtr, 2048); return M.HEAPF32.slice(wavePtr >> 2, (wavePtr >> 2) + n); }
function chirp() { const n = M._echo_chirp_length(); M._echo_chirp(chirpPtr); return M.HEAPF32.slice(chirpPtr >> 2, (chirpPtr >> 2) + n); }

// ---------- calm DOM updates (no rebuilding, no flashing) ----------
function setText(id, text) { const el = $(id); if (el && el.textContent !== text) el.textContent = text; }
function setClass(id, cls) { const el = $(id); if (el && el.className !== cls) el.className = cls; }
const reducedMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- drawing ----------
// Logical (CSS) height is read ONCE from the HTML attribute and pinned in CSS. Setting c.height for
// sharp Retina drawing rewrites that attribute, so re-reading it every frame made canvases grow
// exponentially on phones (and every resize clears the canvas = blinking).
export function canvasSize(c) {
  if (!c.dataset.h) { c.dataset.h = c.getAttribute('height'); c.style.height = c.dataset.h + 'px'; }
  return [c.clientWidth, +c.dataset.h];
}
function fitCanvas(c) {
  const r = window.devicePixelRatio || 1, [w, h] = canvasSize(c);
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); return [g, w, h];
}

function drawProfile(c, m, rpb, nearest, aliveAt) {
  const [g, w, h] = fitCanvas(c);
  g.clearRect(0, 0, w, h);
  const maxR = 3.0, maxBin = Math.min(m.length - 1, Math.round(maxR / rpb));
  let peak = 1e-12; for (let b = 6; b <= maxBin; b++) peak = Math.max(peak, m[b]);
  g.font = '11px sans-serif';
  for (const s of gridSteps()) { if (s.m > maxR) break; const x = s.m / maxR * w; g.strokeStyle = C.line; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillStyle = C.dim; g.fillText(s.label, x + 3, h - 5); }
  g.fillStyle = 'rgba(255,107,107,.10)'; g.fillRect(0, 0, 0.25 / maxR * w, h);
  const yOf = (b) => h - 14 - (h - 24) * Math.min(1, Math.sqrt(m[b] / peak));
  const grad = g.createLinearGradient(0, 0, 0, h); grad.addColorStop(0, 'rgba(90,216,255,.35)'); grad.addColorStop(1, 'rgba(90,216,255,0)');
  g.beginPath(); g.moveTo(0, h);
  for (let b = 0; b <= maxBin; b++) g.lineTo(b * rpb / maxR * w, yOf(b));
  g.lineTo(maxBin * rpb / maxR * w, h); g.closePath(); g.fillStyle = grad; g.fill();
  g.strokeStyle = C.accent; g.lineWidth = 2; g.beginPath();
  for (let b = 0; b <= maxBin; b++) { const x = b * rpb / maxR * w, y = yOf(b); b ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.stroke();
  if (nearest > 0) { const x = nearest / maxR * w; g.fillStyle = C.warn; g.fillRect(x - 1.5, 0, 3, h); }
  if (aliveAt > 0) { const x = aliveAt / maxR * w; g.fillStyle = C.alive; g.beginPath(); g.arc(x, 14, 7, 0, 7); g.fill(); }
}

function trace(g, data, x0, y0, w, h, color, dashed) {
  let lo = Infinity, hi = -Infinity; for (const v of data) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const mid = (lo + hi) / 2, amp = Math.max(1e-12, (hi - lo) / 2);
  g.strokeStyle = color; g.lineWidth = dashed ? 1.2 : 2; g.setLineDash(dashed ? [4, 4] : []);
  g.beginPath();
  data.forEach((v, i) => { const x = x0 + i / (data.length - 1) * w, y = y0 + h / 2 - (v - mid) / amp * (h / 2) * 0.9; i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.stroke(); g.setLineDash([]);
  return amp;
}
function heartShape(g, x, y, s, color) {
  g.fillStyle = color; g.beginPath();
  g.moveTo(x, y + s * 0.9);
  g.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.7, y - s * 1.3, x, y - s * 0.45);
  g.bezierCurveTo(x + s * 0.7, y - s * 1.3, x + s * 1.6, y - s * 0.2, x, y + s * 0.9);
  g.fill();
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

class View {
  constructor(prefix) { this.p = prefix; this.fall = []; this.breath = null; this.heart = null;
    this.nav = new Nav(); this.map = new WorldMap(); this.guide = new Guide(); this.lastGuide = 0;
    this.guide.onSay = (t) => { const el = $(prefix + 'Said'); if (el) el.textContent = t; }; }
  reset() { this.fall = []; this.breath = null; this.heart = null; this.map.clear(); this.startT = 0; this.near = 0; }

  signalBanner(s, now) {
    const el = $('liveSignal'); if (!el) return;
    if (!this.startT) this.startT = now;
    let msg = '';
    if (s[F.quality] === 0 && now - this.startT > 4000) msg = 'No chirp heard yet. Turn the volume all the way up and make sure the bottom speaker and mic are uncovered.';
    else if (s[F.quality] !== 0 && s[F.direct] < 15) msg = `No usable sonar signal (strength ${s[F.direct].toFixed(0)}×). This browser is probably filtering the ultrasonic chirps. Turn on “Audible test band” above, or use the Echo app.`;
    else if (s[F.quality] === 3) msg = 'Too loud (clipping). Lower the chirp level in Details, or move the phone away from your body.';
    if (el.textContent !== msg) { el.textContent = msg; el.style.display = msg ? 'block' : 'none'; }
  }

  // Hold the last good distance briefly and smooth it, so one missed ping doesn't flash the display.
  heldNearest(s) {
    const now = performance.now();
    if (s[F.valid] && s[F.quality] === 1) {
      const r = s[F.range];
      this.near = (this.near && Math.abs(r - this.near) < 0.3) ? 0.7 * this.near + 0.3 * r : r;
      this.nearT = now;
    } else if (!this.nearT || now - this.nearT > 800) this.near = 0;
    return this.near || 0;
  }

  update(s, m, trueMotion) {
    const p = this.p, state = s[F.state], now = performance.now();
    // Signal check: without a clear direct speaker→mic chirp, any "echo" is noise — show nothing rather than guess.
    this.signalOk = s[F.quality] === 1 && s[F.direct] >= 15;
    if (p === 'live') this.signalBanner(s, now);
    if (!this.signalOk) { s = s.slice(); s[F.valid] = 0; if (state === 5 || state === 4) s[F.state] = 3; }
    const near = this.heldNearest(s);
    this.shown = near;
    if (!this.lastText || now - this.lastText > 250) {          // text at most 4×/s
      this.lastText = now;
      setText(p + 'Nearest', near ? dist(near) : (s[F.quality] === 1 ? 'nothing close' : '—'));
      let txt = STATES[state] || '—';
      if (state === 5) txt = (s[F.small] ? 'small animal / child likely' : 'person likely') + (s[F.held] ? ' (recent)' : '');
      setText(p + 'State', txt);
      setClass(p + 'State', 'state' + (state === 5 ? ' alive' : state === 4 ? ' machine' : ''));
      setText(p + 'Detail', state === 5 || state === 4 ? `${dist(s[F.aliveRange])} away · confidence ${(s[F.conf] * 100).toFixed(0)}%` : '\u00a0');
      setText(p + 'BreathV', state === 5 ? s[F.bpm].toFixed(0) : '—');
      const hrShown = state === 5 && s[F.hrLike];
      setText(p + 'HeartV', hrShown ? s[F.hr].toFixed(0) : '—');
      setText(p + 'HeartL', hrShown
        ? `heartbeat-like rhythm / min${p === 'sim' ? ` · true ${s[F.trueHr].toFixed(0)}` : ''} · research, not medical`
        : (state === 5 ? 'heartbeat: listening (needs stable readings)…' : 'heartbeat-like rhythm / min'));
      const stats = [
        ['signal', QUALITY[s[F.quality]]], ['frames', String(s[F.frames])], ['direct-path peak', s[F.direct].toFixed(0) + '×'],
        ['echo strength', s[F.valid] ? s[F.strength].toFixed(1) + ' dB' : '—'], ['breath variability', s[F.cv].toFixed(3)],
        ['rhythm concentration', s[F.conc].toFixed(2)], ['breathing motion', small(s[F.rms])],
        ['heartbeat score', s[F.hrSnr].toFixed(1) + (s[F.hrStable] ? ' · stable' : '')], ['phone still', s[F.still] ? 'yes' : 'no'],
      ];
      const box = $(p + 'Stats');
      if (box.childElementCount !== stats.length) {   // build once
        box.innerHTML = stats.map(([k]) => `<div class="stat"><b></b><span>${k}</span></div>`).join('');
      }
      stats.forEach(([, v], i) => { const b = box.children[i].firstChild; if (b.textContent !== v) b.textContent = v; });
    }

    if (state === 5 || state === 4) { this.breath = wave(0); this.heart = wave(1); }
    else if (state === 2 || state === 3) { this.breath = null; this.heart = null; }

    const rpb = s[F.rpb], maxBin = Math.min(m.length - 1, Math.round(3 / rpb));
    let peak = 1e-12; for (let b = 6; b <= maxBin; b++) peak = Math.max(peak, m[b]);
    const row = new Float32Array(maxBin + 1);
    for (let b = 0; b <= maxBin; b++) row[b] = Math.max(0, 1 + Math.log10(m[b] / peak + 1e-9) / 2.5);   // 50 dB range
    const addRow = !this.lastRow || now - this.lastRow > 66;
    if (addRow) { this.lastRow = now; this.fall.push(row); if (this.fall.length > 260) this.fall.shift(); }

    this.drawScope(s);
    if (!this.lastVit || now - this.lastVit > 250) { this.lastVit = now; this.drawVitals(s, trueMotion); }
    if (addRow) this.drawFall(s);
    drawProfile($(p + 'Profile'), m, rpb, this.shown, state === 5 ? s[F.aliveRange] : 0);
  }

  drawScope(s) {
    const state = s[F.state];
    if (this.signalOk) {   // pin this frame's echoes into the world around you
      for (const [r] of peaks()) {
        const isAlive = state === 5 && Math.abs(r - s[F.aliveRange]) < 0.2;
        this.map.add(this.nav, r, isAlive ? 'alive' : 'obj');
      }
      if (state === 5) this.map.add(this.nav, s[F.aliveRange], 'alive');
    }
    this.map.prune();
    drawRadar($(this.p + 'Scope'), { nav: this.nav, map: this.map, imperial, quality: this.signalOk ? 1 : 2,
      nearest: this.shown, alive: state === 5 ? { bpm: s[F.bpm] } : null, beat: state === 5 && s[F.hrLike] ? s[F.hr] : 0, calm: reducedMotion });
    const t = performance.now();
    if (t - this.lastGuide > 100) {
      this.lastGuide = t;
      this.guide.update({ nav: this.nav, map: this.map, nearest: this.shown, quality: s[F.quality],
        aliveState: this.signalOk ? state : 3, aliveRange: s[F.aliveRange], small: s[F.small], imperial });
    }
  }

  drawVitals(s, trueMotion) {
    const [g, w, h] = fitCanvas($(this.p + 'Vitals'));
    g.clearRect(0, 0, w, h);
    const half = h / 2, fr = s[F.fr] || 23.4;
    const lane = (y0, color, data, label, fmt, truth) => {
      g.fillStyle = C.bg; g.fillRect(0, y0, w, half - 6);
      g.fillStyle = C.dim; g.font = '11px sans-serif'; g.fillText(label, 8, y0 + 14);
      if (truth && truth.length > 2) trace(g, truth, 0, y0 + 18, w, half - 30, 'rgba(139,151,166,.6)', true);
      if (!data || data.length < 4) { g.fillStyle = C.dim; g.fillText('waiting for a breathing rhythm…', 8, y0 + half / 2 + 4); return; }
      const amp = trace(g, data, 0, y0 + 18, w, half - 30, color, false);
      g.fillStyle = color; g.textAlign = 'right'; g.fillText(`±${fmt(amp)}`, w - 8, y0 + 14); g.textAlign = 'start';
    };
    const truthWin = trueMotion ? trueMotion.slice(-Math.round(20 * fr)) : null;
    lane(0, C.alive, this.breath, `Breathing, recovered from echo phase${truthWin ? ' (grey = true motion)' : ''}`, (a) => small(a * 1000), truthWin);
    lane(half, C.heart, this.heart, 'Heartbeat "knock" band, 1.6–6 Hz (research)', (a) => imperial ? `${(a * 39370).toFixed(4)} in` : `${(a * 1e6).toFixed(0)} µm`, null);
    if (this.heart && s[F.hrLike]) {
      const n = this.heart.length, period = fr * 60 / s[F.hr];
      g.strokeStyle = 'rgba(255,122,138,.35)';
      for (let t = n - 1; t > 0; t -= period) { const x = t / (n - 1) * w; g.beginPath(); g.moveTo(x, half + 20); g.lineTo(x, h - 8); g.stroke(); }
    }
  }

  drawFall(s) {
    const c = $(this.p + 'Fall'), [g, w, h] = fitCanvas(c);
    const rows = this.fall; if (!rows.length) return;
    const r = window.devicePixelRatio || 1, W = c.width, H = c.height;
    if (!W || !H) return;   // hidden (folded details)
    const img = g.createImageData(W, H), n = rows[0].length, rpb = s[F.rpb], maxR = 3;
    const binOfX = new Int32Array(W);
    for (let x = 0; x < W; x++) binOfX[x] = Math.min(n - 1, Math.floor((x / W) * maxR / rpb));
    for (let y = 0; y < H; y++) {
      const row = rows[rows.length - 1 - Math.floor(y / H * 260)];
      if (!row) continue;
      for (let x = 0; x < W; x++) {
        const v = row[binOfX[x]] || 0, o = (y * W + x) * 4;
        img.data[o] = 11 + 80 * v * v * v; img.data[o + 1] = 15 + 200 * v * v; img.data[o + 2] = 20 + 235 * v; img.data[o + 3] = 255;
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(img, 0, 0); g.setTransform(r, 0, 0, r, 0, 0);
    g.fillStyle = C.dim; g.font = '11px sans-serif';
    for (const st of gridSteps()) { if (st.m > maxR) break; g.fillText(st.label, st.m / maxR * w + 3, 12); }
    g.textAlign = 'right'; g.fillText('now ↑', w - 6, 24); g.fillText('20 s ago ↓', w - 6, h - 6); g.textAlign = 'start';
  }
}
const views = { sim: new View('sim'), live: new View('live') };
// Room maps (floor-plan sketch + range ring), contributed in PR #3
const simMap = roomMap($('simMap'), false);
const liveMap = roomMap($('liveMap'), true);
function showScene() { simMap.scene(+$('kind').value, +$('range').value, +$('wall').value); }

// ---------- virtual room ----------
const sliders = { range: (v) => dist(+v), bpm: (v) => `${v}/min`, amp: (v) => small(+v), hr: (v) => `${v}/min`, hamp: (v) => small(+v),
  echo: (v) => (+v).toFixed(3), wall: (v) => +v ? dist(+v) : 'none', noise: (v) => (+v).toFixed(4), speed: (v) => `${v}×` };
function roomArgs() {
  const k = +$('kind').value;
  return [k === 5 ? 1 : k, +$('range').value, +$('bpm').value, +$('amp').value, +$('echo').value, +$('wall').value, +$('noise').value];
}
function simReset() {
  simMap.range(null);
  vroom.reset(); views.sim.nav.reset(); views.sim.nav.x = vroom.px; views.sim.nav.y = vroom.py;
  create(48000);
  M._echo_set_alive(1);
  M._room_create(...roomArgs(), Math.floor(Math.random() * 1e6));
  M._room_set_heart(+$('hr').value, +$('hamp').value);
  sim.motion = [];
}
// ---- walk-around room ----
const vroom = new VirtualRoom();
const walk = { keys: new Set(), lastMove: -1e9, tour: false, tourTurn: 0 };
function walkStep(dtSim) {
  const nav = views.sim.nav, turnRate = 1.4, speed = 0.7;   // rad/s, m/s (in simulated time)
  let turned = 0, moved = false;
  if (walk.tour) {   // walk until something is close, then turn right a quarter
    const { best } = vroom.sense();
    if (walk.tourTurn > 0) { const d = Math.min(walk.tourTurn, turnRate * dtSim); vroom.heading += d; walk.tourTurn -= d; turned = d; }
    else if (best && best.t < 0.9) walk.tourTurn = Math.PI / 2;
    else moved = vroom.move(speed * dtSim);
  }
  if (walk.keys.has('left')) { vroom.heading -= turnRate * dtSim; turned -= turnRate * dtSim; }
  if (walk.keys.has('right')) { vroom.heading += turnRate * dtSim; turned += turnRate * dtSim; }
  if (walk.keys.has('fwd')) moved = vroom.move(speed * dtSim) || moved;
  if (walk.keys.has('back')) moved = vroom.move(-speed * dtSim) || moved;
  const prevSteps = Math.floor(Math.hypot(nav.x, nav.y) / 0.7);
  nav.yawRate = 0.7 * nav.yawRate + 0.3 * (dtSim > 0 ? turned / dtSim : 0);
  nav.setHeading(vroom.heading);
  if (moved) { nav.x = vroom.px; nav.y = vroom.py; nav.lastStep = performance.now(); if (Math.floor(Math.hypot(nav.x, nav.y) / 0.7) !== prevSteps) nav.steps++; }
  else { nav.x = vroom.px; nav.y = vroom.py; }
  if (moved || Math.abs(turned) > 1e-4) walk.lastMove = performance.now();
  // what the sonar cone sees from here → drive the simulated echoes
  const { best, behind } = vroom.sense();
  if (best) {
    const kind = best.kind === 'person' ? 1 : 2;
    M._room_update(kind, best.t, +$('bpm').value, kind === 1 ? +$('amp').value : 0, best.kind === 'wall' ? 0.03 : +$('echo').value,
                   behind ? behind.t : 0, +$('noise').value);
  } else M._room_update(0, 1, 15, 0, 0.012, 0, +$('noise').value);
}
function simFrame(t) {
  if (!sim.running) return;
  const dt = Math.min(0.1, (t - (sim.lastT || t)) / 1000); sim.lastT = t;
  const samples = Math.round(48000 * dt * +$('speed').value);
  if ($('walkMode').checked) walkStep(dt * +$('speed').value);
  const moving = $('moving').checked || performance.now() - walk.lastMove < 500;
  for (let done = 0, i = 0; done < samples; done += 1024, i++) {
    M._room_generate(sim.bufPtr, 1024);
    M._echo_set_motion(moving ? 1.0 : 0.01, moving ? 0.2 : 0.005);
    M._echo_process(sim.bufPtr, 1024);
    sim.tick = (sim.tick || 0) + 1;
    if (sim.tick % 2 === 0) sim.motion.push(M._room_motion_mm() / 1000);   // ≈ 23 Hz, metres
  }
  if (sim.motion.length > 24 * 25) sim.motion.splice(0, sim.motion.length - 24 * 25);
  const snap = snapshot();
  views.sim.update(snap, mags(), sim.motion);
  simMap.range(views.sim.shown || null);
  sim.raf = requestAnimationFrame(simFrame);
}
function bindRoom() {
  showScene();
  for (const id of ['range', 'wall', 'kind']) $(id).addEventListener('input', () => { showScene(); simMap.range(null); });
  $('kind').addEventListener('change', () => { showScene(); });
  for (const id of Object.keys(sliders)) {
    const el = $(id), out = $(id + 'V');
    const upd = () => {
      out.textContent = sliders[id](el.value);
      if (M && sim.started) { M._room_update(...roomArgs()); M._room_set_heart(+$('hr').value, +$('hamp').value); }
    };
    el.addEventListener('input', upd); upd();
  }
  $('kind').addEventListener('change', () => {
    const presets = { 1: [1.0, 15, 4, 0.012, 0.03, 72], 5: [0.8, 28, 2, 0.006, 0.02, 110], 2: [1.0, 15, 0, 0.012, 0, 72],
                      3: [1.0, 18, 3, 0.012, 0, 72], 4: [1.0, 15, 4, 0.012, 0, 72], 0: [1.0, 15, 0, 0.012, 0, 72] };
    const p = presets[$('kind').value];
    [['range', p[0]], ['bpm', p[1]], ['amp', p[2]], ['echo', p[3]], ['hamp', p[4]], ['hr', p[5]]].forEach(([id, v]) => { $(id).value = v; $(id).dispatchEvent(new Event('input')); });
    if (sim.running) { simReset(); sim.started = true; }
  });
  const hold = (id, key) => {
    const el = $(id), on = (e) => { e.preventDefault(); walk.keys.add(key); }, off = () => walk.keys.delete(key);
    el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off); el.addEventListener('pointerleave', off); el.addEventListener('pointercancel', off);
  };
  hold('wLeft', 'left'); hold('wRight', 'right'); hold('wFwd', 'fwd'); hold('wBack', 'back');
  const keymap = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'fwd', ArrowDown: 'back' };
  window.addEventListener('keydown', (e) => { if (keymap[e.key] && $('tab-room').classList.contains('active') && e.target.tagName !== 'INPUT') { walk.keys.add(keymap[e.key]); e.preventDefault(); } });
  window.addEventListener('keyup', (e) => { if (keymap[e.key]) walk.keys.delete(keymap[e.key]); });
  $('wTour').onclick = () => { walk.tour = !walk.tour; $('wTour').textContent = walk.tour ? 'Stop tour' : 'Auto tour'; };
  $('simVoice').onchange = () => { views.sim.guide.enabled = $('simVoice').checked; if (!$('simVoice').checked) speechSynthesis?.cancel(); };
  const syncWalk = () => { for (const id of ['kind', 'range', 'wall']) $(id).disabled = $('walkMode').checked; };
  $('walkMode').onchange = () => { syncWalk(); if (sim.started) simReset(), sim.started = true; };
  syncWalk();
  $('simStart').onclick = () => {
    if (sim.running) { sim.running = false; cancelAnimationFrame(sim.raf); $('simStart').textContent = 'Run'; return; }
    if (!sim.started) { simReset(); sim.started = true; }
    sim.running = true; sim.lastT = 0; $('simStart').textContent = 'Pause';
    sim.raf = requestAnimationFrame(simFrame);
  };
  $('simReset').onclick = () => { simReset(); sim.started = true; if (!sim.running) $('simStart').click(); };
}

// ---------- test suite ----------
function runScenario(args, seconds = 30, moving = false, seed = 7, heart = [72, 0.03]) {
  create(48000); M._echo_set_alive(1);
  M._room_create(...args, seed);
  M._room_set_heart(heart[0], heart[1]);
  const n = Math.round(seconds * 48000 / 1024);
  let nsum = 0, ncnt = 0;
  for (let i = 0; i < n; i++) {
    M._room_generate(sim.bufPtr, 1024);
    const t = i * 1024 / 48000;
    M._echo_set_motion(moving && t > 5 ? 1.0 : 0.01, moving && t > 5 ? 0.2 : 0.005);
    M._echo_process(sim.bufPtr, 1024);
    if (t > 3 && i % 4 === 0) { const s = snapshot(); if (s[F.valid]) { nsum += s[F.range]; ncnt++; } }
  }
  return { s: snapshot(), nearest: ncnt ? nsum / ncnt : -1 };
}
const heartOk = (want) => (s) => s[F.state] === 5 && s[F.hrLike] && Math.abs(s[F.hr] - want) <= 5;
const SUITE = [
  { name: 'Person 1.0 m, 15 breaths/min', args: [1, 1.0, 15, 4, 0.012, 2.2, 0.0005], expect: (s) => s[F.state] === 5 && Math.abs(s[F.bpm] - 15) < 2.5, want: 'living, ~15/min' },
  { name: 'Child/dog 0.8 m, 28/min', args: [1, 0.8, 28, 2, 0.006, 2.2, 0.0005], expect: (s) => s[F.state] === 5, want: 'living' },
  { name: 'Person 1.4 m (far), 12/min', args: [1, 1.4, 12, 4, 0.008, 2.2, 0.0005], expect: (s) => s[F.state] === 5, want: 'living' },
  { name: 'Heartbeat 64/min', args: [1, 1.0, 14, 4, 0.012, 2.2, 0.0005], heart: [64, 0.03], secs: 40, expect: heartOk(64), want: 'heart 64 ±5' },
  { name: 'Heartbeat 92/min', args: [1, 1.0, 18, 4, 0.012, 2.2, 0.0005], heart: [92, 0.03], secs: 40, expect: heartOk(92), want: 'heart 92 ±5' },
  { name: 'Pillow 1.0 m', args: [2, 1.0, 15, 0, 0.012, 2.2, 0.0005], expect: (s) => s[F.state] !== 5, want: 'not living' },
  { name: 'Oscillating fan 1.0 m', args: [3, 1.0, 18, 3, 0.012, 2.2, 0.0005], expect: (s) => s[F.state] !== 5, want: 'not living' },
  { name: 'Empty room', args: [0, 1.0, 15, 0, 0.012, 2.2, 0.0005], expect: (s) => s[F.state] !== 5, want: 'not living' },
  { name: 'Person, phone moving', args: [1, 1.0, 15, 4, 0.012, 2.2, 0.0005], moving: true, expect: (s) => s[F.state] === 2, want: 'hold still' },
];
async function runSuite() {
  const out = $('suiteOut');
  out.innerHTML = '<p class="note">Running…</p>';
  await new Promise((r) => setTimeout(r, 30));
  let rows = '', pass = 0;
  for (const sc of SUITE) {
    const { s, nearest } = runScenario(sc.args, sc.secs || 30, !!sc.moving, 7, sc.heart || [72, 0.03]);
    const rangeOk = sc.args[0] === 0 ? true : Math.abs(nearest - sc.args[1]) < 0.1;
    const ok = sc.expect(s) && rangeOk; if (ok) pass++;
    let st = s[F.state] === 5 ? `living (${s[F.bpm].toFixed(1)}/min @ ${dist(s[F.aliveRange])})` : STATES[s[F.state]];
    if (sc.heart) st += s[F.hrLike] ? ` · heart ${s[F.hr].toFixed(1)}/min` : ' · heart not reported';
    rows += `<tr><td>${sc.name}</td><td>${sc.want}</td><td>${st}</td><td>${nearest > 0 ? dist(nearest) : '—'}</td><td class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</td></tr>`;
    out.innerHTML = `<table><tr><th>Scenario</th><th>Expected</th><th>Engine said</th><th>Nearest</th><th></th></tr>${rows}</table>`;
    await new Promise((r) => setTimeout(r, 0));
  }
  out.innerHTML += `<p><b>${pass}/${SUITE.length} passed</b></p>`;
}
async function runFalseAlarms() {
  const out = $('suiteOut');
  out.innerHTML = '<p class="note">Running 40 random scenes…</p>';
  await new Promise((r) => setTimeout(r, 30));
  const res = { curtain: 0, fan: 0 }, N = 20;
  for (let i = 0; i < N; i++) {
    const c = runScenario([4, 0.6 + Math.random(), 15, 2 + 4 * Math.random(), 0.012, 2.2, 0.0005], 30, false, 1000 + i).s;
    if (c[F.state] === 5) res.curtain++;
    const f = runScenario([3, 0.6 + Math.random(), 8 + 30 * Math.random(), 1 + 4 * Math.random(), 0.012, 2.2, 0.0005], 30, false, 2000 + i).s;
    if (f[F.state] === 5) res.fan++;
    out.innerHTML = `<p class="note">${i + 1}/${N}…</p>`;
    await new Promise((r) => setTimeout(r, 0));
  }
  out.innerHTML = `<table><tr><th>Distractor</th><th>Wrongly called "alive"</th></tr>
    <tr><td>Curtain in a draft</td><td class="${res.curtain ? 'fail' : 'pass'}">${res.curtain}/${N} (${(100 * res.curtain / N).toFixed(0)}%)</td></tr>
    <tr><td>Oscillating fan</td><td class="${res.fan ? 'fail' : 'pass'}">${res.fan}/${N} (${(100 * res.fan / N).toFixed(0)}%)</td></tr></table>
    <p class="note">This is the number to push toward 0% with real tagged recordings. Breathing and swaying overlap; Echo still never says "nobody is there".</p>`;
}

// ---------- live ----------
const live = { ctx: null, node: null, stream: null, raf: 0 };
function liveBand() { return $('liveAudible').checked ? 'audible' : $('liveNarrow').checked ? 'narrow' : 'ultra'; }
// iPhone only grants motion/compass access if asked *directly* inside the tap — before any other await.
function liveTap() {
  if (live.ctx) { liveStop(); return; }
  const asks = [];
  if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) asks.push(DeviceMotionEvent.requestPermission().catch(() => 'denied'));
  if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) asks.push(DeviceOrientationEvent.requestPermission().catch(() => 'denied'));
  Promise.all(asks).then((r) => { live.motionAccess = r.every((x) => x !== 'denied'); return liveStart(); })
    .catch((e) => { $('liveInfo').textContent = 'Could not start: ' + e.message; setText('liveSensors', 'Could not start: ' + e.message); liveStop(); });
}
async function liveStart() {
  try { live.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000, latencyHint: 'interactive' }); }
  catch { live.ctx = new (window.AudioContext || window.webkitAudioContext)(); }
  await live.ctx.resume();   // still inside the tap's activation on iOS
  const sr = live.ctx.sampleRate;
  live.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
  window.addEventListener('devicemotion', onMotion);
  window.addEventListener('deviceorientation', onOrientation);
  liveSensors.gotHeading = false; liveSensors.lastHeading = null;
  views.live.nav.reset(); views.live.guide.enabled = $('liveVoice').checked;
  create(sr, liveBand(), 1.0);
  M._echo_set_alive($('liveAlive').checked ? 1 : 0);
  M._echo_set_motion(0, 0);
  await live.ctx.audioWorklet.addModule('worklet.js?v=2cfb912');
  live.node = new AudioWorkletNode(live.ctx, 'echo-sonar', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  live.node.port.postMessage({ chirp: chirp(), gain: +$('liveGain').value });
  let lastAudio = -Infinity;
  live.node.port.onmessage = (e) => { process(e.data); lastAudio = performance.now(); };
  live.ctx.createMediaStreamSource(live.stream).connect(live.node);
  live.node.connect(live.ctx.destination);
  const track = live.stream.getAudioTracks()[0], set = track.getSettings ? track.getSettings() : {};
  $('liveInfo').textContent = `Running at ${sr} Hz · band ${liveBand()} · mic: ${track.label || 'default'} · echo-cancel ${set.echoCancellation ? 'ON (bad)' : 'off'}`;
  $('liveStart').textContent = 'Stop'; $('liveStart').classList.add('stop');
  let lastSensorText = 0;
  const loop = () => {
    const snap = snapshot();
    views.live.update(snap, mags(), null);
    liveMap.range(performance.now() - lastAudio < 400 && views.live.shown ? views.live.shown : null);
    if (performance.now() - lastSensorText > 500) {
      lastSensorText = performance.now();
      const nav = views.live.nav, c = nav.compass();
      setText('liveSensors', liveSensors.gotHeading
        ? `Compass on · facing ${Math.round(c.deg)}° · ${nav.steps} steps`
        : (live.motionAccess === false ? 'Compass blocked. Tap Stop, then Start again and choose Allow (or Settings › Safari › Motion & Orientation Access).'
                                       : 'Waiting for the compass… (laptops have none — the radar stays facing forward)'));
    }
    live.raf = requestAnimationFrame(loop);
  };
  loop();
}
function liveRetune() {   // band change while running: new chirp, same audio graph
  if (!live.ctx || !live.node) return;
  create(live.ctx.sampleRate, liveBand(), 1.0);
  M._echo_set_alive($('liveAlive').checked ? 1 : 0);
  live.node.port.postMessage({ chirp: chirp() });
}
const liveSensors = { lastHeading: null, lastT: 0, accAvg: 9.81, lastStep: 0, above: false, gotHeading: false };
function onOrientation(e) {
  let deg = null;
  if (typeof e.webkitCompassHeading === 'number') deg = e.webkitCompassHeading;          // iOS: clockwise from north
  else if (e.absolute && typeof e.alpha === 'number') deg = 360 - e.alpha;                 // Android absolute
  else if (typeof e.alpha === 'number') deg = 360 - e.alpha;
  if (deg === null) return;
  liveSensors.gotHeading = true;
  const nav = views.live.nav, h = deg * Math.PI / 180, t = performance.now();
  if (liveSensors.lastHeading !== null) {
    let d = h - liveSensors.lastHeading; d = Math.atan2(Math.sin(d), Math.cos(d));
    const dt = Math.max(0.016, (t - liveSensors.lastT) / 1000);
    nav.yawRate = 0.8 * nav.yawRate + 0.2 * (d / dt);
  }
  liveSensors.lastHeading = h; liveSensors.lastT = t;
  nav.setHeading(h);
}
function onMotion(e) {
  const r = e.rotationRate || {}, a = e.acceleration || {};
  const ag = e.accelerationIncludingGravity;
  if (ag) {   // simple step detector: peaks in total acceleration
    const mag = Math.hypot(ag.x || 0, ag.y || 0, ag.z || 0), t = performance.now();
    liveSensors.accAvg = 0.98 * liveSensors.accAvg + 0.02 * mag;
    if (!liveSensors.above && mag > liveSensors.accAvg + 1.6 && t - liveSensors.lastStep > 330) { liveSensors.above = true; liveSensors.lastStep = t; views.live.nav.step(0.7); }
    if (mag < liveSensors.accAvg + 0.4) liveSensors.above = false;
  }
  M._echo_set_motion(Math.hypot(r.alpha || 0, r.beta || 0, r.gamma || 0) * Math.PI / 180, Math.hypot(a.x || 0, a.y || 0, a.z || 0) / 9.81);
}
function liveStop() {
  liveMap.range(null);
  cancelAnimationFrame(live.raf);
  window.removeEventListener('devicemotion', onMotion);
  window.removeEventListener('deviceorientation', onOrientation);
  views.live.guide.enabled = false;
  live.stream?.getTracks().forEach((t) => t.stop());
  live.ctx?.close();
  live.ctx = null; live.node = null; views.live.startT = 0;
  const sig = $('liveSignal'); if (sig) { sig.textContent = ''; sig.style.display = 'none'; }
  $('liveStart').textContent = 'Start live sonar'; $('liveStart').classList.remove('stop');
}

// ---------- replay ----------
function parseWav(buf) {
  const v = new DataView(buf);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let o = 12, fmt = 0, ch = 1, sr = 48000, bits = 16;
  while (o + 8 <= v.byteLength) {
    const id = tag(o); let sz = v.getUint32(o + 4, true); o += 8;
    if (id === 'fmt ') { fmt = v.getUint16(o, true); ch = v.getUint16(o + 2, true); sr = v.getUint32(o + 4, true); bits = v.getUint16(o + 14, true); }
    else if (id === 'data') {
      if (sz === 0 || o + sz > v.byteLength) sz = v.byteLength - o;
      const frames = Math.floor(sz / (bits / 8) / ch), x = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        const p = o + i * ch * (bits / 8);
        x[i] = fmt === 3 ? v.getFloat32(p, true) : bits === 16 ? v.getInt16(p, true) / 32768 : v.getInt32(p, true) / 2147483648;
      }
      return { x, sr };
    }
    o += sz + (sz & 1);
  }
  throw new Error('No audio data found');
}
async function replay(file) {
  const { x, sr } = parseWav(await file.arrayBuffer());
  create(sr, $('replayNarrow').checked ? 'narrow' : 'ultra');
  M._echo_set_alive(1);
  const still = $('replayStill').checked;
  M._echo_set_motion(still ? 0 : 1, still ? 0 : 1);
  const rows = []; let next = sr;
  for (let i = 0; i + 1024 <= x.length; i += 1024) {
    process(x.subarray(i, i + 1024));
    if (i >= next) { next += sr; rows.push([i / sr, snapshot()]); }
  }
  $('replayInfo').textContent = `${file.name}: ${(x.length / sr).toFixed(1)} s at ${sr} Hz`;
  const [g, w, h] = fitCanvas($('replayChart'));
  g.clearRect(0, 0, w, h);
  const T = rows.length ? rows[rows.length - 1][0] : 1;
  g.fillStyle = C.dim; g.font = '11px sans-serif'; g.fillText('nearest obstacle (top = 0, bottom = 3 m) · green = alive · red = heartbeat-like', 8, 14);
  rows.forEach(([t, s]) => {
    const xpx = t / T * (w - 20) + 10;
    if (s[F.state] === 5) { g.fillStyle = 'rgba(78,227,138,.25)'; g.fillRect(xpx - 3, 20, 6, h - 30); }
    if (s[F.valid]) { g.fillStyle = C.accent; g.beginPath(); g.arc(xpx, 20 + (h - 30) * Math.min(1, s[F.range] / 3), 3, 0, 7); g.fill(); }
    if (s[F.hrLike]) { g.fillStyle = C.heart; g.beginPath(); g.arc(xpx, h - 8, 2.5, 0, 7); g.fill(); }
  });
  $('replayTable').innerHTML = '<table><tr><th>t</th><th>Nearest</th><th>Alive scan</th><th>Breathing</th><th>Heartbeat-like</th><th>Var.</th><th>Conc.</th><th>Motion</th></tr>' +
    rows.map(([t, s]) => `<tr><td>${t.toFixed(0)} s</td><td>${s[F.valid] ? dist(s[F.range]) : '—'}</td><td>${STATES[s[F.state]]}</td><td>${s[F.bpm] ? s[F.bpm].toFixed(0) + '/min' : ''}</td><td>${s[F.hrLike] ? s[F.hr].toFixed(0) + '/min' : ''}</td><td>${s[F.cv].toFixed(3)}</td><td>${s[F.conc].toFixed(2)}</td><td>${small(s[F.rms])}</td></tr>`).join('') + '</table>';
}

// ---------- boot ----------
function bindTabs() {
  document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('nav button').forEach((x) => x.setAttribute('aria-selected', x === b));
    document.querySelectorAll('section.tab').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + b.dataset.tab));
    if (b.dataset.tab !== 'room' && sim.running) $('simStart').click();
  }));
}
(async () => {
  bindTabs(); bindRoom();
  $('uMetric').onclick = () => setUnits(false); $('uImperial').onclick = () => setUnits(true);
  $('uMetric').setAttribute('aria-pressed', !imperial); $('uImperial').setAttribute('aria-pressed', imperial);
  $('liveGain').addEventListener('input', () => { $('liveGainV').textContent = (+$('liveGain').value).toFixed(2); live.node?.port.postMessage({ gain: +$('liveGain').value }); });
  $('liveGainV').textContent = (+$('liveGain').value).toFixed(2);
  M = await EchoModule();
  peakPtr = M._malloc(8 * 8); inPtr = M._malloc(8192 * 4); outPtr = M._malloc(NF * 8); magPtr = M._malloc(256 * 4); chirpPtr = M._malloc(8192 * 4); wavePtr = M._malloc(2048 * 4);
  sim.bufPtr = M._malloc(1024 * 4);
  $('loading').remove();
  $('suiteRun').onclick = runSuite;
  $('faRun').onclick = runFalseAlarms;
  $('liveStart').onclick = liveTap;
  $('liveAudible').onchange = liveRetune; $('liveNarrow').onchange = liveRetune;
  $('liveVoice').onchange = () => { views.live.guide.enabled = !!live.ctx && $('liveVoice').checked; };
  $('liveAlive').onchange = () => live.ctx && M._echo_set_alive($('liveAlive').checked ? 1 : 0);
  $('replayFile').onchange = (e) => e.target.files[0] && replay(e.target.files[0]).catch((err) => { $('replayInfo').textContent = err.message; });
  $('simStart').click();
})();
