// Echo Lab — heading-up radar, world memory of echoes, motion tracking and spoken guidance.
//
// The sonar measures distance along where the phone points. Combining that with the compass heading
// (and steps for position) pins each echo to a spot in the world, so objects stay where they are while
// you turn and walk, and the radar rotates around you.

export const FT = 0.3048;

// ---------- formatting ----------
export function fmtDist(m, imperial) {
  if (!imperial) return m < 1 ? `${Math.round(m * 100)} cm` : `${m.toFixed(2)} m`;
  const inches = m * 39.3701;
  if (inches < 12) return `${inches.toFixed(inches < 10 ? 1 : 0)} in`;
  let ft = Math.floor(inches / 12), inch = Math.round(inches - ft * 12);
  if (inch === 12) { ft += 1; inch = 0; }
  return inch ? `${ft} ft ${inch} in` : `${ft} ft`;
}
export function sayDist(m, imperial) {
  if (!imperial) return m < 1 ? `${Math.round(m * 100)} centimetres` : `${m.toFixed(1)} metres`;
  const inches = m * 39.3701;
  if (inches < 12) { const i = Math.round(inches); return i === 1 ? '1 inch' : `${i} inches`; }
  let ft = Math.floor(inches / 12), inch = Math.round(inches - ft * 12);
  if (inch === 12) { ft += 1; inch = 0; }
  const f = ft === 1 ? '1 foot' : `${ft} feet`;
  return inch ? `${f} ${inch} ${inch === 1 ? 'inch' : 'inches'}` : f;
}
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const COMPASS_SHORT = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const wrap = (a) => { a = a % (2 * Math.PI); return a < -Math.PI ? a + 2 * Math.PI : a > Math.PI ? a - 2 * Math.PI : a; };
export function relWord(rel) {           // rel: radians, + = to the right
  const d = rel * 180 / Math.PI, a = Math.abs(d);
  if (a < 12) return 'ahead';
  if (a < 40) return d > 0 ? 'slightly right' : 'slightly left';
  if (a < 115) return d > 0 ? 'to your right' : 'to your left';
  return d > 0 ? 'behind you, right' : 'behind you, left';
}

// ---------- navigation state (heading, turning, walking, position) ----------
export class Nav {
  constructor() { this.reset(); }
  reset() { this.x = 0; this.y = 0; this.heading = 0; this.yawRate = 0; this.lastStep = -1e9; this.steps = 0; this.speed = 0; }
  setHeading(h) { this.heading = wrap(h); }
  step(len = 0.7) {
    this.x += len * Math.sin(this.heading); this.y += len * Math.cos(this.heading);
    const now = performance.now(); this.speed = len / Math.max(0.3, (now - this.lastStep) / 1000);
    this.lastStep = now; this.steps++;
  }
  moveBy(d) { this.x += d * Math.sin(this.heading); this.y += d * Math.cos(this.heading); this.lastStep = performance.now(); this.speed = Math.abs(d) * 30; }
  get walking() { return performance.now() - this.lastStep < 1500; }
  get turning() { return Math.abs(this.yawRate) > 0.35 ? (this.yawRate > 0 ? 'right' : 'left') : null; }
  compass() { const deg = ((this.heading * 180 / Math.PI) % 360 + 360) % 360; return { deg, i: Math.round(deg / 45) % 8 }; }
}

// ---------- world memory of echoes ----------
export class WorldMap {
  constructor() { this.pts = []; this.ttl = 30; }
  clear() { this.pts = []; }
  // Pin an echo at `range` along the current heading. Nearby repeats refresh the same point.
  add(nav, range, kind = 'obj', strength = 20) {
    const x = nav.x + range * Math.sin(nav.heading), y = nav.y + range * Math.cos(nav.heading), t = performance.now() / 1000;
    for (const p of this.pts) {
      if (Math.hypot(p.x - x, p.y - y) < 0.15) { p.x = 0.7 * p.x + 0.3 * x; p.y = 0.7 * p.y + 0.3 * y; p.t = t; p.hits++; if (kind === 'alive') p.kind = 'alive'; return p; }
    }
    const p = { x, y, t, kind, strength, hits: 1 }; this.pts.push(p);
    if (this.pts.length > 600) this.pts.shift();
    return p;
  }
  prune() { const t = performance.now() / 1000; this.pts = this.pts.filter((p) => t - p.t < this.ttl && !(p.kind === 'alive' && t - p.t > 8)); }
  // Points relative to the user: distance + angle (+ right)
  relative(nav) {
    const t = performance.now() / 1000;
    return this.pts.map((p) => {
      const dx = p.x - nav.x, dy = p.y - nav.y;
      return { ...p, d: Math.hypot(dx, dy), rel: wrap(Math.atan2(dx, dy) - nav.heading), age: t - p.t };
    });
  }
  openness(nav) {   // how blocked each side is within 1.5 m (0..1)
    const r = this.relative(nav).filter((p) => p.d < 1.5 && p.age < 15);
    const side = (lo, hi) => Math.min(1, r.filter((p) => p.rel >= lo && p.rel < hi).length / 6);
    return { left: side(-1.9, -0.35), ahead: side(-0.35, 0.35), right: side(0.35, 1.9) };
  }
}

// ---------- radar drawing (heading-up, you in the middle) ----------
export function drawRadar(canvas, { nav, map, imperial, alive, beat, nearest, quality, maxR = 3.2, calm = false }) {
  if (!canvas.dataset.h) { canvas.dataset.h = canvas.getAttribute('height'); canvas.style.height = canvas.dataset.h + 'px'; }
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = +canvas.dataset.h;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h * 0.56, R = Math.min(w / 2 - 22, h * 0.52), s = R / maxR, now = performance.now() / 1000;
  const toScreen = (rel, d) => [cx + Math.sin(rel) * d * s, cy - Math.cos(rel) * d * s];

  // backdrop
  const bg = g.createRadialGradient(cx, cy, 0, cx, cy, R);
  bg.addColorStop(0, '#0c1d26'); bg.addColorStop(1, '#070b10');
  g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();

  // sonar beam ahead (the phone's listening cone)
  const half = 14 * Math.PI / 180;
  const beam = g.createRadialGradient(cx, cy, 0, cx, cy, R);
  beam.addColorStop(0, 'rgba(90,216,255,.28)'); beam.addColorStop(1, 'rgba(90,216,255,.02)');
  g.fillStyle = beam; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, -Math.PI / 2 - half, -Math.PI / 2 + half); g.closePath(); g.fill();
  if (quality === 1 && !calm) {   // gentle ping going out (visual, slowed down)
    const ph = (now % 2.0) / 2.0;
    g.strokeStyle = `rgba(233,238,244,${(0.22 * (1 - ph)).toFixed(3)})`; g.lineWidth = 1.5;
    g.beginPath(); g.arc(cx, cy, ph * R, -Math.PI / 2 - half, -Math.PI / 2 + half); g.stroke();
  }

  // range rings
  const steps = imperial ? [3, 6, 9].map((f) => [f * FT, `${f} ft`]) : [[1, '1 m'], [2, '2 m'], [3, '3 m']];
  g.strokeStyle = '#1f3340'; g.lineWidth = 1; g.font = '11px sans-serif'; g.fillStyle = '#6f8494';
  for (const [m, lab] of steps) { g.beginPath(); g.arc(cx, cy, m * s, 0, 7); g.stroke(); g.fillText(lab, cx + 4, cy - m * s + 13); }
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();

  // compass ring rotates opposite to your heading (heading-up display)
  g.save(); g.translate(cx, cy);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4 - nav.heading, r = R + 12;
    g.fillStyle = i === 0 ? '#ff7a8a' : '#8b97a6'; g.font = i % 2 ? '10px sans-serif' : '700 13px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(COMPASS_SHORT[i], Math.sin(a) * r, -Math.cos(a) * r);
  }
  g.restore(); g.textAlign = 'start'; g.textBaseline = 'alphabetic';

  // remembered echoes (fade with age); living things pulse
  for (const p of map.relative(nav)) {
    if (p.d > maxR + 0.2) continue;
    const [x, y] = toScreen(p.rel, p.d), fade = Math.max(0.12, 1 - p.age / map.ttl);
    if (p.kind === 'alive') {
      const pulse = calm ? 0.5 : 0.5 + 0.5 * Math.sin(now * 2 * Math.PI * (alive?.bpm || 15) / 60);
      const gr = g.createRadialGradient(x, y, 0, x, y, 22 + 8 * pulse);
      gr.addColorStop(0, `rgba(78,227,138,${0.8 * fade})`); gr.addColorStop(1, 'rgba(78,227,138,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, 22 + 8 * pulse, 0, 7); g.fill();
      if (beat) heart(g, x, y, calm ? 8 : 7 + 3 * Math.exp(-Math.pow(((now * beat / 60) % 1) / 0.15, 2)));
      else { g.fillStyle = '#4ee38a'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    } else {
      g.fillStyle = `rgba(255,181,71,${(0.25 + 0.75 * fade).toFixed(3)})`;
      g.beginPath(); g.arc(x, y, 3 + Math.min(3, p.hits / 4), 0, 7); g.fill();
    }
  }

  // current nearest echo (bright, straight ahead)
  if (nearest) {
    const [x, y] = toScreen(0, nearest);
    g.strokeStyle = '#ffb547'; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, nearest * s, -Math.PI / 2 - half, -Math.PI / 2 + half); g.stroke();
    g.fillStyle = '#ffd08a'; g.font = '700 14px sans-serif'; g.textAlign = 'center'; g.fillText(fmtDist(nearest, imperial), x, y - 10); g.textAlign = 'start';
  }

  // you: arrow pointing the way you face; walking adds a trail tick
  g.save(); g.translate(cx, cy);
  g.fillStyle = '#e9eef4'; g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 9); g.lineTo(0, 4); g.lineTo(-9, 9); g.closePath(); g.fill();
  if (nav.walking && !calm) { g.strokeStyle = 'rgba(233,238,244,.6)'; g.lineWidth = 2; for (let i = 1; i <= 3; i++) { const yy = 10 + i * 7 + ((now * 20) % 7); g.beginPath(); g.moveTo(-4, yy); g.lineTo(4, yy); g.stroke(); } }
  // turning arc
  const t = nav.turning;
  if (t) {
    const dir = t === 'right' ? 1 : -1, r0 = 30;
    g.strokeStyle = '#5ad8ff'; g.lineWidth = 3; g.beginPath();
    g.arc(0, 0, r0, -Math.PI / 2, -Math.PI / 2 + dir * 0.9, dir < 0); g.stroke();
    const ex = Math.sin(dir * 0.9) * r0, ey = -Math.cos(dir * 0.9) * r0;
    g.fillStyle = '#5ad8ff'; g.beginPath(); g.arc(ex, ey, 4, 0, 7); g.fill();
  }
  g.restore();

  // HUD text
  const c = nav.compass();
  g.fillStyle = '#e9eef4'; g.font = '700 15px sans-serif';
  g.fillText(`Facing ${COMPASS_SHORT[c.i]} ${Math.round(c.deg)}°`, 12, 22);
  g.font = '13px sans-serif'; g.fillStyle = t ? '#5ad8ff' : '#8b97a6';
  g.fillText(t ? `Turning ${t} · ${Math.round(Math.abs(nav.yawRate) * 180 / Math.PI)}°/s` : 'Not turning', 12, 42);
  g.fillStyle = nav.walking ? '#e9eef4' : '#8b97a6';
  g.fillText(nav.walking ? `Walking · ${nav.steps} steps` : `Standing · ${nav.steps} steps`, 12, 60);
  g.textAlign = 'right'; g.fillStyle = '#8b97a6';
  g.fillText('● object  ● living  ▲ you', w - 12, 22); g.textAlign = 'start';
}
function heart(g, x, y, s) {
  g.fillStyle = '#ff7a8a'; g.beginPath(); g.moveTo(x, y + s * 0.9);
  g.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.7, y - s * 1.3, x, y - s * 0.45);
  g.bezierCurveTo(x + s * 0.7, y - s * 1.3, x + s * 1.6, y - s * 0.2, x, y + s * 0.9); g.fill();
}

// ---------- spoken guidance ----------
export class Guide {
  constructor() { this.enabled = false; this.last = {}; this.lastAlive = false; this.lastTurn = null; this.onSay = null; }
  say(text, key, minGap, urgent = false) {
    const t = performance.now() / 1000;
    if (key && this.last[key] && t - this.last[key] < minGap) return;
    if (key) this.last[key] = t;
    this.onSay?.(text);
    if (!this.enabled || typeof speechSynthesis === 'undefined') return;
    if (urgent) speechSynthesis.cancel(); else if (speechSynthesis.speaking) return;
    const u = new SpeechSynthesisUtterance(text); u.rate = 1.1; speechSynthesis.speak(u);
  }
  // Call ~10×/s with the latest state.
  update({ nav, map, nearest, quality, aliveState, aliveRange, small, imperial }) {
    // 1) urgent: something very close ahead
    if (nearest && nearest < 0.6) this.say(`Stop. Object ${sayDist(nearest, imperial)} ahead.`, 'stop', 3, true);
    else if (nearest && nearest < 1.0) this.say(`Close, ${sayDist(nearest, imperial)} ahead.`, 'close', 4, true);
    // 2) a living thing found
    const isAlive = aliveState === 5;
    if (isAlive && !this.lastAlive) this.say(`${small ? 'Small animal or child' : 'Person'}, ${sayDist(aliveRange, imperial)} ahead.`, 'alive', 6, true);
    this.lastAlive = isAlive;
    // 3) turning on / off
    const turn = nav.turning;
    if (turn && turn !== this.lastTurn) this.say(`Turning ${turn}.`, 'turn', 2.5);
    if (!turn && this.lastTurn) { const c = nav.compass(); this.say(`Facing ${COMPASS[c.i]}.`, 'facing', 3); }
    this.lastTurn = turn;
    // 4) weak signal is never "clear"
    if (quality === 2 || quality === 3) this.say(quality === 2 ? 'Weak echo. Check the speaker is uncovered.' : 'Too loud. Move the phone away from your body.', 'quality', 10);
    // 5) every few seconds: nearest remembered thing + which side is more open
    const near = map.relative(nav).filter((p) => p.age < 12 && p.d < 3).sort((a, b) => a.d - b.d)[0];
    if (near && !turn) {
      const o = map.openness(nav);
      let tip = '';
      if (o.ahead > 0.3) tip = o.left + 0.15 < o.right ? ' More open to your left.' : o.right + 0.15 < o.left ? ' More open to your right.' : '';
      this.say(`${near.kind === 'alive' ? 'Person' : 'Object'} ${sayDist(near.d, imperial)}, ${relWord(near.rel)}.${tip}`, 'periodic', 5);
    }
  }
}

// ---------- a virtual room you can walk around (for testing without a phone) ----------
export class VirtualRoom {
  constructor() {
    this.w = 4.0; this.h = 5.0;   // metres (≈13 × 16 ft)
    this.person = { x: 2.0, y: 2.25, r: 0.25 };
    this.boxes = [{ x0: 0.3, y0: 3.6, x1: 1.5, y1: 4.5, name: 'couch' }, { x0: 3.1, y0: 0.4, x1: 3.7, y1: 1.0, name: 'table' }];
    this.reset();
  }
  reset() { this.px = 2.0; this.py = 1.0; this.heading = 0; }
  // world (room) coords → nav coords: nav starts at (0,0) heading 0, so nav = room - start
  rayHits(ox, oy, a) {
    const dx = Math.sin(a), dy = Math.cos(a), hits = [];
    const seg = (t, kind) => { if (t > 0.05) hits.push({ t, kind }); };
    if (dx > 0) seg((this.w - ox) / dx, 'wall'); if (dx < 0) seg(-ox / dx, 'wall');
    if (dy > 0) seg((this.h - oy) / dy, 'wall'); if (dy < 0) seg(-oy / dy, 'wall');
    for (const b of this.boxes) {
      let t0 = -1e9, t1 = 1e9;
      for (const [o, d, lo, hi] of [[ox, dx, b.x0, b.x1], [oy, dy, b.y0, b.y1]]) {
        if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) { t0 = 1e9; } continue; }
        let a1 = (lo - o) / d, a2 = (hi - o) / d; if (a1 > a2) [a1, a2] = [a2, a1];
        t0 = Math.max(t0, a1); t1 = Math.min(t1, a2);
      }
      if (t0 <= t1 && t0 > 0.05) seg(t0, 'object');
    }
    const p = this.person, fx = ox - p.x, fy = oy - p.y, bq = fx * dx + fy * dy, cq = fx * fx + fy * fy - p.r * p.r, disc = bq * bq - cq;
    if (disc >= 0) seg(-bq - Math.sqrt(disc), 'person');
    return hits.sort((a, b) => a.t - b.t);
  }
  // What the sonar cone (±10°) sees: nearest hit, and the next surface behind it
  sense() {
    let best = null, behind = null;
    for (const da of [-0.17, -0.09, 0, 0.09, 0.17]) {
      const hits = this.rayHits(this.px, this.py, this.heading + da);
      if (hits[0] && (!best || hits[0].t < best.t)) { best = hits[0]; behind = hits[1] || null; }
    }
    return { best, behind };
  }
  move(d) {
    const nx = this.px + d * Math.sin(this.heading), ny = this.py + d * Math.cos(this.heading);
    const blocked = nx < 0.2 || ny < 0.2 || nx > this.w - 0.2 || ny > this.h - 0.2 ||
      Math.hypot(nx - this.person.x, ny - this.person.y) < this.person.r + 0.25 ||
      this.boxes.some((b) => nx > b.x0 - 0.2 && nx < b.x1 + 0.2 && ny > b.y0 - 0.2 && ny < b.y1 + 0.2);
    if (!blocked) { this.px = nx; this.py = ny; return true; }
    return false;
  }
}
