import * as THREE from 'three';
import { WORLD_CONFIG } from '../../config/GameConfig';
import { Random } from '../../core/random';
import { decalTexture, noiseDecal, rustTexture } from '../textures';
import { DECAL_OLD } from '../scatter';
import { pbrMaterial } from '../pbrTextures';
import type { World } from '../World';
import type { Surface } from '../Collision';

/**
 * 새 맵(공장 · 병원)이 함께 쓰는 만들기 도구. 모두 World 의 묶음(batch) · 충돌 · 카메라 가림 목록에 등록한다.
 */

const box = new THREE.BoxGeometry(1, 1, 1);

/** 바닥 (160×160, 맵 밖까지 이어져 가장자리가 보이지 않게) */
export function ground(w: World, kind: 'concrete' | 'asphalt', color: number, repeat = 20): void {
  // CC0 사진 재질 (콘크리트 블록 · 아스팔트). repeat 는 예전 절차적 텍스처 기준이라 사진 크기에 맞게 2배
  const r = repeat * 2;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(160, 160).rotateX(-Math.PI / 2), pbrMaterial(kind === 'concrete' ? 'pavement' : 'asphalt', r, r, { roughness: 1, color }));
  m.receiveShadow = true;
  m.name = 'ground';
  w.root.add(m);
}

/** 바닥에 칠한 선 · 면 (충돌 없음) */
export function paint(w: World, mat: THREE.Material, x: number, z: number, sx: number, sz: number, ry = 0): void {
  w.batch.add(PAINT, mat, x, 0.008, z, 0, ry, 0, sx, 1, sz, { cast: false });
}
const PAINT = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

export function paintMaterial(color: number, offset = -3): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
  m.userData.paint = true;
  return m;
}

/** 외곽 벽 (실제 이동 제한은 CollisionWorld.bound) */
export function perimeter(w: World, mat: THREE.Material, height: number, post?: THREE.Material): void {
  const half = w.def.size / 2;
  const t = WORLD_CONFIG.boundaryThickness;
  const seg = 4;
  for (let side = 0; side < 4; side++) {
    for (let a = -half; a < half; a += seg) {
      const c = a + seg / 2;
      const h = height + w.rng.range(-0.2, 0.15);
      const [x, z, sx, sz] = side === 0 ? [c, -half + t / 2, seg - 0.05, t] : side === 1 ? [c, half - t / 2, seg - 0.05, t]
        : side === 2 ? [-half + t / 2, c, t, seg - 0.05] : [half - t / 2, c, t, seg - 0.05];
      w.batch.add(box, mat, x, h / 2, z, 0, 0, 0, sx, h, sz);
      if (post) w.batch.add(box, post, x, h + 0.05, z, 0, 0, 0, side < 2 ? 0.2 : t + 0.1, 0.1, side < 2 ? t + 0.1 : 0.2, { cast: false });
    }
  }
}

/** 충돌이 있는 상자 (회전 가능) */
export function solid(w: World, mat: THREE.Material, x: number, z: number, sx: number, h: number, sz: number, ry = 0, y = 0, surface?: Surface): void {
  w.batch.add(box, mat, x, y + h / 2, z, 0, ry, 0, sx, h, sz);
  const c = w.collision.addBox(x, z, sx, sz, ry, y + h);
  if (surface) c.surface = surface;
}

/** 장식 상자 (충돌 없음) */
export function deco(w: World, mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, ry = 0, cast = true): void {
  w.batch.add(box, mat, x, y, z, 0, ry, 0, sx, sy, sz, { cast });
}

/**
 * 높은 구조물: 자기 재질을 가지고 카메라 가림 목록에 등록 → 캐릭터를 가리면 반투명.
 * 여러 상자를 한 구조물로 묶을 때 parts 로 넘긴다.
 */
export function tallStructure(w: World, color: number | THREE.Texture, parts: [number, number, number, number, number, number][], solidParts = true): THREE.MeshStandardMaterial {
  const mat = typeof color === 'number' ? new THREE.MeshStandardMaterial({ color, roughness: 0.85 }) : new THREE.MeshStandardMaterial({ map: color, roughness: 0.85 });
  const min = new THREE.Vector3(Infinity, 0, Infinity);
  const max = new THREE.Vector3(-Infinity, 0, -Infinity);
  for (const [x, y, z, sx, sy, sz] of parts) {
    const mesh = new THREE.Mesh(box, mat);
    mesh.position.set(x, y + sy / 2, z);
    mesh.scale.set(sx, sy, sz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    w.root.add(mesh);
    if (solidParts) w.collision.addBox(x, z, sx, sz, 0, y + sy);
    min.set(Math.min(min.x, x - sx / 2), 0, Math.min(min.z, z - sz / 2));
    max.set(Math.max(max.x, x + sx / 2), Math.max(max.y, y + sy + 0.3), Math.max(max.z, z + sz / 2));
  }
  w.occluders.push({ box: new THREE.Box3(min, max), materials: [mat], opacity: 1 });
  return mat;
}

/** 녹슨 금속 재질 (컨테이너 · 설비) */
export function rustMat(seed: number, base: string, roughness = 0.75): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map: rustTexture(seed, base), roughness, metalness: 0.35 });
}

/** 작업등 · 조명 기둥: 기둥 + 등 머리 + (품질에 따라) 점광원 */
export function lampPost(w: World, x: number, z: number, height: number, on: boolean, headMat: THREE.Material, poleMat: THREE.Material): void {
  // Higgsfield 가로등 모델 (팔 방향은 자리마다 고정된 값)
  const p = w.props.lampModel(x, z, ((x * 7.13 + z * 3.71) % 6.283), height, on, 0, headMat);
  if (p) { if (on) w.addLamp(p.x, p.y + 0.15, p.z); return; }
  w.batch.add(POLE, poleMat, x, height / 2, z, 0, 0, 0, 1, height, 1);
  w.collision.addCircle(x, z, 0.18, height);
  w.batch.add(box, on ? headMat : poleMat, x, height + 0.1, z, 0, 0, 0, 0.7, 0.2, 0.45, { cast: false });
  if (on) w.addLamp(x, height - 0.2, z);
}
const POLE = new THREE.CylinderGeometry(0.09, 0.12, 1, 8);

/** 바닥 얼룩 (장식 구역에 넣어 품질별 표시 거리 적용) */
export function stains(w: World, count: number, kinds: ('stain' | 'scorch' | 'blood')[], half = 46): void {
  const mats = kinds.map((k, i) => new THREE.MeshStandardMaterial({
    map: DECAL_OLD ? decalTexture(k) : noiseDecal(k, 61 + i * 11), transparent: true, depthWrite: false, roughness: k === 'stain' ? 0.25 : 0.9,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }));
  for (let i = 0; i < count; i++) {
    const s = w.rng.range(1.2, 3);
    const x = w.rng.range(-half, half);
    const z = w.rng.range(-half, half);
    w.decorBatch(x, z).add(PAINT, mats[i % mats.length], x, 0.012, z, 0, w.rng.range(0, 6.28), 0, s, 1, s, { cast: false });
  }
}

/** 흩어진 작은 잔해 (충돌 없음, 장식 구역) */
export function clutter(w: World, count: number, half = 46): void {
  for (let i = 0; i < count; i++) {
    const x = w.rng.range(-half, half);
    const z = w.rng.range(-half, half);
    if (w.isReserved(x, z, 1) || w.collision.overlapsCircle(x, z, 0.8)) continue;
    w.props.withBatch(w.decorBatch(x, z), () => w.props.clutter(x, z));
  }
}

export { Random };
