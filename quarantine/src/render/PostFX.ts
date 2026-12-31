import * as THREE from 'three';

/**
 * 화면 후처리 (그래픽 '보통' 이상): 장면을 HDR 버퍼에 그린 뒤 한 번에 합성.
 * - 블룸: 밝은 부분(총구 섬광 · 불 · 가로등)만 1/4 · 1/8 해상도로 번지게 (약하게)
 * - 앰비언트 오클루전(높음만): 깊이 버퍼로 벽 밑 · 물체 사이 · 모서리를 어둡게 (SAO 방식, 12 샘플)
 * - 톤 매핑 · 색 보정은 재질과 같은 함수 (installGrade) → 후처리를 끈 '낮음' 과 색이 같다
 * 끄면 예전처럼 화면에 바로 그림 (비용 0). ?postfx=old 로 끔
 */
export const POSTFX_OFF = typeof location !== 'undefined' && /[?&]postfx=old\b/.test(location.search);

const QUAD_VS = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const BRIGHT_FS = /* glsl */ `
uniform sampler2D tSrc; uniform float threshold; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  float k = smoothstep(threshold, threshold * 1.8, l);
  gl_FragColor = vec4(min(c * k, vec3(8.0)), 1.0);
}`;

const BLUR_FS = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 dir; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.227027;
  c += texture2D(tSrc, vUv + dir * 1.3846).rgb * 0.316216;
  c += texture2D(tSrc, vUv - dir * 1.3846).rgb * 0.316216;
  c += texture2D(tSrc, vUv + dir * 3.2308).rgb * 0.070270;
  c += texture2D(tSrc, vUv - dir * 3.2308).rgb * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}`;

const COMP_FS = /* glsl */ `
#include <common>
uniform sampler2D tScene; uniform sampler2D tDepth; uniform sampler2D tBloomA; uniform sampler2D tBloomB;
uniform float bloom; uniform float aoOn; uniform float aoRadius; uniform float aoPower;
uniform mat4 projInv; uniform float projScale; uniform vec2 res;
varying vec2 vUv;
vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  vec4 v = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
float ao(vec2 uv) {
  float d0 = texture2D(tDepth, uv).x;
  if (d0 >= 0.9999) return 1.0;
  vec3 P = viewPos(uv);
  vec3 N = normalize(cross(dFdx(P), dFdy(P)));
  float rUv = aoRadius * projScale / max(0.1, -P.z);
  // 픽셀마다 회전 (12 샘플 띠무늬 대신 잔 노이즈)
  float rot = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float occ = 0.0;
  for (int i = 0; i < 12; i++) {
    float t = (float(i) + 0.5) / 12.0;
    float a = rot + float(i) * 2.3999632;
    vec2 o = vec2(cos(a), sin(a)) * rUv * t * vec2(res.y / res.x, 1.0);
    vec3 S = viewPos(uv + o);
    vec3 v = S - P;
    float l2 = dot(v, v);
    float f = max(0.0, 1.0 - l2 / (aoRadius * aoRadius));
    occ += f * max(0.0, dot(N, v) * inversesqrt(l2 + 1e-4) - 0.12);
  }
  return clamp(1.0 - aoPower * occ / 12.0, 0.0, 1.0);
}
void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  if (aoOn > 0.5) c *= ao(vUv);
  c += (texture2D(tBloomA, vUv).rgb * 0.6 + texture2D(tBloomB, vUv).rgb * 0.4) * bloom;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // 8비트 띠무늬 방지 디더
  gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
}`;

function quadMat(fs: string, uniforms: Record<string, THREE.IUniform>, tone = false): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false });
  m.toneMapped = tone;
  return m;
}

export class PostFX {
  enabled = false;
  aoEnabled = false;
  /** 블룸 세기 (과하지 않게) */
  bloomStrength = 0.35;
  bloomThreshold = 1.1;
  private rt: THREE.WebGLRenderTarget | null = null;
  private half: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private eighth: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly bright = quadMat(BRIGHT_FS, { tSrc: { value: null }, threshold: { value: 1.1 } });
  private readonly blur = quadMat(BLUR_FS, { tSrc: { value: null }, dir: { value: new THREE.Vector2() } });
  private readonly comp = quadMat(COMP_FS, {
    tScene: { value: null }, tDepth: { value: null }, tBloomA: { value: null }, tBloomB: { value: null },
    bloom: { value: 0.35 }, aoOn: { value: 0 }, aoRadius: { value: 0.8 }, aoPower: { value: 1.8 },
    projInv: { value: new THREE.Matrix4() }, projScale: { value: 1 }, res: { value: new THREE.Vector2(1, 1) },
  }, true);
  private readonly size = new THREE.Vector2();
  private w = 0;
  private h = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.comp);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private ensure(): void {
    this.renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, this.size.x | 0), h = Math.max(1, this.size.y | 0);
    if (this.rt && w === this.w && h === this.h) return;
    this.dispose();
    this.w = w; this.h = h;
    const depth = new THREE.DepthTexture(w, h);
    depth.type = THREE.UnsignedIntType;
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, depthTexture: depth, depthBuffer: true });
    const mk = (d: number) => new THREE.WebGLRenderTarget(Math.max(1, (w / d) | 0), Math.max(1, (h / d) | 0), { type: THREE.HalfFloatType, depthBuffer: false });
    this.half = [mk(4), mk(4)];
    this.eighth = [mk(8), mk(8)];
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  }

  private blurInto(pair: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]): void {
    const u = this.blur.uniforms;
    u.tSrc.value = pair[0].texture; u.dir.value.set(1 / pair[0].width, 0); this.pass(this.blur, pair[1]);
    u.tSrc.value = pair[1].texture; u.dir.value.set(0, 1 / pair[0].height); this.pass(this.blur, pair[0]);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    if (!this.enabled || POSTFX_OFF) { this.renderer.render(scene, camera); return; }
    this.ensure();
    const r = this.renderer, rt = this.rt!, H = this.half!, E = this.eighth!;
    const prevAuto = r.autoClear;
    // 그리기 횟수 통계는 장면 기준으로 (합성 패스들이 덮어쓰지 않게)
    const autoReset = r.info.autoReset;
    r.info.reset(); r.info.autoReset = false;
    r.setRenderTarget(rt);
    r.render(scene, camera);
    const calls = r.info.render.calls, tris = r.info.render.triangles;
    r.autoClear = true;
    // 블룸: 밝은 부분 → 1/4 흐림 → 1/8 흐림
    this.bright.uniforms.tSrc.value = rt.texture; this.bright.uniforms.threshold.value = this.bloomThreshold;
    this.pass(this.bright, H[0]);
    this.blurInto(H);
    this.blur.uniforms.tSrc.value = H[0].texture; this.blur.uniforms.dir.value.set(0, 0);
    this.pass(this.blur, E[0]);
    this.blurInto(E);
    const u = this.comp.uniforms;
    u.tScene.value = rt.texture; u.tDepth.value = rt.depthTexture;
    u.tBloomA.value = H[0].texture; u.tBloomB.value = E[0].texture;
    u.bloom.value = this.bloomStrength;
    u.aoOn.value = this.aoEnabled ? 1 : 0;
    u.projInv.value.copy(camera.projectionMatrixInverse);
    u.projScale.value = camera.projectionMatrix.elements[5] * 0.5;
    u.res.value.set(this.w, this.h);
    this.pass(this.comp, null);
    r.autoClear = prevAuto;
    r.info.render.calls = calls; r.info.render.triangles = tris;
    r.info.autoReset = autoReset;
  }

  dispose(): void {
    this.rt?.depthTexture?.dispose();
    this.rt?.dispose();
    for (const t of [...(this.half ?? []), ...(this.eighth ?? [])]) t.dispose();
    this.rt = null; this.half = null; this.eighth = null;
  }
}
