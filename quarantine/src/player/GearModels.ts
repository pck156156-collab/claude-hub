/**
 * 5차: Higgsfield 로 만든 장비 3D 모델 (src/assets/models/gear/<이름>.glb, 이미지 → 저폴리 3D · 텍스처).
 * 장비 외형(Look)에 model: '<이름>' 이 있으면 OutfitRenderer 가 자체 제작 부품 대신 이 모델을 몸에 맞춰 입힌다.
 * 파일이 없거나 못 읽으면 예전 부품 그대로. 주소에 ?gear=old 면 예전 부품
 */
import * as THREE from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const FILES = import.meta.glob(['../assets/models/gear/*.glb', '../assets/models/props/*.glb'], { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const Q = typeof location === 'undefined' ? '' : location.search;
const OFF = /[?&]gear=old\b/.test(Q);
/** 환경 소품 모델 끄기: ?props=old */
const PROPS_OFF = /[?&]props=old\b/.test(Q);

export interface GearModel { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }
const models = new Map<string, GearModel>();

/** 불러온 장비 모델 이름 (테스트 · 디버그) */
export const gearModelNames = (): string[] => [...models.keys()];

export function gearModel(name: string | undefined): GearModel | null {
  return (!OFF && name && models.get(name)) || null;
}

/** 5차: 환경 소품 모델 (src/assets/models/props/prop_<이름>.glb) */
export function propModel(name: string): GearModel | null {
  return (!PROPS_OFF && models.get(name)) || null;
}

let loaded = false;
/** 모델 불러오기가 끝났는지 (실패 포함) */
export const gearModelsDone = (): boolean => loaded;

/** 높이 frac 아래로 내려가는 삼각형(정점 하나라도)을 뺀 지오메트리 */
function cutBelow(geo: THREE.BufferGeometry, frac: number): THREE.BufferGeometry {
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
      // 헬멧: 얼굴을 가로지르는 턱끈(아래쪽 30%)은 잘라냄
      models.set(name, { geometry: name === 'helmet_qrf' ? cutBelow(geo, 0.3) : geo, material });
    } catch (err) {
      console.warn(`장비 모델(${name})을 불러오지 못해 예전 부품을 씁니다:`, err);
    }
  }));
  loaded = true;
}
