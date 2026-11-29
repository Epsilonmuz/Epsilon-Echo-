// Runs the published WebAssembly engine headless before the lab deploys. Fails the build on regressions.
import { pathToFileURL } from 'node:url';
const { default: EchoModule } = await import(pathToFileURL(process.cwd() + '/web/echo.js').href);
const M = await EchoModule();
const p = M._malloc(4096), o = M._malloc(256);
const cases = [
  { name: 'person 1.0 m', kind: 1, bpm: 15, amp: 4, want: (s) => s[4] === 5 && Math.abs(s[7] - 15) < 2.5 },
  { name: 'pillow 1.0 m', kind: 2, bpm: 15, amp: 0, want: (s) => s[4] !== 5 },
  { name: 'empty room', kind: 0, bpm: 15, amp: 0, want: (s) => s[4] !== 5, range: 2.2 },
  { name: 'fan 1.0 m', kind: 3, bpm: 18, amp: 3, want: (s) => s[4] !== 5 },
];
let fail = 0;
for (const c of cases) {
  M._echo_create(48000, 18000, 22000, 0.25); M._echo_set_alive(1); M._echo_set_motion(0, 0);
  M._room_create(c.kind, 1.0, c.bpm, c.amp, 0.012, 2.2, 0.0005, 7);
  for (let i = 0; i < 1400; i++) { M._room_generate(p, 1024); M._echo_process(p, 1024); }
  M._echo_get(o);
  const s = Array.from(M.HEAPF64.subarray(o >> 3, (o >> 3) + 20));
  const ok = c.want(s) && Math.abs(s[2] - (c.range ?? 1.0)) < 0.1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.name}: nearest=${s[2].toFixed(3)} m state=${s[4]} rate=${s[7].toFixed(1)}/min`);
  if (!ok) fail++;
}
process.exit(fail ? 1 : 0);
