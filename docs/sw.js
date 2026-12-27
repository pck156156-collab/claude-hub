/* QUARANTINE 서비스 워커 (빌드 때 vite.config.ts 가 버전 · 파일 목록을 채워 dist/sw.js 로 만든다) */
const VERSION = '1.0.0-790b037364';
const CACHE = `quarantine-${VERSION}`;
const PRECACHE = [
  "./",
  "./assets/asphalt_02_diff-DOOceGoz.jpg",
  "./assets/asphalt_02_nor-Dp-fpIdM.jpg",
  "./assets/asphalt_02_rough-TDjYWcgE.jpg",
  "./assets/boss-BJixdLJn.glb",
  "./assets/boss-anims-DqA0yoZb.glb",
  "./assets/boss-swipe-hf-BTmim57x.glb",
  "./assets/brick_4_diff-BBN0VTVZ.jpg",
  "./assets/brick_4_nor-B3EgD_Mt.jpg",
  "./assets/brick_4_rough-CliSc612.jpg",
  "./assets/concrete_pavement_diff-B9XRlDZR.jpg",
  "./assets/concrete_pavement_nor-BmHtV6IU.jpg",
  "./assets/guns-BCyjHEx9.glb",
  "./assets/hero-B9n_nGvq.glb",
  "./assets/hero-anims-BFC4H6Uw.glb",
  "./assets/index-C1bVh2Nm.css",
  "./assets/index-DFomUb34.js",
  "./assets/men-DmBWcH7h.glb",
  "./assets/player-anims-Cmu30bmc.glb",
  "./assets/polyart-zombies-DZJQr1in.glb",
  "./assets/web-CH2jIC9A.js",
  "./assets/web-vfDtkcsY.js",
  "./assets/zombie-DuwIH2DJ.glb",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/icon.svg",
  "./manifest.webmanifest"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('quarantine-') || k.startsWith('dead-zone-')) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // 페이지: 네트워크 우선 (새 버전 반영), 오프라인이면 캐시한 index.html
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./', { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))),
    );
    return;
  }
  // 리소스: 캐시 우선 (파일 이름에 해시가 있어 내용이 바뀌면 이름도 바뀜), 없으면 받아서 저장
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    })),
  );
});
