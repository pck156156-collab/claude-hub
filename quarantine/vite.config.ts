import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/** public/ 아래 파일 목록 (배포 경로 기준, '/' 구분) */
function publicFiles(dir = 'public'): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split('\\').join('/'));
    }
  };
  try { walk(dir); } catch { /* public 없음 */ }
  return out;
}

/**
 * 오프라인 실행용 서비스 워커를 빌드 때 생성한다.
 * 빌드 결과물(해시 파일 이름) + public 파일을 설치 시 미리 받아 두고, 빌드 내용이 바뀌면 캐시 이름이 바뀌어 이전 캐시를 지운다.
 * 모든 경로는 상대 경로 → GitHub Pages 하위 경로 · Netlify · Vercel · 일반 정적 호스팅 어디서나 동작.
 */
function serviceWorker(): Plugin {
  return {
    name: 'quarantine-service-worker',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = [...Object.keys(bundle), ...publicFiles()].filter((f) => !f.endsWith('.map') && f !== 'sw.js' && !f.startsWith('compare/')).sort(); // compare/ = 비교 영상 페이지 (게임 오프라인 캐시에 넣지 않음)
      const hash = createHash('sha256');
      hash.update(pkg.version);
      for (const f of Object.keys(bundle).sort()) {
        const item = bundle[f];
        hash.update(f);
        if (item.type === 'asset') hash.update(typeof item.source === 'string' ? item.source : Buffer.from(item.source));
        else hash.update(item.code);
      }
      const version = `${pkg.version}-${hash.digest('hex').slice(0, 10)}`;
      const precache = ['./', ...files.map((f) => `./${f}`)];
      const source = readFileSync(new URL('./src/sw-template.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(precache, null, 2));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // 상대 경로: 어느 하위 경로(GitHub Pages /<repo>/ 등)에 올려도 리소스가 로딩된다
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  build: { chunkSizeWarningLimit: 1500 },
  plugins: [serviceWorker()],
});
