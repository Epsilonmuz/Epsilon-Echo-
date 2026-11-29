// Opens the built Echo Lab in headless Chrome, exercises every tab, and fails on any page error.
import puppeteer from 'puppeteer-core';
const url = process.argv[2] || 'http://localhost:8080/';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 1600 });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !document.getElementById('loading'), { timeout: 20000 });
console.log('engine loaded');

// Virtual room auto-runs: give it ~25 s of real time at 8× = enough simulated time
await page.evaluate(() => { const s = document.getElementById('speed'); s.value = 8; s.dispatchEvent(new Event('input')); });
await new Promise((r) => setTimeout(r, 12000));
const room = await page.evaluate(() => ({ nearest: document.getElementById('simNearest').textContent,
  state: document.getElementById('simState').textContent, detail: document.getElementById('simDetail').textContent }));
console.log('virtual room:', JSON.stringify(room));
await page.screenshot({ path: 'lab-room.png' });

// Walk-around: hold "turn right" then "step", make sure the radar keeps running and guidance talks
const press = async (id, ms) => {
  const b = await page.$(id); const box = await b.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await new Promise((r) => setTimeout(r, ms)); await page.mouse.up();
};
await press('#wRight', 1500);
await press('#wFwd', 1200);
await new Promise((r) => setTimeout(r, 1500));
const said = await page.evaluate(() => document.getElementById('simSaid').textContent);
console.log('guidance said:', said);
if (!said || said === '—') errors.push('voice guidance produced no text');

// Test suite tab
await page.click('nav button[data-tab="suite"]');
await page.click('#suiteRun');
await page.waitForFunction(() => /passed/.test(document.getElementById('suiteOut').textContent), { timeout: 180000 });
const suite = await page.evaluate(() => [...document.querySelectorAll('#suiteOut tr')].map((r) => r.innerText.replace(/\s+/g, ' ')).join('\n'));
console.log('suite:\n' + suite);
const summary = await page.evaluate(() => document.getElementById('suiteOut').querySelector('p b').textContent);
console.log(summary);
await page.screenshot({ path: 'lab-suite.png' });

// Live tab: start with Chrome's fake mic (checks the AudioWorklet + mic path wires up)
await page.click('nav button[data-tab="live"]');
await page.click('#liveStart');
await new Promise((r) => setTimeout(r, 4000));
const live = await page.evaluate(() => document.getElementById('liveInfo').textContent + ' | ' + document.getElementById('liveStats').innerText.replace(/\s+/g, ' '));
console.log('live:', live);
// Phone / Retina check: canvases must keep their size (no growth, no per-frame resets = no blinking)
const phone = await browser.newPage();
await phone.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
phone.on('pageerror', (e) => errors.push('phone pageerror: ' + e.message));
await phone.goto(url, { waitUntil: 'networkidle0' });
await phone.waitForFunction(() => !document.getElementById('loading'), { timeout: 20000 });
await new Promise((r) => setTimeout(r, 3000));
const canv = await phone.evaluate(() => new Promise((res) => {
  const cs = [...document.querySelectorAll('canvas')].filter((c) => c.offsetParent);
  const start = cs.map((c) => c.width + 'x' + c.height); let n = 0, resets = 0;
  const tick = () => { cs.forEach((c, i) => { if (c.width + 'x' + c.height !== start[i]) resets++; });
    if (++n < 90) requestAnimationFrame(tick);
    else res({ resets, sizes: cs.map((c) => [c.id, Math.round(c.getBoundingClientRect().height), +(c.dataset.h || c.getAttribute('height'))]) }); };
  requestAnimationFrame(tick); }));
console.log('phone canvases:', JSON.stringify(canv));
if (canv.resets) errors.push(`phone: canvases resized ${canv.resets} times (blinking)`);
for (const [id, shown, want] of canv.sizes) if (Math.abs(shown - want) > 2) errors.push(`phone: ${id} is ${shown}px tall, expected ${want}px`);
await browser.close();

const bad = errors.filter((e) => !/favicon/.test(e));
if (bad.length) { console.error('PAGE ERRORS:\n' + bad.join('\n')); process.exit(1); }
const m = summary.match(/(\d+)\/(\d+)/);
if (!m || m[1] !== m[2]) { console.error('suite not all passing'); process.exit(1); }
if (!/living|person/.test(room.state)) { console.error('virtual room did not detect the default breathing person'); process.exit(1); }
if (!/Running at/.test(live)) { console.error('live sonar did not start'); process.exit(1); }
console.log('BROWSER TEST PASSED');
