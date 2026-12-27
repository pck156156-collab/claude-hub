/* QUARANTINE 서비스 워커 (빌드 때 vite.config.ts 가 버전 · 파일 목록을 채워 dist/sw.js 로 만든다) */
const VERSION = '1.0.0-749b2a2c52';
const CACHE = `quarantine-${VERSION}`;
const PRECACHE = [
  "./",
  "./assets/anims-BTz72aAa.glb",
  "./assets/asphalt_02_diff-DOOceGoz.jpg",
  "./assets/asphalt_02_nor-Dp-fpIdM.jpg",
  "./assets/asphalt_02_rough-TDjYWcgE.jpg",
  "./assets/battle-q7QHOwHz.m4a",
  "./assets/boss-1vvgixyO.m4a",
  "./assets/boss-BJixdLJn.glb",
  "./assets/boss-anims-DqA0yoZb.glb",
  "./assets/boss-swipe-hf-BTmim57x.glb",
  "./assets/boss_death-Dwr5i-ee.mp3",
  "./assets/boss_roar-ChGHvkuo.mp3",
  "./assets/brick_4_diff-BBN0VTVZ.jpg",
  "./assets/brick_4_nor-B3EgD_Mt.jpg",
  "./assets/brick_4_rough-CliSc612.jpg",
  "./assets/concrete_pavement_diff-B9XRlDZR.jpg",
  "./assets/concrete_pavement_nor-BmHtV6IU.jpg",
  "./assets/explosion-3jZl6TBB.mp3",
  "./assets/gameover-DxAUhLfA.m4a",
  "./assets/groan-DxY5SfP2.mp3",
  "./assets/gun_ar12-CWdr11LV.mp3",
  "./assets/gun_bulldog-DLpbwmTr.mp3",
  "./assets/gun_havoc-DltuRD0F.mp3",
  "./assets/gun_hawk-B0vDxzLt.mp3",
  "./assets/gun_magnum-C_vilayC.mp3",
  "./assets/gun_p9-DtcqqglK.mp3",
  "./assets/gun_titan-C1ULHDCw.mp3",
  "./assets/gun_viper-DaQJG1II.mp3",
  "./assets/guns-vJB3SKhe.glb",
  "./assets/hero-B9n_nGvq.glb",
  "./assets/hero-anims-BFC4H6Uw.glb",
  "./assets/index-RxJYCv-s.css",
  "./assets/index-l8DAAs7U.js",
  "./assets/melee_hit-CqxHQPcM.mp3",
  "./assets/men-DmBWcH7h.glb",
  "./assets/menu-Dn8CJF2y.m4a",
  "./assets/plague-BPj9haE6.glb",
  "./assets/player-anims-Cmu30bmc.glb",
  "./assets/polyart-zombies-DZJQr1in.glb",
  "./assets/reaper-By56W35r.glb",
  "./assets/reload-BzpHV0PM.mp3",
  "./assets/screech-BflKFPg-.mp3",
  "./assets/web-B4fQzIsU.js",
  "./assets/web-T6xsq4ja.js",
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
