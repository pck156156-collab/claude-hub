import * as THREE from 'three';

/**
 * 비주얼 개편 2단계: 정적인 환경 재질에 셰이더로 오염 · 풍화를 얹는다 (텍스처 추가 없음, 픽셀당 잡음 몇 번).
 *  - 큰 얼룩 변화: 월드 좌표 저주파 잡음으로 색 · 거칠기를 흔든다 → 같은 타일이 반복돼 보이던 바닥 · 벽이 덜 반복돼 보임
 *  - 벽 · 세운 면: 바닥과 닿는 아래쪽 흙때 띠 (가장자리가 고르지 않게) → 벽이 바닥에 '놓인' 느낌, 바닥-벽 경계
 *  - 벽 · 세운 면: 위에서 흘러내린 빗물 자국 (세로로 긴 잡음)
 * 캐릭터 · 좀비 · 효과에는 쓰지 않는다 (맵 root 의 불투명 Standard 재질만). ?weather=old 로 끔
 */
export const WEATHER_OFF = typeof location !== 'undefined' && /[?&]weather=old\b/.test(location.search);

const NOISE = /* glsl */ `
varying vec3 vWxPos;
varying vec3 vWxN;
uniform float wxLite;
float wxHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float wxNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wxHash(i), wxHash(i + vec2(1.0, 0.0)), f.x), mix(wxHash(i + vec2(0.0, 1.0)), wxHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float wxFbm(vec2 p) { return wxNoise(p) * 0.55 + wxNoise(p * 2.07 + 7.1) * 0.3 + wxNoise(p * 4.3 + 3.7) * 0.15; }
`;

/** 품질 '낮음': 흙빛 · 잔 얼룩 잡음을 건너뜀 (모든 풍화 재질이 공유하는 값, 셰이더 다시 만들지 않음) */
export const WX_LITE = { value: 0 };

export interface WeatherOpts { macro?: number; band?: number; streak?: number }
/** 바닥에 칠한 선 · 면 재질에 붙이면 군데군데 벗겨진 페인트 (userData.paint = true) */

/** 재질 하나에 풍화를 건다 (한 번만, 같은 설정이면 셰이더 공유) */
export function weather(m: THREE.Material, o: WeatherOpts = {}): void {
  if (WEATHER_OFF) return;
  const s = m as THREE.MeshStandardMaterial;
  if (s.type !== 'MeshStandardMaterial' || s.transparent || s.userData.weather || s.userData.noWeather) return;
  if (s.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return;
  if (s.emissive && s.emissive.r + s.emissive.g + s.emissive.b > 0.05) return;
  const macro = o.macro ?? 1, band = o.band ?? 1, streak = o.streak ?? 1, wear = s.userData.paint ? 1 : 0;
  s.userData.weather = true;
  s.onBeforeCompile = (sh) => {
    sh.uniforms.wxLite = WX_LITE;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWxPos;\nvarying vec3 vWxN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
  {
    vec4 wq = vec4(transformed, 1.0);
    mat3 nm = mat3(modelMatrix);
    #ifdef USE_BATCHING
      wq = batchingMatrix * wq; nm = nm * mat3(batchingMatrix);
    #endif
    #ifdef USE_INSTANCING
      wq = instanceMatrix * wq; nm = nm * mat3(instanceMatrix);
    #endif
    vWxPos = (modelMatrix * wq).xyz;
    vWxN = normalize(nm * objectNormal);
  }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + NOISE)
      .replace('#include <map_fragment>', `#include <map_fragment>
  float wxUp = clamp(vWxN.y, 0.0, 1.0);
  float wxSide = 1.0 - smoothstep(0.35, 0.75, abs(vWxN.y));
  vec2 wxP = vWxPos.xz + vec2(vWxPos.y * 0.7);
  // 큰 얼룩 (수 m 단위) + 흙빛 (모바일 비용: 바닥 픽셀은 잡음 6번)
  float wxM = wxFbm(wxP * 0.11);
  vec3 wxDirt = vec3(0.30, 0.26, 0.20);
  diffuseColor.rgb *= mix(1.0, mix(0.84, 1.08, wxM), ${macro.toFixed(2)});
  if (wxLite < 0.5) {
    float wxD = smoothstep(0.45, 0.85, wxNoise(wxP * 0.23 + 11.0) * 0.65 + wxNoise(wxP * 0.5 + 3.0) * 0.35);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * wxDirt * 2.2, wxD * 0.32 * ${macro.toFixed(2)});
    // 잔 얼룩 (수십 cm): 단색 콘크리트 · 칠한 면이 매끈한 플라스틱처럼 보이지 않게
    diffuseColor.rgb *= 0.93 + 0.13 * wxNoise(wxP * 1.7 + vec2(0.0, vWxPos.y * 1.3));
  } else diffuseColor.rgb *= 0.98;
  float wxRough = (wxM - 0.5) * 0.2 * wxUp;
  // 세운 면만: 아래 흙때 띠 · 빗물 자국
  if (wxSide > 0.01) {
    float wxAlong = vWxPos.x + vWxPos.z;
    float wxEdge = 0.32 + 0.45 * (wxNoise(vec2(wxAlong * 0.9, 1.3)) * 0.7 + wxNoise(vec2(wxAlong * 2.3, 4.1)) * 0.3);
    float wxBand = (1.0 - smoothstep(0.0, wxEdge, vWxPos.y)) * wxSide;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * wxDirt * 1.7, wxBand * 0.75 * ${band.toFixed(2)});
    float wxS = wxNoise(vec2(wxAlong * 3.1, vWxPos.y * 0.22)) * wxNoise(vec2(wxAlong * 1.3 + 5.0, vWxPos.y * 0.5));
    float wxStreak = smoothstep(0.18, 0.5, wxS) * wxSide * smoothstep(0.4, 1.6, vWxPos.y);
    diffuseColor.rgb *= 1.0 - wxStreak * 0.3 * ${streak.toFixed(2)};
    wxRough += wxBand * 0.25;
  }
  ${wear ? `// 칠한 선: 바퀴 · 발에 닳아 벗겨진 자리
  float wxW = smoothstep(0.52, 0.7, wxFbm(vWxPos.xz * 1.1 + 3.0)) * 0.7 + smoothstep(0.6, 0.66, wxNoise(vWxPos.xz * 9.0)) * 0.35;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.13, 0.125), clamp(wxW, 0.0, 0.85));` : ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + wxRough, 0.04, 1.0);`);
  };
  s.customProgramCacheKey = () => `wx${macro}|${band}|${streak}|${wear}`;
  s.needsUpdate = true;
}

/** root 아래 정적인 환경 재질 전부 */
export function weatherTree(root: THREE.Object3D, o: WeatherOpts = {}): void {
  if (WEATHER_OFF) return;
  root.traverse((ob) => {
    const mesh = ob as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || ob.userData.noWeather) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) weather(m, o);
  });
}
