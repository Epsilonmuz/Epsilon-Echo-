// Echo Lab — drives the WebAssembly EchoCore (same C++ as the iPhone app).
import { roomMap } from './room-map.js';
import EchoModule from './echo.js';

const $ = (id) => document.getElementById(id);
const simMap = roomMap($('simMap'), false);
const liveMap = roomMap($('liveMap'), true);
function showScene() {
  simMap.scene(+$('kind').value, +$('range').value, +$('wall').value);
}
const STATES = ['off', 'listening…', 'hold still', 'no breathing rhythm found', 'steady machine-like motion', 'living thing likely'];
const QUALITY = ['calibrating', 'good', 'weak echo', 'clipping'];
const F = { quality: 0, valid: 1, range: 2, strength: 3, state: 4, conf: 5, aliveRange: 6, bpm: 7, cv: 8, rms: 9,
            conc: 10, held: 11, small: 12, still: 13, frames: 14, offset: 15, direct: 16, rpb: 17, bins: 18, snr: 19 };

let M; let inPtr, outPtr, magPtr, chirpPtr;

// ---------- engine helpers ----------
function create(sr, narrow = false, level = 0.25) {
  sim.started = false;   // any new engine invalidates the virtual-room session
  M._echo_create(sr, narrow ? 20500 : 22000, level);
}
function process(arr) {
  M.HEAPF32.set(arr, inPtr >> 2);
  M._echo_process(inPtr, arr.length);
}
function snapshot() {
  M._echo_get(outPtr);
  return Array.from(M.HEAPF64.subarray(outPtr >> 3, (outPtr >> 3) + 20));
}
function mags() {
  const n = M._echo_mags(magPtr, 256);
  return M.HEAPF32.slice(magPtr >> 2, (magPtr >> 2) + n);
}
function chirp() {
  const n = M._echo_chirp_length();
  M._echo_chirp(chirpPtr);
  return M.HEAPF32.slice(chirpPtr >> 2, (chirpPtr >> 2) + n);
}
const dist = (m) => m < 1 ? `${Math.round(m * 100)} cm` : `${m.toFixed(2)} m`;

// ---------- drawing ----------
function fitCanvas(c) {
  const r = window.devicePixelRatio || 1, w = c.clientWidth, h = c.getAttribute('height') * 1;
  if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); return [g, w, h];
}
function drawProfile(c, m, rpb, nearest, aliveAt) {
  const [g, w, h] = fitCanvas(c);
  g.clearRect(0, 0, w, h);
  const maxBin = Math.min(m.length - 1, Math.round(3.0 / rpb));
  let peak = 1e-12; for (let b = 6; b <= maxBin; b++) peak = Math.max(peak, m[b]);
  g.strokeStyle = '#1f2731'; g.fillStyle = '#8b97a6'; g.font = '11px sans-serif';
  for (let k = 0.5; k <= 3; k += 0.5) { const x = k / (maxBin * rpb) * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(`${k} m`, x + 3, h - 5); }
  g.fillStyle = 'rgba(255,107,107,.10)'; g.fillRect(0, 0, 0.25 / (maxBin * rpb) * w, h);
  g.strokeStyle = '#5ad8ff'; g.lineWidth = 2; g.beginPath();
  for (let b = 0; b <= maxBin; b++) { const x = b / maxBin * w, y = h - 14 - (h - 24) * Math.min(1, Math.sqrt(m[b] / peak)); b ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.stroke();
  if (nearest > 0) { const x = nearest / (maxBin * rpb) * w; g.fillStyle = '#ffb547'; g.fillRect(x - 1.5, 0, 3, h); }
  if (aliveAt > 0) { const x = aliveAt / (maxBin * rpb) * w; g.fillStyle = '#4ee38a'; g.beginPath(); g.arc(x, 14, 7, 0, 7); g.fill(); }
}
function drawTrace(c, data, label) {
  const [g, w, h] = fitCanvas(c);
  g.clearRect(0, 0, w, h);
  if (data.length < 2) return;
  let lo = Infinity, hi = -Infinity; for (const v of data) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (hi - lo < 0.2) { const mid = (hi + lo) / 2; lo = mid - 0.1; hi = mid + 0.1; }
  g.strokeStyle = '#4ee38a'; g.lineWidth = 2; g.beginPath();
  data.forEach((v, i) => { const x = i / (data.length - 1) * w, y = h - 8 - (h - 16) * (v - lo) / (hi - lo); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.stroke(); g.fillStyle = '#8b97a6'; g.font = '11px sans-serif'; g.fillText(label + ` (range ${(hi - lo).toFixed(1)} mm)`, 8, 14);
}
function renderStatus(prefix, s) {
  $(prefix + 'Nearest').textContent = s[F.valid] ? dist(s[F.range]) : (s[F.quality] === 1 ? 'clear?' : '—');
  const st = $(prefix + 'State');
  const state = s[F.state];
  let txt = STATES[state] || '—';
  if (state === 5) txt = (s[F.small] ? 'small animal / child likely' : 'person likely') + (s[F.held] ? ' (recent)' : '');
  st.textContent = txt;
  st.className = 'state' + (state === 5 ? ' alive' : state === 4 ? ' machine' : '');
  $(prefix + 'Detail').textContent = state === 5 || state === 4
    ? `${dist(s[F.aliveRange])} · ~${s[F.bpm].toFixed(0)}/min · confidence ${(s[F.conf] * 100).toFixed(0)}%` : '';
  const stats = [
    ['signal', QUALITY[s[F.quality]]], ['frames', s[F.frames]], ['direct-path peak', s[F.direct].toFixed(0) + '×'],
    ['echo strength', s[F.valid] ? s[F.strength].toFixed(1) + ' dB' : '—'], ['rhythm variability', s[F.cv].toFixed(3)],
    ['rhythm concentration', s[F.conc].toFixed(2)], ['breathing-band motion', s[F.rms].toFixed(2) + ' mm'],
    ['phone still', s[F.still] ? 'yes' : 'no'],
  ];
  $(prefix + 'Stats').innerHTML = stats.map(([k, v]) => `<div class="stat"><b>${v}</b><span>${k}</span></div>`).join('');
}

// ---------- virtual room ----------
const sim = { started: false, running: false, motion: [], lastT: 0, raf: 0, buf: null, bufPtr: 0 };
const sliders = { range: (v) => `${(+v).toFixed(2)} m`, bpm: (v) => `${v}/min`, amp: (v) => `${(+v).toFixed(1)} mm`,
  echo: (v) => (+v).toFixed(3), wall: (v) => +v ? `${(+v).toFixed(1)} m` : 'none', noise: (v) => (+v).toFixed(4), speed: (v) => `${v}×` };
function roomArgs() {
  const k = +$('kind').value;
  return [k === 5 ? 1 : k, +$('range').value, +$('bpm').value, +$('amp').value, +$('echo').value, +$('wall').value, +$('noise').value];
}
function simReset() {
  simMap.resetVoice();
  simMap.range(null);
  create(48000);
  M._echo_set_alive(1);
  M._room_create(...roomArgs(), Math.floor(Math.random() * 1e6));
  sim.motion = [];
}
function simFrame(t) {
  if (!sim.running) return;
  const dt = Math.min(0.1, (t - (sim.lastT || t)) / 1000); sim.lastT = t;
  const samples = Math.round(48000 * dt * +$('speed').value);
  const moving = $('moving').checked;
  for (let done = 0; done < samples; done += 1024) {
    M._room_generate(sim.bufPtr, 1024);
    M._echo_set_motion(moving ? 1.0 : 0.01, moving ? 0.2 : 0.005);
    M._echo_process(sim.bufPtr, 1024);
    sim.motion.push(M._room_motion_mm());
  }
  if (sim.motion.length > 47 * 20) sim.motion.splice(0, sim.motion.length - 47 * 20);
  const s = snapshot();
  renderStatus('sim', s);
  simMap.range(s[F.valid] && s[F.quality] === 1 ? s[F.range] : null,
    s[F.state] === 5 && !s[F.held] && s[F.still] ? s[F.aliveRange] : null);
  drawProfile($('simProfile'), mags(), s[F.rpb], s[F.valid] ? s[F.range] : 0, s[F.state] === 5 ? s[F.aliveRange] : 0);
  drawTrace($('simMotion'), sim.motion, 'last 20 s');
  sim.raf = requestAnimationFrame(simFrame);
}
function bindRoom() {
  showScene();
  for (const id of ['range', 'wall', 'kind']) $(id).addEventListener('input', () => { showScene(); simMap.range(null); });
  for (const id of Object.keys(sliders)) {
    const el = $(id), out = $(id + 'V');
    const upd = () => { out.textContent = sliders[id](el.value); if (M && sim.running) M._room_update(...roomArgs()); };
    el.addEventListener('input', upd); upd();
  }
  $('kind').addEventListener('change', () => {
    const presets = { 1: [1.0, 15, 4, 0.012], 5: [0.8, 28, 2, 0.006], 2: [1.0, 15, 0, 0.012], 3: [1.0, 18, 3, 0.012], 4: [1.0, 15, 4, 0.012], 0: [1.0, 15, 0, 0.012] };
    const p = presets[$('kind').value];
    [['range', p[0]], ['bpm', p[1]], ['amp', p[2]], ['echo', p[3]]].forEach(([id, v]) => { $(id).value = v; $(id).dispatchEvent(new Event('input')); });
    if (sim.running) simReset();
  });
  $('moving').addEventListener('change', () => {});
  $('simStart').onclick = () => {
    if (sim.running) { simMap.resetVoice(); sim.running = false; cancelAnimationFrame(sim.raf); $('simStart').textContent = 'Run'; return; }
    if (!sim.started) { simReset(); sim.started = true; }
    sim.running = true; sim.lastT = 0; $('simStart').textContent = 'Pause';
    sim.raf = requestAnimationFrame(simFrame);
  };
  $('simReset').onclick = () => { simReset(); if (!sim.running) $('simStart').click(); };
}

// ---------- test suite ----------
function runScenario(args, seconds = 30, moving = false, seed = 7) {
  create(48000); M._echo_set_alive(1);
  M._room_create(...args, seed);
  const n = Math.round(seconds * 48000 / 1024);
  let nsum = 0, ncnt = 0;
  for (let i = 0; i < n; i++) {
    M._room_generate(sim.bufPtr, 1024);
    const t = i * 1024 / 48000;
    M._echo_set_motion(moving && t > 5 ? 1.0 : 0.01, moving && t > 5 ? 0.2 : 0.005);
    M._echo_process(sim.bufPtr, 1024);
    const s = snapshot();
    if (t > 3 && s[F.valid]) { nsum += s[F.range]; ncnt++; }
  }
  return { s: snapshot(), nearest: ncnt ? nsum / ncnt : -1 };
}
const SUITE = [
  { name: 'Person 1.0 m, 15 breaths/min', args: [1, 1.0, 15, 4, 0.012, 2.2, 0.0005], expect: (s) => s[F.state] === 5 && Math.abs(s[F.bpm] - 15) < 2.5, want: 'living, ~15/min' },
  { name: 'Child/dog 0.8 m, 28/min', args: [1, 0.8, 28, 2, 0.006, 2.2, 0.0005], expect: (s) => s[F.state] === 5, want: 'living' },
  { name: 'Person 1.4 m (far), 12/min', args: [1, 1.4, 12, 4, 0.008, 2.2, 0.0005], expect: (s) => s[F.state] === 5, want: 'living' },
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
    const { s, nearest } = runScenario(sc.args, 30, !!sc.moving);
    const rangeOk = sc.args[0] === 0 ? true : Math.abs(nearest - sc.args[1]) < 0.1;
    const ok = sc.expect(s) && rangeOk; if (ok) pass++;
    const st = s[F.state] === 5 ? `living (${s[F.bpm].toFixed(1)}/min @ ${dist(s[F.aliveRange])})` : STATES[s[F.state]];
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
const live = { ctx: null, node: null, stream: null, raf: 0, motion: [0, 0] };
async function liveStart() {
  if (live.ctx) return liveStop();
  try {
    live.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000, latencyHint: 'interactive' });
  } catch { live.ctx = new (window.AudioContext || window.webkitAudioContext)(); }
  const sr = live.ctx.sampleRate;
  live.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
  if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) { try { await DeviceMotionEvent.requestPermission(); } catch {} }
  window.addEventListener('devicemotion', onMotion);
  create(sr, $('liveNarrow').checked, 1.0);
  M._echo_set_alive($('liveAlive').checked ? 1 : 0);
  M._echo_set_motion(0, 0);
  await live.ctx.audioWorklet.addModule('worklet.js');
  live.node = new AudioWorkletNode(live.ctx, 'echo-sonar', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  live.node.port.postMessage({ chirp: chirp(), gain: +$('liveGain').value });
  let lastAudio = -Infinity;
  live.node.port.onmessage = (e) => { process(e.data); lastAudio = performance.now(); };
  live.ctx.createMediaStreamSource(live.stream).connect(live.node);
  live.node.connect(live.ctx.destination);
  await live.ctx.resume();
  const track = live.stream.getAudioTracks()[0], set = track.getSettings ? track.getSettings() : {};
  $('liveInfo').textContent = `Running at ${sr} Hz · mic: ${track.label || 'default'} · echo-cancel ${set.echoCancellation ? 'ON (bad)' : 'off'}`;
  $('liveStart').textContent = 'Stop'; $('liveStart').classList.add('stop');
  const loop = () => {
    const s = snapshot();
    renderStatus('live', s);
    liveMap.range(performance.now() - lastAudio < 400 && s[F.valid] && s[F.quality] === 1 ? s[F.range] : null,
    s[F.state] === 5 && !s[F.held] && s[F.still] ? s[F.aliveRange] : null);
    drawProfile($('liveProfile'), mags(), s[F.rpb], s[F.valid] ? s[F.range] : 0, s[F.state] === 5 ? s[F.aliveRange] : 0);
    live.raf = requestAnimationFrame(loop);
  };
  loop();
}
function onMotion(e) {
  const r = e.rotationRate || {}, a = e.acceleration || {};
  const rot = Math.hypot(r.alpha || 0, r.beta || 0, r.gamma || 0) * Math.PI / 180;
  const acc = Math.hypot(a.x || 0, a.y || 0, a.z || 0) / 9.81;
  M._echo_set_motion(rot, acc);
}
function liveStop() {
  liveMap.resetVoice();
  liveMap.range(null);
  cancelAnimationFrame(live.raf);
  window.removeEventListener('devicemotion', onMotion);
  live.stream?.getTracks().forEach((t) => t.stop());
  live.ctx?.close();
  live.ctx = null; live.node = null;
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
      if (sz === 0 || o + sz > v.byteLength) sz = v.byteLength - o;   // unpatched header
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
  create(sr, $('replayNarrow').checked);
  M._echo_set_alive(1);
  const still = $('replayStill').checked;
  M._echo_set_motion(still ? 0 : 1, still ? 0 : 1);
  const rows = []; let next = sr;
  for (let i = 0; i + 1024 <= x.length; i += 1024) {
    process(x.subarray(i, i + 1024));
    if (i >= next) { next += sr; rows.push([i / sr, snapshot()]); }
  }
  $('replayInfo').textContent = `${file.name}: ${(x.length / sr).toFixed(1)} s at ${sr} Hz`;
  const c = $('replayChart'), [g, w, h] = fitCanvas(c);
  g.clearRect(0, 0, w, h);
  const T = rows.length ? rows[rows.length - 1][0] : 1;
  g.fillStyle = '#8b97a6'; g.font = '11px sans-serif'; g.fillText('nearest obstacle (m) · green = alive', 8, 14);
  rows.forEach(([t, s]) => {
    const xpx = t / T * (w - 20) + 10;
    if (s[F.state] === 5) { g.fillStyle = 'rgba(78,227,138,.25)'; g.fillRect(xpx - 3, 20, 6, h - 30); }
    if (s[F.valid]) { g.fillStyle = '#5ad8ff'; g.beginPath(); g.arc(xpx, h - 10 - (h - 40) * Math.min(1, s[F.range] / 3), 3, 0, 7); g.fill(); }
  });
  $('replayTable').innerHTML = '<table><tr><th>t</th><th>Nearest</th><th>Alive scan</th><th>Rate</th><th>Var.</th><th>Conc.</th><th>Motion</th></tr>' +
    rows.map(([t, s]) => `<tr><td>${t.toFixed(0)} s</td><td>${s[F.valid] ? dist(s[F.range]) : '—'}</td><td>${STATES[s[F.state]]}</td><td>${s[F.bpm] ? s[F.bpm].toFixed(0) + '/min' : ''}</td><td>${s[F.cv].toFixed(3)}</td><td>${s[F.conc].toFixed(2)}</td><td>${s[F.rms].toFixed(2)} mm</td></tr>`).join('') + '</table>';
}

// ---------- boot ----------
function bindTabs() {
  document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('nav button').forEach((x) => x.setAttribute('aria-selected', x === b));
    document.querySelectorAll('section.tab').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + b.dataset.tab));
    if (b.dataset.tab !== 'live') liveMap.stopVoice();
    if (b.dataset.tab !== 'room') simMap.stopVoice();
    if (b.dataset.tab !== 'room' && sim.running) $('simStart').click();
  }));
}
(async () => {
  bindTabs(); bindRoom();
  $('liveGain').addEventListener('input', () => { $('liveGainV').textContent = (+$('liveGain').value).toFixed(2); live.node?.port.postMessage({ gain: +$('liveGain').value }); });
  $('liveGainV').textContent = (+$('liveGain').value).toFixed(2);
  M = await EchoModule();
  inPtr = M._malloc(8192 * 4); outPtr = M._malloc(20 * 8); magPtr = M._malloc(256 * 4); chirpPtr = M._malloc(8192 * 4);
  sim.bufPtr = M._malloc(1024 * 4);
  $('loading').remove();
  $('suiteRun').onclick = runSuite;
  $('faRun').onclick = runFalseAlarms;
  $('liveStart').onclick = () => liveStart().catch((e) => { $('liveInfo').textContent = 'Could not start: ' + e.message; liveStop(); });
  $('liveAlive').onchange = () => live.ctx && M._echo_set_alive($('liveAlive').checked ? 1 : 0);
  $('replayFile').onchange = (e) => e.target.files[0] && replay(e.target.files[0]).catch((err) => { $('replayInfo').textContent = err.message; });
  $('simStart').click();
})();
