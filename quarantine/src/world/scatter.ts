import * as THREE from 'three';
import type { World } from './World';
import { noiseDecal, setTextureSinkPush } from './textures';

/** 비주얼 개편 2단계: 잡음 모양 데칼 (?decal=old 로 예전 둥근 얼룩) */
export const DECAL_OLD = typeof location !== 'undefined' && /[?&]decal=old\b/.test(location.search);

/**
 * 바닥 디테일 (판정 · 충돌 없음, 장식 구역에 넣어 품질별 표시 거리 · 낮음 품질에서 숨김):
 * - 흩어진 쓰레기: 신문지 · 종이 · 골판지 · 깡통 · 병 · 비닐
 * - 자갈 · 낙엽 무리
 * - 벽 · 장애물 가장자리: 잡초 · 벽돌 조각 · 자갈 (가장자리에 더 많이)
 * - 물웅덩이 · 기름 자국 데칼
 * 작은 것들이라 그림자를 드리우지 않음 (받기만)
 */
export interface ScatterOptions {
  /** 흩어진 쓰레기 수 */
  litter: number;
  /** 가장자리 잡초 · 잔해 시도 수 */
  edge: number;
  /** 자갈 · 낙엽 무리 수 */
  clusters: number;
  puddles: number;
  oil: number;
  /** 넓은 때 · 흙먼지 얼룩 수 (바닥이 한 가지 색으로 밋밋하지 않게) */
  grime?: number;
  /** 빈 바닥 갈라진 틈 잡초 수 */
  crackWeeds?: number;
  /** 잡초 색 (도시 · 병원 = 초록 섞임, 공장 = 마른 풀 위주) */
  dryWeeds?: boolean;
}

const _geo: Record<string, THREE.BufferGeometry> = {};
function geo(): Record<string, THREE.BufferGeometry> {
  if (_geo.paper) return _geo;
  _geo.paper = crumple(new THREE.PlaneGeometry(1, 1, 3, 3).rotateX(-Math.PI / 2), 0.05, 11);
  _geo.flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  _geo.box = new THREE.BoxGeometry(1, 1, 1);
  _geo.can = new THREE.CylinderGeometry(0.033, 0.033, 0.12, 8).rotateZ(Math.PI / 2);
  _geo.bottle = bottleGeometry();
  _geo.pebble = new THREE.DodecahedronGeometry(0.5, 0);
  _geo.weed = weedGeometry(7, 1);
  _geo.weedTall = weedGeometry(5, 2);
  _geo.leaf = new THREE.CircleGeometry(0.5, 5).rotateX(-Math.PI / 2);
  _geo.bag = crumple(new THREE.DodecahedronGeometry(0.5, 1), 0.12, 5);
  return _geo;
}

/** 정점을 조금씩 흔들어 구겨진 모양으로 */
function crumple(g: THREE.BufferGeometry, amt: number, seed: number): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const h = Math.sin((i + 1) * 12.9898 * seed) * 43758.5453;
    const r = h - Math.floor(h);
    p.setY(i, p.getY(i) + (r - 0.3) * amt);
  }
  g.computeVertexNormals();
  return g;
}

/** 병: 몸통 + 목 (옆으로 누움, 길이 방향 = X) */
function bottleGeometry(): THREE.BufferGeometry {
  const pts = [[0, 0], [0.038, 0], [0.04, 0.02], [0.04, 0.15], [0.016, 0.2], [0.014, 0.26], [0, 0.26]].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(pts, 8).rotateZ(Math.PI / 2).translate(0.13, 0.04, 0);
}

/** 잡초 한 포기: 가운데서 바깥으로 휘어 나간 좁은 잎 (양면). tall: 키 큰 줄기 섞음 */
function weedGeometry(blades: number, tall: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], nor: number[] = [];
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + Math.sin(i * 7.1) * 0.5;
    const h = (0.55 + ((i * 37) % 10) / 22) * (tall > 1 && i % 2 === 0 ? 1.8 : 1);
    const lean = 0.35 + ((i * 13) % 7) / 14;
    const w = 0.07;
    const cx = Math.cos(a), cz = Math.sin(a);
    // 잎 한 장 = 아래 넓고 위 뾰족한 두 마디 (휘어짐)
    const px = -cz * w, pz = cx * w;
    const mid = [cx * lean * 0.35 * h, h * 0.55, cz * lean * 0.35 * h];
    const tip = [cx * lean * h, h, cz * lean * h];
    const quad = [
      [px, 0, pz], [-px, 0, -pz], [mid[0] + px * 0.6, mid[1], mid[2] + pz * 0.6],
      [-px, 0, -pz], [mid[0] - px * 0.6, mid[1], mid[2] - pz * 0.6], [mid[0] + px * 0.6, mid[1], mid[2] + pz * 0.6],
      [mid[0] + px * 0.6, mid[1], mid[2] + pz * 0.6], [mid[0] - px * 0.6, mid[1], mid[2] - pz * 0.6], tip,
    ];
    for (const v of quad) { pos.push(v[0], v[1], v[2]); uv.push(0.5, v[1] / h); nor.push(0, 1, 0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** 신문지 · 종이: 글줄 무늬 */
function paperTexture(kind: 'news' | 'paper'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  x.fillStyle = kind === 'news' ? '#b9b4a6' : '#d6d2c6';
  x.fillRect(0, 0, 64, 64);
  x.fillStyle = 'rgba(40,40,40,0.45)';
  if (kind === 'news') {
    x.fillRect(5, 5, 54, 9);
    for (let r = 0; r < 8; r++) for (let col = 0; col < 2; col++) x.fillRect(5 + col * 28, 19 + r * 5, 24, 2);
  } else for (let r = 0; r < 9; r++) x.fillRect(8, 10 + r * 5, 40 + ((r * 17) % 9), 1);
  // 얼룩 · 때
  const g = x.createRadialGradient(40, 44, 2, 40, 44, 30);
  g.addColorStop(0, 'rgba(70,55,30,0.35)'); g.addColorStop(1, 'rgba(70,55,30,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  setTextureSinkPush(t);
  return t;
}

/** 물웅덩이 · 기름 자국: 가장자리가 불규칙한 얼룩 (알파) */
function puddleTexture(oil: boolean, seed: number): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d')!;
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const col = oil ? [14, 13, 16] : [48, 52, 56];
  for (let i = 0; i < 12; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 26;
    const cx = S / 2 + Math.cos(a) * d, cy = S / 2 + Math.sin(a) * d * 0.7, r = 14 + rnd() * 26;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(${col},${oil ? 0.4 : 0.32})`);
    g.addColorStop(0.75, `rgba(${col},${oil ? 0.34 : 0.28})`);
    g.addColorStop(1, `rgba(${col},0)`);
    x.fillStyle = g;
    x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
  }
  if (oil) {
    // 기름 무지개 빛 (아주 약하게)
    const g = x.createLinearGradient(30, 30, 100, 100);
    g.addColorStop(0, 'rgba(90,40,120,0.12)'); g.addColorStop(0.5, 'rgba(30,110,90,0.12)'); g.addColorStop(1, 'rgba(120,90,30,0.12)');
    x.globalCompositeOperation = 'source-atop'; x.fillStyle = g; x.fillRect(0, 0, S, S);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  setTextureSinkPush(t);
  return t;
}

/** 넓은 때 얼룩: 아주 옅고 부드러운 반점 여러 개 */
function grimeTexture(seed: number, col: number[]): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d')!;
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 38;
    const cx = S / 2 + Math.cos(a) * d, cy = S / 2 + Math.sin(a) * d, r = 8 + rnd() * 26;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    const al = 0.09 + rnd() * 0.16;
    g.addColorStop(0, `rgba(${col},${al})`); g.addColorStop(1, `rgba(${col},0)`);
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
  }
  // 바깥은 완전히 투명하게 (사각형 경계가 보이지 않게)
  x.globalCompositeOperation = 'destination-in';
  const m = x.createRadialGradient(S / 2, S / 2, S * 0.25, S / 2, S / 2, S / 2);
  m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = m; x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  setTextureSinkPush(t);
  return t;
}

export function groundScatter(w: World, o: ScatterOptions): void {
  const G = geo();
  const r = w.rng;
  const half = w.def.size / 2 - 3;
  const std = (color: number, rough = 0.9, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });
  const M = {
    news: std(0x8f8a80, 0.95, { map: paperTexture('news'), side: THREE.DoubleSide }),
    paper: std(0x9c978c, 0.95, { map: paperTexture('paper'), side: THREE.DoubleSide }),
    cardboard: std(0x8a6a44, 1),
    cans: [std(0xa8231d, 0.4, { metalness: 0.6 }), std(0xb8bcc0, 0.35, { metalness: 0.8 }), std(0x1f4f9a, 0.4, { metalness: 0.6 })],
    glass: [std(0x3d2410, 0.15, { metalness: 0.1 }), std(0x1f4a24, 0.15, { metalness: 0.1 })],
    bag: std(0x1c1d20, 0.3),
    pebble: [std(0x77736c, 0.95), std(0x5c5953, 0.95), std(0x8d877c, 0.95)],
    brick: [std(0x7a3e2c, 0.9), std(0x8c5238, 0.9)],
    weeds: (o.dryWeeds ? [0x6f6a3a, 0x7d6a3e, 0x55602f] : [0x4c6a2a, 0x5f7a32, 0x7a7038, 0x3f5a26]).map((c) => std(c, 0.85, { side: THREE.DoubleSide })),
    leaves: [std(0x6a4422, 0.9, { side: THREE.DoubleSide }), std(0x8a5a26, 0.9, { side: THREE.DoubleSide }), std(0x4a3a20, 0.9, { side: THREE.DoubleSide })],
  };
  const decal = (map: THREE.Texture, rough: number, metal = 0) => new THREE.MeshStandardMaterial({
    map, transparent: true, depthWrite: false, roughness: rough, metalness: metal,
    polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
  });
  const puddleMats = DECAL_OLD ? [decal(puddleTexture(false, 7), 0.08), decal(puddleTexture(false, 19), 0.08)]
    : [decal(noiseDecal('puddle', 7, 256), 0.04), decal(noiseDecal('puddle', 19, 256), 0.04), decal(noiseDecal('puddle', 43, 256), 0.04)];
  const oilMat = DECAL_OLD ? decal(puddleTexture(true, 31), 0.2) : decal(noiseDecal('oil', 31), 0.25);
  const noCast = { cast: false };
  const free = (x: number, z: number, rad: number) => !w.isReserved(x, z, 0.5) && !w.collision.overlapsCircle(x, z, rad);
  const pick = <T>(a: T[]) => a[r.int(0, a.length - 1)];

  // 1. 흩어진 쓰레기
  for (let i = 0; i < o.litter; i++) {
    const x = r.range(-half, half), z = r.range(-half, half);
    if (!free(x, z, 0.3)) continue;
    const B = w.decorBatch(x, z);
    const k = r.next(), ry = r.range(0, Math.PI * 2);
    if (k < 0.3) { const s = r.range(0.28, 0.5); B.add(G.paper, r.chance(0.5) ? M.news : M.paper, x, 0.015, z, r.range(-0.08, 0.08), ry, r.range(-0.08, 0.08), s, 1, s * 1.3, noCast); }
    else if (k < 0.42) B.add(G.box, M.cardboard, x, 0.012, z, 0, ry, r.range(-0.04, 0.04), r.range(0.4, 0.7), 0.015, r.range(0.3, 0.55), noCast);
    else if (k < 0.62) B.add(G.can, pick(M.cans), x, 0.033, z, 0, ry, 0, 1, 1, 1, noCast);
    else if (k < 0.74) B.add(G.bottle, pick(M.glass), x, 0, z, 0, ry, 0, 1, 1, 1, noCast);
    else if (k < 0.84) B.add(G.bag, M.bag, x, 0.08, z, r.range(0, 3), ry, 0, r.range(0.3, 0.45), r.range(0.18, 0.26), r.range(0.3, 0.4), noCast);
    else {
      // 종이 몇 장 흩어짐
      for (let j = 0; j < 3; j++) { const s = r.range(0.2, 0.35); B.add(G.paper, M.paper, x + r.range(-0.6, 0.6), 0.016 + j * 0.002, z + r.range(-0.6, 0.6), 0, r.range(0, 6.28), 0, s, 1, s * 1.3, noCast); }
    }
  }

  // 2. 가장자리 (벽 · 건물 · 장애물 옆): 잡초 · 벽돌 조각 · 자갈 · 낙엽이 몰림
  for (let i = 0; i < o.edge; i++) {
    const x = r.range(-half, half), z = r.range(-half, half);
    if (w.isReserved(x, z, 0.5) || w.collision.overlapsCircle(x, z, 0.35) || !w.collision.overlapsCircle(x, z, 1.4)) continue;
    const B = w.decorBatch(x, z);
    const k = r.next();
    if (k < 0.5) {
      const n = r.int(1, 3);
      for (let j = 0; j < n; j++) {
        const s = r.range(0.25, 0.55);
        B.add(r.chance(0.3) ? G.weedTall : G.weed, pick(M.weeds), x + r.range(-0.3, 0.3), 0, z + r.range(-0.3, 0.3), 0, r.range(0, 6.28), 0, s, s * r.range(0.8, 1.3), s, noCast);
      }
    } else if (k < 0.72) {
      for (let j = 0; j < r.int(2, 5); j++) B.add(G.box, pick(M.brick), x + r.range(-0.4, 0.4), 0.03, z + r.range(-0.4, 0.4), r.range(-0.3, 0.3), r.range(0, 6.28), r.range(-0.3, 0.3), r.range(0.1, 0.22), 0.06, r.range(0.07, 0.11), noCast);
    } else if (k < 0.88) {
      for (let j = 0; j < r.int(4, 9); j++) { const s = r.range(0.04, 0.11); B.add(G.pebble, pick(M.pebble), x + r.range(-0.5, 0.5), s * 0.3, z + r.range(-0.5, 0.5), r.range(0, 3), r.range(0, 3), 0, s, s * 0.7, s, noCast); }
    } else {
      for (let j = 0; j < r.int(5, 10); j++) { const s = r.range(0.07, 0.13); B.add(G.leaf, pick(M.leaves), x + r.range(-0.6, 0.6), 0.012 + j * 0.001, z + r.range(-0.6, 0.6), r.range(-0.2, 0.2), r.range(0, 6.28), 0, s, 1, s * 1.5, noCast); }
    }
  }

  // 3. 넓은 바닥 위 자갈 · 낙엽 무리 (빈 바닥이 밋밋하지 않게)
  for (let i = 0; i < o.clusters; i++) {
    const x = r.range(-half, half), z = r.range(-half, half);
    if (!free(x, z, 0.5)) continue;
    const B = w.decorBatch(x, z);
    if (r.chance(0.55)) {
      for (let j = 0; j < r.int(5, 12); j++) { const s = r.range(0.03, 0.08); B.add(G.pebble, pick(M.pebble), x + r.range(-0.8, 0.8), s * 0.3, z + r.range(-0.8, 0.8), r.range(0, 3), r.range(0, 3), 0, s, s * 0.7, s, noCast); }
    } else {
      for (let j = 0; j < r.int(4, 9); j++) { const s = r.range(0.06, 0.12); B.add(G.leaf, pick(M.leaves), x + r.range(-0.9, 0.9), 0.012 + j * 0.001, z + r.range(-0.9, 0.9), 0, r.range(0, 6.28), 0, s, 1, s * 1.5, noCast); }
    }
  }

  // 4. 넓은 때 · 흙먼지 얼룩 (크고 옅게): 바닥 색에 얼룩덜룩한 변화
  const grimeMats = (DECAL_OLD ? [grimeTexture(5, [58, 48, 34]), grimeTexture(23, [30, 30, 28]), grimeTexture(41, [72, 64, 50])]
    : [noiseDecal('grime', 5), noiseDecal('grime', 23), noiseDecal('grime', 41)]).map((t) => decal(t, 1));
  for (let i = 0; i < (o.grime ?? 0); i++) {
    const x = r.range(-half, half), z = r.range(-half, half);
    if (w.isReserved(x, z, 0)) continue;
    const s = r.range(3.5, 8);
    w.decorBatch(x, z).add(G.flat, pick(grimeMats), x, 0.009, z, 0, r.range(0, 6.28), 0, s, 1, s * r.range(0.6, 1), noCast);
  }
  // 5. 빈 바닥 틈새 잡초 (작고 드문드문)
  for (let i = 0; i < (o.crackWeeds ?? 0); i++) {
    const x = r.range(-half, half), z = r.range(-half, half);
    if (!free(x, z, 0.3)) continue;
    const s = r.range(0.16, 0.32);
    w.decorBatch(x, z).add(G.weed, pick(M.weeds), x, 0, z, 0, r.range(0, 6.28), 0, s, s, s, noCast);
  }

  // 6. 물웅덩이 · 기름 자국
  for (let i = 0; i < o.puddles + o.oil; i++) {
    const x = r.range(-half, half), z = r.range(-half, half);
    if (!free(x, z, 1.2)) continue;
    const oil = i >= o.puddles;
    const s = oil ? r.range(1.0, 2.2) : r.range(2.2, 4.5);
    w.decorBatch(x, z).add(G.flat, oil ? oilMat : pick(puddleMats), x, 0.011, z, 0, r.range(0, 6.28), 0, s, 1, s * r.range(0.6, 1), noCast);
  }
}
