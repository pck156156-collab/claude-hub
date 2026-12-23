// Polyart 좀비 FBX → GLB (브라우저의 three FBXLoader 로 변환)
// 사용: node scripts/polyart/convert.mjs <작업 폴더(z.fbx · tex.png · three 링크 · convert.html 복사)> <포트> <출력 GLB>
// 출력은 gltf-transform weld · quantize 로 줄여서 src/assets/models/polyart-zombies.glb 로
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const [, , , port, out] = process.argv;
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await (await b.newContext()).newPage();
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto(`http://localhost:${port}/convert.html`);
await p.waitForFunction(() => window.result, null, { timeout: 180000 });
console.log(JSON.stringify(await p.evaluate(() => window.log)));
writeFileSync(out, Buffer.from(await p.evaluate(() => window.result), 'base64'));
await b.close();
