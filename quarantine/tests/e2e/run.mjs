// 브라우저 통합 테스트 실행기 (Playwright + Chromium 필요: npm i -D playwright && npx playwright install chromium)
//   npm run test:e2e            → 10단계 통합 검증 (smoke.cjs)
//   npm run test:e2e -- --full  → + 4 ~ 9.5단계 회귀 스위트 전체 (수십 분)
//   npm run test:e2e -- --suites=6,95  → smoke + 지정한 회귀 스위트만
// 1) dist 가 없으면 빌드 2) 단일 HTML(file://) 생성 3) vite preview(http://) 실행 (PWA · 서비스 워커 검증용) 4) 스위트 실행
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const full = process.argv.includes('--full');
const pick = process.argv.find((a) => a.startsWith('--suites='))?.slice(9).split(',').filter(Boolean);
const suites = pick ?? (full ? ['4', '5', '6', '7', '8', '9', '95', '95b'] : []);
const out = join(root, 'test-results');
mkdirSync(out, { recursive: true });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

if (!existsSync(join(root, 'dist', 'index.html'))) {
  if (spawnSync(npm, ['run', 'build'], { cwd: root, stdio: 'inherit' }).status !== 0) process.exit(1);
}
const single = join(root, 'dist-single', 'quarantine.html');
if (spawnSync(process.execPath, [join(root, 'scripts', 'build-single.mjs'), single], { cwd: root, stdio: 'inherit' }).status !== 0) process.exit(1);
const fileUrl = pathToFileURL(single).href;

const port = 4199;
const server = spawn(npm, ['exec', '--', 'vite', 'preview', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', detached: process.platform !== 'win32' });
const httpUrl = `http://localhost:${port}/`;
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(httpUrl)).ok) break; } catch { /* 아직 시작 전 */ }
  await new Promise((r) => setTimeout(r, 250));
}

function run(script, args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [script, ...args], { cwd: out, stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';
    p.stdout.on('data', (d) => { process.stdout.write(d); text += d; });
    p.on('close', (code) => resolve({ code, fails: (text.match(/^FAIL \[/gm) ?? []).length, passes: (text.match(/^PASS \[/gm) ?? []).length }));
  });
}

const summary = [];
try {
  const s = await run(join(root, 'tests', 'e2e', 'smoke.cjs'), [fileUrl, httpUrl, out]);
  summary.push(['smoke (10단계)', s]);
  for (const st of suites) {
    const r = await run(join(root, 'tests', 'e2e', 'suites', `stage${st}.cjs`), [fileUrl, out]);
    summary.push([`stage${st}`, r]);
  }
} finally {
  // npm 아래의 vite 까지 함께 종료 (npm 만 끄면 vite 가 남아 다음 실행이 옛 서버에 붙는다)
  try { if (process.platform !== 'win32') process.kill(-server.pid); else server.kill(); } catch { server.kill(); }
}
console.log('\n== 요약');
let failed = 0;
for (const [name, r] of summary) {
  const bad = r.fails > 0 || (r.code !== 0 && r.code !== null);
  if (bad) failed++;
  console.log(`${bad ? '✗' : '✓'} ${name}: 통과 ${r.passes} · 실패 ${r.fails}${r.code ? ` (종료 코드 ${r.code})` : ''}`);
}
process.exit(failed ? 1 : 0);
