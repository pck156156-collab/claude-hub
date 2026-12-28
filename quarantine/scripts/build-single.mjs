// dist/ 빌드 결과를 단일 HTML 파일 하나로 합친다 (JS · CSS · 아이콘 인라인).
// 서버 없이 파일만으로 실행하거나 공유할 때 사용. 서비스 워커(PWA)는 http(s) 배포에서만 동작하므로 이 파일에서는 뺀다.
// 사용: npm run build:single  →  dist-single/quarantine.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const out = process.argv[2] ?? join(root, 'dist-single', 'quarantine.html');
let html = readFileSync(join(dist, 'index.html'), 'utf8');
const file = (p) => join(dist, p.replace(/^\.?\//, ''));

// 3D 모델(.glb)은 JS 안의 상대 경로 참조를 data: URL 로 바꿔 넣는다
const inlineModels = (js) => js.replace(/new URL\("([^"]+\.glb)",\s*import\.meta\.url\)\.href/g, (_, name) =>
  JSON.stringify(`data:model/gltf-binary;base64,${readFileSync(join(dist, 'assets', name)).toString('base64')}`));
// 사진 재질(.jpg, 그래픽 개편)도 같은 방식으로 data URL 로
const inlineImages = (js) => js.replace(/new URL\("([^"]+\.(jpg|webp))",\s*import\.meta\.url\)\.href/g, (_, name, ext) =>
  JSON.stringify(`data:image/${ext === 'webp' ? 'webp' : 'jpeg'};base64,${readFileSync(join(dist, 'assets', name)).toString('base64')}`));
// 배경음악(.m4a) · 효과음(.mp3)도 data URL 로
const inlineAudio = (js) => js.replace(/new URL\("([^"]+\.(m4a|mp3))",\s*import\.meta\.url\)\.href/g, (_, name, ext) =>
  JSON.stringify(`data:audio/${ext === 'mp3' ? 'mpeg' : 'mp4'};base64,${readFileSync(join(dist, 'assets', name)).toString('base64')}`));
html = html.replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/g, (_, src) =>
  `<script type="module">${inlineAudio(inlineImages(inlineModels(readFileSync(file(src), 'utf8')))).replace(/<\/script/g, '<\\/script')}</script>`);
html = html.replace(/<link rel="stylesheet" crossorigin href="([^"]+)">/g, (_, href) => `<style>${readFileSync(file(href), 'utf8')}</style>`);
// 매니페스트 · PNG 아이콘 링크 제거 (외부 파일), SVG 아이콘은 data URI 로
html = html.replace(/\s*<link rel="manifest"[^>]*>/, '').replace(/\s*<link rel="(?:apple-touch-icon|icon)" type="image\/png"[^>]*>/g, '').replace(/\s*<link rel="apple-touch-icon"[^>]*>/g, '');
html = html.replace(/<link rel="icon" type="image\/svg\+xml" href="([^"]+)"/, (_, href) =>
  `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${readFileSync(file(href)).toString('base64')}"`);
// (4차 보스 에셋 칸: import.meta.glob 의 키 "../assets/models/boss4/<이름>.glb" 는 파일 이름일 뿐 참조가 아님)
if (/\.glb"/.test(html.replace(/data:model[^"]*/g, '').replace(/"\.\.\/assets\/models\/(boss4|gear|props|kit)\/[a-z0-9_-]+\.glb"/g, ''))) throw new Error('인라인되지 않은 모델 참조가 남아 있습니다');
if (/\.(m4a|mp3)"/.test(html.replace(/data:audio[^"]*/g, '').replace(/"\.\.\/assets\/(audio|sfx)\/[a-z0-9_-]+\.(m4a|mp3)"/g, ''))) throw new Error('인라인되지 않은 소리 참조가 남아 있습니다');
if (/\.(jpg|webp)"/.test(html.replace(/data:image[^"]*/g, '').replace(/"\.\.\/assets\/icons\/[a-z0-9_-]+\.webp"/g, ''))) throw new Error('인라인되지 않은 이미지 참조가 남아 있습니다');
if (/(?:src|href)="\.\/(?:assets|icons)\//.test(html)) throw new Error('인라인되지 않은 리소스 참조가 남아 있습니다');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`${out} ${Math.round(html.length / 1024)} KB`);
