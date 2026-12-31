import * as THREE from 'three';

/**
 * 색 보정 (모든 품질 공통, 추가 비용 없음): 톤 매핑 함수(CustomToneMapping) 안에서
 * ACES 필름 톤 매핑 → 채도 10% 낮춤 → 어두운 곳은 살짝 차갑게 · 밝은 곳은 살짝 따뜻하게 (밀리터리 서바이벌 톤).
 * 재질 셰이더 · 후처리 합성이 같은 함수를 써서 '낮음'(후처리 없음)과 '보통·높음' 의 색이 같다. ?grade=old 로 예전 ACES 그대로
 */
export const GRADE_OLD = typeof location !== 'undefined' && /[?&]grade=old\b/.test(location.search);

const CUSTOM = /* glsl */ `vec3 CustomToneMapping( vec3 color ) {
	vec3 c = ACESFilmicToneMapping( color );
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c = mix( vec3( l ), c, 0.9 );
	c *= mix( vec3( 0.975, 1.0, 1.035 ), vec3( 1.025, 1.0, 0.965 ), smoothstep( 0.04, 0.55, l ) );
	return clamp( c, 0.0, 1.0 );
}`;

let installed = false;
export function installGrade(renderer: THREE.WebGLRenderer): void {
  if (GRADE_OLD) { renderer.toneMapping = THREE.ACESFilmicToneMapping; return; }
  if (!installed) {
    const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
    const re = /vec3 CustomToneMapping\( vec3 color \) \{[\s\S]*?\n\}/;
    if (!re.test(chunk)) { renderer.toneMapping = THREE.ACESFilmicToneMapping; return; }
    THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(re, CUSTOM);
    installed = true;
  }
  renderer.toneMapping = THREE.CustomToneMapping;
}
