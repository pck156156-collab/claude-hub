/**
 * 5차: Higgsfield 로 만든 장비 3D 모델 (src/assets/models/gear/<이름>.glb, 이미지 → 저폴리 3D · 텍스처).
 * 장비 외형(Look)에 model: '<이름>' 이 있으면 OutfitRenderer 가 자체 제작 부품 대신 이 모델을 몸에 맞춰 입힌다.
 * 파일이 없거나 못 읽으면 예전 부품 그대로. 주소에 ?gear=old 면 예전 부품
 */
import * as THREE from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const FILES = import.meta.glob(['../assets/models/gear/*.glb', '../assets/models/props/*.glb', '../assets/models/kit/*.glb'], { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const Q = typeof location === 'undefined' ? '' : location.search;
const OFF = /[?&]gear=old\b/.test(Q);
/** 환경 소품 모델 끄기: ?props=old */
const PROPS_OFF = /[?&]props=old\b/.test(Q);

/** 전술 보급품 모델 끄기: ?kit=old */
const KIT_OFF = /[?&]kit=old\b/.test(Q);

export interface GearModel { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }
const models = new Map<string, GearModel>();

/** 불러온 장비 모델 이름 (테스트 · 디버그) */
export const gearModelNames = (): string[] => [...models.keys()];

export function gearModel(name: string | undefined): GearModel | null {
  return (!OFF && name && models.get(name)) || null;
}

/**
 * 전술 보급품 모델 (src/assets/models/kit/kit_<이름>.glb) → 크기 · 방향을 맞춘 메시 (없으면 null).
 * rot: 먼저 돌림(파일마다 앞 방향이 달라서), size: axis 방향 길이, bottom: 바닥 y=0 (아니면 가운데 정렬)
 */
const kitGeos = new Map<string, THREE.BufferGeometry>();
const kitMats = new Map<string, THREE.MeshStandardMaterial>();
export function kitMesh(name: string, size: number, axis: 'x' | 'y' | 'z', bottom = false, rot: [number, number, number] = [0, 0, 0]): THREE.Mesh | null {
  const gm = !KIT_OFF ? models.get(name) : undefined;
  if (!gm) return null;
  const key = `${name}|${size}|${axis}|${bottom}|${rot.join(',')}`;
  let g = kitGeos.get(key);
  if (!g) {
    g = gm.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])));
    g.computeBoundingBox();
    const bb = g.boundingBox!, sz = new THREE.Vector3(), c = new THREE.Vector3();
    bb.getSize(sz); bb.getCenter(c);
    g.translate(-c.x, bottom ? -bb.min.y : -c.y, -c.z);
    const k = size / sz[axis];
    g.scale(k, k, k);
    g.computeBoundingBox(); g.computeBoundingSphere();
    kitGeos.set(key, g);
  }
  let mat = kitMats.get(name);
  if (!mat) { mat = gm.material.clone(); mat.side = THREE.FrontSide; mat.roughness = 0.6; mat.metalness = 0.25; kitMats.set(name, mat); }
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.name = 'kit-model';
  return mesh;
}

/** 5차: 환경 소품 모델 (src/assets/models/props/prop_<이름>.glb) */
export function propModel(name: string): GearModel | null {
  return (!PROPS_OFF && models.get(name)) || null;
}

/**
 * 맵 소품 모델 (자동차 · 구급차 · 컨테이너): 바닥 y=0, 가운데 정렬, 가장 긴 수평축 = 로컬 X, 길이 1 로 맞춘 지오메트리.
 * front: 모델 앞쪽이 +X 가 되도록 돌림 (파일마다 앞 방향이 달라 이름별로 지정)
 */
const PROP_FRONT: Record<string, number> = { prop_ambulance: Math.PI, prop_car: Math.PI };
const units = new Map<string, { geometry: THREE.BufferGeometry; h: number; w: number }>();
export function propUnit(name: string): { geometry: THREE.BufferGeometry; h: number; w: number } | null {
  const gm = propModel(name);
  if (!gm) return null;
  let u = units.get(name);
  if (!u) {
    const g = gm.geometry.clone();
    g.computeBoundingBox();
    const bb = g.boundingBox!, sz = new THREE.Vector3(), c = new THREE.Vector3();
    bb.getSize(sz); bb.getCenter(c);
    g.translate(-c.x, -bb.min.y, -c.z);
    if (sz.z > sz.x) { g.rotateY(Math.PI / 2); [sz.x, sz.z] = [sz.z, sz.x]; }
    if (PROP_FRONT[name]) g.rotateY(PROP_FRONT[name]);
    g.scale(1 / sz.x, 1 / sz.x, 1 / sz.x);
    if (name === 'prop_lamp') {
      // 가로등: 기둥(아래쪽 정점들의 가운데)을 원점으로, 팔이 +X 로
      const pos = g.getAttribute('position');
      let sx = 0, sz2 = 0, n = 0;
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) < sz.y / sz.x * 0.4) { sx += pos.getX(i); sz2 += pos.getZ(i); n++; }
      if (n) g.translate(-sx / n, 0, -sz2 / n);
      g.computeBoundingBox();
      if (-g.boundingBox!.min.x > g.boundingBox!.max.x) g.rotateY(Math.PI);
    }
    g.computeBoundingBox();
    u = { geometry: g, h: sz.y / sz.x, w: sz.z / sz.x };
    units.set(name, u);
  }
  return u;
}
/** 소품 모델 재질 변형 (색 · 흑백 텍스처에 색 입히기). 맵끼리 공유 → 맵 정리 때 해제하지 않음 */
const variants = new Map<string, THREE.MeshStandardMaterial>();
export function propMaterial(name: string, tint = 0xffffff, gray = false): THREE.MeshStandardMaterial | null {
  const gm = propModel(name);
  if (!gm) return null;
  const key = `${name}|${tint}|${gray}`;
  let m = variants.get(key);
  if (!m) {
    m = gm.material.clone();
    m.side = THREE.FrontSide;
    m.color.set(tint);
    if (gray && gm.material.map?.image) {
      const img = gm.material.map.image as CanvasImageSource & { width: number; height: number };
      const cv = document.createElement('canvas');
      cv.width = img.width; cv.height = img.height;
      const cx = cv.getContext('2d')!;
      cx.filter = 'grayscale(1) brightness(1.5) contrast(1.1)';
      cx.drawImage(img, 0, 0);
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace; t.flipY = gm.material.map.flipY;
      m.map = t;
    }
    m.userData.shared = true;
    variants.set(key, m);
  }
  return m;
}

let loaded = false;
/** 모델 불러오기가 끝났는지 (실패 포함) */
export const gearModelsDone = (): boolean => loaded;

/** 높이 frac 아래로 내려가는 삼각형(정점 하나라도)을 뺀 지오메트리 */
export function cutBelow(geo: THREE.BufferGeometry, frac: number): THREE.BufferGeometry {
  geo.computeBoundingBox();
  const bb = geo.boundingBox!, y0 = bb.min.y + (bb.max.y - bb.min.y) * frac;
  const pos = geo.getAttribute('position');
  const idx = geo.index ? Array.from(geo.index.array) : Array.from({ length: pos.count }, (_, i) => i);
  const keep: number[] = [];
  for (let t = 0; t < idx.length; t += 3) if (pos.getY(idx[t]) >= y0 && pos.getY(idx[t + 1]) >= y0 && pos.getY(idx[t + 2]) >= y0) keep.push(idx[t], idx[t + 1], idx[t + 2]);
  geo.setIndex(keep);
  geo.boundingBox = null;
  return geo;
}

export async function loadGearModels(loader: GLTFLoader, read: (url: string) => Promise<ArrayBuffer>): Promise<void> {
  await Promise.all(Object.entries(FILES).map(async ([path, url]) => {
    const name = path.replace(/^.*\/|\.glb$/g, '');
    try {
      const g = await loader.parseAsync(await read(url), '');
      g.scene.updateMatrixWorld(true);
      let mesh: THREE.Mesh | null = null;
      g.scene.traverse((o) => { if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; });
      if (!mesh) return;
      const m = mesh as THREE.Mesh;
      const geo = m.geometry.clone().applyMatrix4(m.matrixWorld);
      for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
      const src = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
      const material = new THREE.MeshStandardMaterial({ map: src.map ?? null, color: src.map ? 0xffffff : src.color, roughness: 0.82, metalness: 0.08, side: THREE.DoubleSide });
      if (material.map) material.map.colorSpace = THREE.SRGBColorSpace;
      models.set(name, { geometry: geo, material });
    } catch (err) {
      console.warn(`장비 모델(${name})을 불러오지 못해 예전 부품을 씁니다:`, err);
    }
  }));
  loaded = true;
}
