import * as THREE from 'three';
// Higgsfield 로 만든 효과 텍스처 (검은 바탕 → 가산 혼합 · 밝기 = 진하기). 주소에 ?fx=old 면 예전 그린 모양
import fireUrl from '../assets/fx/fire.jpg?url';
import smokeUrl from '../assets/fx/smoke.jpg?url';
import clawUrl from '../assets/fx/claw.jpg?url';
import decalsUrl from '../assets/fx/decals.webp?url';
import acidGlobUrl from '../assets/fx/acid_glob.jpg?url';
import acidSplashUrl from '../assets/fx/acid_splash.jpg?url';
import acidPoolUrl from '../assets/fx/acid_pool.jpg?url';
import acidDecalUrl from '../assets/fx/acid_decal.webp?url';
import crackUrl from '../assets/fx/crack.webp?url';
import ringUrl from '../assets/fx/ring.jpg?url';
import slashUrl from '../assets/fx/slash.jpg?url';

export const FX_OFF = typeof location !== 'undefined' && /[?&]fx=old\b/.test(location.search);
const loader = typeof document !== 'undefined' && !FX_OFF ? new THREE.TextureLoader() : null;
const cache = new Map<string, THREE.Texture>();

/** 효과 텍스처 (불러오면 onReady). ?fx=old 거나 문서가 없으면 null */
export type FxKind = 'fire' | 'smoke' | 'claw' | 'acidGlob' | 'acidSplash' | 'acidPool' | 'ring' | 'slash';
export function fxTexture(kind: FxKind, onReady?: () => void): THREE.Texture | null {
  if (!loader) return null;
  const url = { fire: fireUrl, smoke: smokeUrl, claw: clawUrl, acidGlob: acidGlobUrl, acidSplash: acidSplashUrl, acidPool: acidPoolUrl, ring: ringUrl, slash: slashUrl }[kind];
  let t = cache.get(url);
  if (!t) {
    t = loader.load(url, () => onReady?.(), undefined, () => console.warn(`효과 텍스처(${kind})를 불러오지 못했습니다`));
    t.colorSpace = kind === 'smoke' || kind === 'ring' || kind === 'slash' ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    cache.set(url, t);
  } else if (t.image && onReady) onReady();
  return t;
}

/** 바닥 자국 이미지 (2×2: 튄 피 · 피 웅덩이 · 그을음 2). 흰색 + 알파 */
export function loadDecalImage(onLoad: (img: HTMLImageElement) => void, which: 'blood' | 'acid' | 'crack' = 'blood'): void {
  if (!loader) return;
  const img = new Image();
  img.onload = () => onLoad(img);
  img.src = which === 'acid' ? acidDecalUrl : which === 'crack' ? crackUrl : decalsUrl;
}
