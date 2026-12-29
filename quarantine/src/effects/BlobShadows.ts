import * as THREE from 'three';

/**
 * 발밑 접지 그림자 (주인공 · 좀비 · 보스).
 * 휴대폰 기본 화질(낮음)은 실시간 그림자를 끄므로 캐릭터가 바닥에서 떠 보였다 → 둥근 부드러운 그림자를 깔아 땅에 붙인다.
 * 높음 · 보통에서도 실시간 그림자는 해 방향으로 길게 늘어져 발밑이 비므로, 옅게 깔아 접지감을 더한다.
 * 한 InstancedMesh (그리기 1번), 텍스처 64px 하나. ?fx=old 와 무관하게 ?shadow=old 로 끔.
 */
const OFF = typeof location !== 'undefined' && /[?&]shadow=old\b/.test(location.search);
const MAX = 200;

function blobTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.78)');
  g.addColorStop(0.75, 'rgba(0,0,0,0.3)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface BlobCaster { x: number; z: number; r: number; a?: number }

export class BlobShadows {
  private readonly mesh: THREE.InstancedMesh;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private n = 0;

  constructor(scene: THREE.Scene) {
    this.mat = new THREE.MeshBasicMaterial({
      map: blobTexture(), color: 0xffffff, transparent: true, depthWrite: false, opacity: 0.6,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n#ifdef USE_COLOR\n  diffuseColor.a *= vColor.r;\n#endif');
    };
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(geo, this.mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1; // 바닥 데칼 위 · 캐릭터 아래
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.name = 'blob-shadows';
    // 인스턴스별 진하기 (색에 곱함: 흰색 = 원래, 회색 = 옅게)
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.mesh.visible = !OFF;
    scene.add(this.mesh);
  }

  /** 실시간 그림자가 켜져 있으면 옅게 (발밑만), 꺼져 있으면 진하게 */
  setRealShadows(on: boolean): void {
    this.mat.opacity = on ? 0.5 : 0.85;
  }

  begin(): void { this.n = 0; }

  /** 반지름 r(몸 반지름) 의 그림자 하나. a: 0~1 진하기 */
  add(x: number, z: number, r: number, a = 1): void {
    if (OFF || this.n >= MAX || a <= 0.01) return;
    const d = r * 3.1;
    this.p.set(x, 0.018, z);
    this.s.set(d, 1, d);
    this.m.compose(this.p, this.q, this.s);
    this.mesh.setMatrixAt(this.n, this.m);
    // 진하기: 인스턴스 색의 밝기를 셰이더에서 알파에 곱한다 (텍스처가 검정이라 색 자체는 바뀌지 않음)
    this.mesh.setColorAt(this.n, this.c.setScalar(a));
    this.n++;
  }

  end(): void {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mat.map?.dispose();
    this.mat.dispose();
  }
}
