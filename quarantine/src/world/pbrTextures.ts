import * as THREE from 'three';
// CC0 사진 재질 (Poly Haven, https://polyhaven.com — 모든 에셋 CC0). 색 1024 · 굴곡(노멀) 512 · 거칠기 256 으로 줄여 넣음.
// 웹 · 앱 빌드는 파일 주소, 한 파일(HTML) 빌드는 build-single 이 data URL 로 바꿔 넣는다
import asphaltDiff from '../assets/textures/asphalt_02_diff.jpg?url';
import asphaltNor from '../assets/textures/asphalt_02_nor.jpg?url';
import asphaltRough from '../assets/textures/asphalt_02_rough.jpg?url';
import paveDiff from '../assets/textures/concrete_pavement_diff.jpg?url';
import paveNor from '../assets/textures/concrete_pavement_nor.jpg?url';
import paveRough from '../assets/textures/concrete_pavement_rough.jpg?url';
import brickDiff from '../assets/textures/brick_4_diff.jpg?url';
import brickNor from '../assets/textures/brick_4_nor.jpg?url';
import brickRough from '../assets/textures/brick_4_rough.jpg?url';

export type PbrKind = 'asphalt' | 'pavement' | 'brick';

const SRC: Record<PbrKind, [string, string, string]> = {
  asphalt: [asphaltDiff, asphaltNor, asphaltRough],
  pavement: [paveDiff, paveNor, paveRough],
  brick: [brickDiff, brickNor, brickRough],
};

/**
 * 원본 텍스처 (종류마다 한 번만 읽음). 반복 횟수가 다른 곳은 clone — 같은 이미지(Source)라 GPU 업로드는 공유.
 * 아직 읽는 중에 만든 clone 은 읽기가 끝나면 함께 갱신 (clone 은 버전이 따로라 직접 알려 줘야 함)
 */
const base = new Map<string, { tex: THREE.Texture; ready: boolean; waiting: THREE.Texture[] }>();
const loader = typeof document !== 'undefined' ? new THREE.TextureLoader() : null;

function get(url: string, srgb: boolean): THREE.Texture {
  let e = base.get(url);
  if (!e) {
    const entry = { tex: new THREE.Texture(), ready: false, waiting: [] as THREE.Texture[] };
    e = entry;
    if (loader) {
      entry.tex = loader.load(url, () => {
        entry.ready = true;
        for (const c of entry.waiting) c.needsUpdate = true;
        entry.waiting.length = 0;
      });
    }
    entry.tex.wrapS = entry.tex.wrapT = THREE.RepeatWrapping;
    entry.tex.anisotropy = 8;
    if (srgb) entry.tex.colorSpace = THREE.SRGBColorSpace;
    base.set(url, entry);
  }
  const c = e.tex.clone();
  if (e.ready) c.needsUpdate = true;
  else e.waiting.push(c);
  return c;
}

/**
 * 품질 '낮음'(휴대폰 기본): 굴곡(노멀) · 거칠기 맵을 끄고 색 사진만 쓴다 (픽셀마다 텍스처 2장 · 접선 계산 절약).
 * root 아래 사진 재질(userData.pbr)을 찾아 켜고 끈다 — 품질 변경 · 맵 로드 때만 호출
 */
export function setPbrDetail(root: THREE.Object3D, on: boolean): void {
  root.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    if (!mats) return;
    for (const m of Array.isArray(mats) ? mats : [mats]) {
      const d = m.userData.pbr as PbrMaps | undefined;
      if (!d || !(m instanceof THREE.MeshStandardMaterial)) continue;
      const want = on ? d.normalMap : null;
      if (m.normalMap === want) continue;
      m.normalMap = want;
      m.roughnessMap = on ? d.roughnessMap : null;
      m.needsUpdate = true;
    }
  });
}

/** 사진 재질 하나 (userData.pbr 에 맵을 보관 → setPbrDetail 로 켜고 끔) */
export function pbrMaterial(kind: PbrKind, rx: number, ry: number, params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const maps = pbr(kind, rx, ry);
  const m = new THREE.MeshStandardMaterial({ ...maps, ...params });
  m.userData.pbr = maps;
  return m;
}

export interface PbrMaps { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }

/** 재질 세트 (repeat: 가로 · 세로 반복 횟수) */
export function pbr(kind: PbrKind, rx: number, ry = rx): PbrMaps {
  const [d, n, r] = SRC[kind];
  const mk = (u: string, srgb: boolean) => { const t = get(u, srgb); t.repeat.set(rx, ry); return t; };
  return { map: mk(d, true), normalMap: mk(n, false), roughnessMap: mk(r, false) };
}
