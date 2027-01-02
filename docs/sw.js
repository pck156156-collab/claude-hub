/* QUARANTINE 서비스 워커 (빌드 때 vite.config.ts 가 버전 · 파일 목록을 채워 dist/sw.js 로 만든다) */
const VERSION = '1.0.0-71866e3314';
const CACHE = `quarantine-${VERSION}`;
const PRECACHE = [
  "./",
  "./assets/acid_glob-DvnJRFsN.jpg",
  "./assets/acid_pool-DED6LBiR.jpg",
  "./assets/acid_splash-wXYWPy69.jpg",
  "./assets/anims-BtlWcye2.glb",
  "./assets/asphalt_02_diff-DOOceGoz.jpg",
  "./assets/asphalt_02_nor-Dp-fpIdM.jpg",
  "./assets/asphalt_02_rough-TDjYWcgE.jpg",
  "./assets/battle-q7QHOwHz.m4a",
  "./assets/body_fall-gNfGwXq3.mp3",
  "./assets/boss-1vvgixyO.m4a",
  "./assets/boss-BJixdLJn.glb",
  "./assets/boss-anims-DqA0yoZb.glb",
  "./assets/boss-swipe-hf-BTmim57x.glb",
  "./assets/boss_death-Dwr5i-ee.mp3",
  "./assets/boss_roar-ChGHvkuo.mp3",
  "./assets/brick_4_diff-BBN0VTVZ.jpg",
  "./assets/brick_4_nor-B3EgD_Mt.jpg",
  "./assets/brick_4_rough-CliSc612.jpg",
  "./assets/brute-WoYdVWlk.glb",
  "./assets/cap_old-rCff_fpp.glb",
  "./assets/claw-ePhcYj08.jpg",
  "./assets/concrete_pavement_diff-B9XRlDZR.jpg",
  "./assets/concrete_pavement_nor-BmHtV6IU.jpg",
  "./assets/crack-CQkwv8Zy.webp",
  "./assets/decals-CQeUwgbk.webp",
  "./assets/explosion-3jZl6TBB.mp3",
  "./assets/fire-BIQ8om9i.jpg",
  "./assets/flesh_hit-CWQq2HIA.mp3",
  "./assets/fuse-V6ewr8n0.mp3",
  "./assets/gameover-DxAUhLfA.m4a",
  "./assets/groan-DxY5SfP2.mp3",
  "./assets/groan2-BD_H9fIm.mp3",
  "./assets/groan3-DXqm9dXu.mp3",
  "./assets/gun_ar12-CWdr11LV.mp3",
  "./assets/gun_bulldog-DLpbwmTr.mp3",
  "./assets/gun_havoc-DltuRD0F.mp3",
  "./assets/gun_hawk-B0vDxzLt.mp3",
  "./assets/gun_magnum-C_vilayC.mp3",
  "./assets/gun_p9-DtcqqglK.mp3",
  "./assets/gun_titan-C1ULHDCw.mp3",
  "./assets/gun_viper-DaQJG1II.mp3",
  "./assets/guns-vJB3SKhe.glb",
  "./assets/helmet_hard-iHOv3acO.glb",
  "./assets/helmet_nvg-DJOZa_fZ.glb",
  "./assets/helmet_qrf-CqvNiztv.glb",
  "./assets/helmet_tac-BnPzqn-a.glb",
  "./assets/hero-B9n_nGvq.glb",
  "./assets/hero-anims-BFC4H6Uw.glb",
  "./assets/hero-anims-hf-DLh-1h9R.glb",
  "./assets/hero-anims-hf-charge-PIAyi4co.glb",
  "./assets/hero-anims-mx6-2onuz9c_.glb",
  "./assets/hero-hf-DmjkSI8L.glb",
  "./assets/hurt-BlkzTIB3.mp3",
  "./assets/index-BeazlgI1.css",
  "./assets/index-e9xiQHzz.js",
  "./assets/kit_barricade-Bej6DzKb.glb",
  "./assets/kit_beacon-BZz9HwW1.glb",
  "./assets/kit_claymore-BFAqNHJS.glb",
  "./assets/kit_drone-DWSRFpoB.glb",
  "./assets/kit_emp-twN8vYgj.glb",
  "./assets/kit_fire-D8VFvh-u.glb",
  "./assets/kit_rocket-DZbVh3f2.glb",
  "./assets/kit_sentry-CCkbLp7J.glb",
  "./assets/kit_smoke-ZP9Kbg6j.glb",
  "./assets/level_up-BV1D77Ur.mp3",
  "./assets/melee_hit-CqxHQPcM.mp3",
  "./assets/men-DmBWcH7h.glb",
  "./assets/menu-Dn8CJF2y.m4a",
  "./assets/pack_hiking-c2fBmJU2.glb",
  "./assets/pack_mil-BM70Ar0q.glb",
  "./assets/pack_old-DgOsyDxw.glb",
  "./assets/pack_qrf-B3zxpCJr.glb",
  "./assets/pack_radio-DXah_NEe.glb",
  "./assets/pickup-CkCEKVnY.mp3",
  "./assets/plague-BPj9haE6.glb",
  "./assets/player-anims-Cmu30bmc.glb",
  "./assets/polyart-zombies-DZJQr1in.glb",
  "./assets/prop_ambulance-B8v9-PmY.glb",
  "./assets/prop_barrier-BWue78Y2.glb",
  "./assets/prop_car-BWvYByB7.glb",
  "./assets/prop_container-BpMznOZB.glb",
  "./assets/prop_drum-Bq6v7nEz.glb",
  "./assets/prop_dumpster-p9fmHEdb.glb",
  "./assets/prop_generator-CxtArDBP.glb",
  "./assets/prop_gurney-DEel4fMM.glb",
  "./assets/prop_lamp-DUFlyUvH.glb",
  "./assets/prop_sandbags-0p-d83HC.glb",
  "./assets/reaper-By56W35r.glb",
  "./assets/reload-BzpHV0PM.mp3",
  "./assets/ricochet-BqkNUH3h.mp3",
  "./assets/ring-DAlwDXQM.jpg",
  "./assets/screech-BflKFPg-.mp3",
  "./assets/slash-CeRxvv85.jpg",
  "./assets/smoke-BkD8SnY8.jpg",
  "./assets/spark-BMELnJWx.mp3",
  "./assets/spit-CufUA95s.mp3",
  "./assets/spit_charge-DkYdVI59.mp3",
  "./assets/stinger-CDQiWxTI.mp3",
  "./assets/swing-DI2f3iVu.mp3",
  "./assets/tac_adrenaline-Df5dAOmT.webp",
  "./assets/tac_airstrike-ARuL2tIF.webp",
  "./assets/tac_barricade-p9RdHqxN.webp",
  "./assets/tac_claymore-ChkpZ69P.webp",
  "./assets/tac_decoy-qzQsj065.webp",
  "./assets/tac_drone-Ba5ZN5_g.webp",
  "./assets/tac_emp-DVlc4YMj.webp",
  "./assets/tac_flamer-DyGkHH7s.webp",
  "./assets/tac_incendiary-9OnqCKso.webp",
  "./assets/tac_medkit-BrcmUcFW.webp",
  "./assets/tac_sentry-BPQSSQtK.webp",
  "./assets/tac_shield-Dd5CYD4M.webp",
  "./assets/tac_smoke-j7JNhzDW.webp",
  "./assets/tank_step-BehV170b.mp3",
  "./assets/thud-fya8SSTk.mp3",
  "./assets/vest_heavy-71OoRBCQ.glb",
  "./assets/vest_light-CSwuF73h.glb",
  "./assets/vest_plate-U6j5CBTh.glb",
  "./assets/vest_police-C0I0cPQO.glb",
  "./assets/vest_qrf-D0ey2ls0.glb",
  "./assets/weapon_switch-BZzIAbyI.mp3",
  "./assets/web-Caw8oJHP.js",
  "./assets/web-DEm7595j.js",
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
