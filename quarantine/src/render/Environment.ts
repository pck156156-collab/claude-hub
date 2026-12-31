import * as THREE from 'three';

/**
 * 환경광 지도 (PBR 반사 · 주변광): 맵의 하늘색 · 안개색 · 바닥색으로 위 → 지평선 → 아래 그라데이션 구를 만들어
 * PMREM 으로 미리 흐려 둠 (판 시작 때 한 번, 프레임 비용 없음). 금속 · 젖은 곳은 하늘을 비추고,
 * 거친 표면 · 피부는 방향에 따라 부드럽게 밝아짐 → 반구광만 쓸 때의 플라스틱 같은 단색 음영 대신.
 */
export function makeEnvMap(renderer: THREE.WebGLRenderer, sky: number, horizon: number, ground: number): THREE.WebGLRenderTarget {
  const s = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: new THREE.Color(sky) }, mid: { value: new THREE.Color(horizon) }, bot: { value: new THREE.Color(ground) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vP;
      void main(){ float y = normalize(vP).y;
        vec3 c = y > 0.0 ? mix(mid, top, pow(y, 0.6)) : mix(mid, bot, pow(-y, 0.35));
        // 해 쪽 하늘을 조금 밝게 (반사광에 방향감)
        gl_FragColor = vec4(c, 1.0); }`,
  });
  s.add(new THREE.Mesh(geo, mat));
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.04);
  pm.dispose(); geo.dispose(); mat.dispose();
  return rt;
}
