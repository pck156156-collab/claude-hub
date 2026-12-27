import * as THREE from 'three';

/**
 * 캐릭터 디테일 (그래픽 개편 2단계). 새 모델 · 새 텍스처 없이 셰이더로만 더한다.
 * - 몸에 붙는 무늬: 뼈대 기준 자세(bind pose)의 위치로 잡음을 만들어, 움직여도 피부 · 옷에 붙어 다닌다
 *   · grime: 때 · 멍 (어두운 얼룩)   · blood: 마른 피 얼룩 (검붉은 반점)   · cloth: 옷감 결 (가는 줄무늬 밝기 차)
 * - 발 쪽 어둡게: 키 기준 아래로 갈수록 어둡게 (땅 가까이 그늘 · 흙먼지)
 * - 가장자리 빛(rim): 화면에서 몸 윤곽이 바닥과 구분되게 가장자리를 살짝 밝힘
 * 같은 설정 문자열이면 셰이더 프로그램을 공유한다 (값은 재질마다 uniform).
 */
export interface DetailOptions {
  /** 기준 자세 키 범위 (메시 좌표, y) */
  minY: number;
  maxY: number;
  /** 잡음 크기 배율 (메시 좌표 1 이 몇 m 인지에 맞춤: 1 / 키(메시 좌표)) */
  unit: number;
  grime?: number;
  blood?: number;
  cloth?: number;
  /** 발 쪽 어둡게 (0~1) */
  feet?: number;
  /** 가장자리 빛 세기 */
  rim?: number;
  rimColor?: number;
  /** 무늬 위치를 개체마다 다르게 (0~1) */
  seed?: number;
}

const NOISE = /* glsl */ `
float cdHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float cdNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cdHash(i), cdHash(i + vec3(1,0,0)), f.x), mix(cdHash(i + vec3(0,1,0)), cdHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(cdHash(i + vec3(0,0,1)), cdHash(i + vec3(1,0,1)), f.x), mix(cdHash(i + vec3(0,1,1)), cdHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float cdFbm(vec3 p) { return cdNoise(p) * 0.55 + cdNoise(p * 2.13 + 3.1) * 0.3 + cdNoise(p * 4.37 + 7.7) * 0.15; }
`;

export function applyCharacterDetail(mat: THREE.MeshStandardMaterial, o: DetailOptions): void {
  const u = {
    cdRange: { value: new THREE.Vector3(o.minY, o.maxY, o.unit) },
    cdAmt: { value: new THREE.Vector4(o.grime ?? 0, o.blood ?? 0, o.cloth ?? 0, o.feet ?? 0) },
    cdRim: { value: new THREE.Vector4(0, 0, 0, o.rim ?? 0) },
    cdSeed: { value: (o.seed ?? 0) * 37.0 },
  };
  const rc = new THREE.Color(o.rimColor ?? 0xb8c8d8);
  u.cdRim.value.set(rc.r, rc.g, rc.b, o.rim ?? 0);
  mat.userData.cd = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCdPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCdPos = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCdPos;\nuniform vec3 cdRange;\nuniform vec4 cdAmt;\nuniform vec4 cdRim;\nuniform float cdSeed;\n${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 p = vCdPos * cdRange.z * 6.0 + cdSeed;
  float h = clamp((vCdPos.y - cdRange.x) / max(1e-4, cdRange.y - cdRange.x), 0.0, 1.0);
  float g = cdFbm(p);
  diffuseColor.rgb *= 1.0 - cdAmt.x * smoothstep(0.42, 0.78, g);
  float b = cdFbm(p * 1.7 + 11.0);
  float bm = cdAmt.y * smoothstep(0.62, 0.7, b) * (0.6 + 0.4 * cdNoise(p * 9.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.02, 0.02), bm);
  diffuseColor.rgb *= 1.0 + cdAmt.z * (cdNoise(vec3(p.x * 14.0, p.y * 90.0, p.z * 14.0)) - 0.5);
  diffuseColor.rgb *= mix(1.0 - cdAmt.w, 1.0, smoothstep(0.0, 0.3, h));
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  totalEmissiveRadiance += cdRim.rgb * cdRim.a * pow(1.0 - ndv, 3.0);
}`);
  };
  mat.customProgramCacheKey = () => 'cd1';
  mat.needsUpdate = true;
}

/**
 * 부드러운 법선: 같은 위치의 정점끼리 면 법선을 평균 (UV · 색 경계는 그대로 둔 채 음영만 매끈하게).
 * 법선이 없거나 각진 모델(면마다 정점이 따로)에 쓴다.
 */
export function smoothNormals(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  const idx = geo.index;
  const tri = idx ? idx.count / 3 : n / 3;
  const key = new Map<string, number>();
  const id = new Int32Array(n);
  const q = (v: number) => Math.round(v * 1e4);
  for (let i = 0; i < n; i++) {
    const k = `${q(pos.getX(i))},${q(pos.getY(i))},${q(pos.getZ(i))}`;
    let j = key.get(k);
    if (j === undefined) { j = key.size; key.set(k, j); }
    id[i] = j;
  }
  const acc = new Float32Array(key.size * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < tri; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    c.sub(b); b.sub(a); c.cross(b); // 면적 가중 법선 (방향: 반시계)
    for (const i of [i0, i1, i2]) { const j = id[i] * 3; acc[j] -= c.x; acc[j + 1] -= c.y; acc[j + 2] -= c.z; }
  }
  const out = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const j = id[i] * 3;
    v.set(acc[j], acc[j + 1], acc[j + 2]).normalize();
    out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}
