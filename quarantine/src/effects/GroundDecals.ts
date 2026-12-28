import * as THREE from 'three';
import { loadDecalImage } from './FxTextures';

/**
 * 바닥에 남는 자국 (핏자국 · 피 웅덩이 · 폭발 그을음).
 * InstancedMesh 하나(드로우콜 1회), 슬롯이 차면 가장 오래된 자국을 덮어쓴다.
 * 수명 끝 몇 초 동안 서서히 옅어진다. 판정과는 무관한 장식.
 */
export type DecalKind = 'splat' | 'pool' | 'drip' | 'scorch' | 'acid' | 'crack';
const TILE: Record<DecalKind, number[]> = { splat: [0, 1], pool: [2], drip: [3], scorch: [4, 5], acid: [6], crack: [7] };

export class GroundDecals {
  readonly mesh: THREE.InstancedMesh;
  private readonly n: number;
  private cursor = 0;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly grow: Float32Array;
  private readonly baseScale: Float32Array;
  private readonly px: Float32Array; private readonly pz: Float32Array; private readonly rot: Float32Array;
  private readonly alpha: THREE.InstancedBufferAttribute;
  private readonly tile: THREE.InstancedBufferAttribute;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private maxIndex = -1;
  /** 그래픽 품질: 자국 양 (0~1) */
  density = 1;

  constructor(capacity = 140) {
    this.n = capacity;
    const f = () => new Float32Array(capacity);
    this.life = f(); this.maxLife = f(); this.grow = f(); this.baseScale = f();
    this.px = f(); this.pz = f(); this.rot = f();
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.tile = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    geo.setAttribute('aAlpha', this.alpha);
    geo.setAttribute('aTile', this.tile);
    this.mesh = new THREE.InstancedMesh(geo, decalMaterial(), capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.count = 0;
  }

  /**
   * @param size 지름 (m)
   * @param life 남아 있는 시간 (s)
   * @param growTime 퍼지는 시간 (피 웅덩이가 천천히 번짐)
   */
  add(kind: DecalKind, x: number, z: number, size: number, life = 26, growTime = 0.12, essential = false): void {
    if (!essential && this.density < 1 && Math.random() > this.density) return;
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.n;
    const tiles = TILE[kind];
    this.tile.setX(i, tiles[Math.floor(Math.random() * tiles.length)]);
    this.tile.needsUpdate = true;
    this.life[i] = this.maxLife[i] = life;
    this.grow[i] = Math.max(0.01, growTime);
    this.baseScale[i] = size;
    this.px[i] = x; this.pz[i] = z;
    this.rot[i] = Math.random() * Math.PI * 2;
    this.maxIndex = Math.max(this.maxIndex, i);
  }

  update(dt: number): void {
    let maxIndex = -1;
    for (let i = 0; i <= this.maxIndex; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.m);
        this.alpha.setX(i, 0);
        continue;
      }
      maxIndex = i;
      const age = this.maxLife[i] - this.life[i];
      const g = Math.min(1, age / this.grow[i]);
      const sc = this.baseScale[i] * (0.35 + 0.65 * (1 - (1 - g) * (1 - g)));
      this.alpha.setX(i, Math.min(1, this.life[i] / 5));
      this.q.setFromAxisAngle(this.up, this.rot[i]);
      // 겹치는 자국끼리 깜빡이지 않게 높이를 살짝 다르게
      this.m.compose(this.p.set(this.px[i], 0.012 + (i % 7) * 0.0015, this.pz[i]), this.q, this.s.set(sc, 1, sc));
      this.mesh.setMatrixAt(i, this.m);
    }
    this.maxIndex = maxIndex;
    this.mesh.count = maxIndex + 1;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.alpha.needsUpdate = true;
  }

  get activeCount(): number {
    let c = 0;
    for (let i = 0; i <= this.maxIndex; i++) if (this.life[i] > 0) c++;
    return c;
  }

  clear(): void {
    this.life.fill(0);
    this.maxIndex = -1;
    this.mesh.count = 0;
  }
}

/** 아틀라스 (가로 3 × 세로 3): 튄 피 2 · 피 웅덩이 · 핏방울 줄 · 그을음 2 · 독 자국 (6) */
function atlasTexture(): THREE.CanvasTexture {
  const C = 128;
  const c = document.createElement('canvas');
  c.width = C * 3; c.height = C * 3;
  const x = c.getContext('2d')!;
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const blob = (cx: number, cy: number, r: number, col: string) => {
    x.fillStyle = col;
    x.beginPath();
    const k = 14;
    for (let i = 0; i <= k; i++) {
      const a = (i / k) * Math.PI * 2;
      const rr = r * (0.75 + rnd() * 0.4);
      const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
      if (i === 0) x.moveTo(px, py); else x.lineTo(px, py);
    }
    x.fill();
  };
  // 색은 흰색 기준 알파만 의미 있게: 셰이더가 종류별 색을 곱한다 (R 채널 = 진하기)
  const cell = (i: number, draw: (ox: number, oy: number) => void) => {
    const ox = (i % 3) * C, oy = Math.floor(i / 3) * C;
    x.save(); x.beginPath(); x.rect(ox, oy, C, C); x.clip(); draw(ox, oy); x.restore();
  };
  for (const t of [0, 1]) cell(t, (ox, oy) => {
    const cx = ox + C / 2, cy = oy + C / 2;
    blob(cx, cy, 22 + rnd() * 6, 'rgba(255,255,255,0.95)');
    for (let i = 0; i < 16; i++) {
      const a = rnd() * Math.PI * 2, d = 20 + rnd() * 34;
      blob(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 2 + rnd() * 6 * (1 - d / 70), 'rgba(255,255,255,0.9)');
    }
    // 한쪽으로 튄 줄기
    const a = rnd() * Math.PI * 2;
    for (let i = 0; i < 6; i++) blob(cx + Math.cos(a) * (24 + i * 6), cy + Math.sin(a) * (24 + i * 6), 5 - i * 0.6, 'rgba(255,255,255,0.9)');
  });
  cell(2, (ox, oy) => {
    const cx = ox + C / 2, cy = oy + C / 2;
    for (let i = 0; i < 5; i++) blob(cx + (rnd() - 0.5) * 30, cy + (rnd() - 0.5) * 30, 24 + rnd() * 12, 'rgba(255,255,255,0.75)');
    blob(cx, cy, 30, 'rgba(255,255,255,0.6)');
  });
  cell(3, (ox, oy) => {
    for (let i = 0; i < 14; i++) blob(ox + 14 + i * 7.5 + rnd() * 3, oy + C / 2 + (rnd() - 0.5) * 16, 2 + rnd() * 4, 'rgba(255,255,255,0.9)');
  });
  for (const t of [4, 5]) cell(t, (ox, oy) => {
    const cx = ox + C / 2, cy = oy + C / 2;
    const g = x.createRadialGradient(cx, cy, 4, cx, cy, C / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.55, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(ox, oy, C, C);
    // 사방으로 뻗은 탄 자국
    x.strokeStyle = 'rgba(255,255,255,0.5)';
    for (let i = 0; i < 18; i++) {
      const a = rnd() * Math.PI * 2; x.lineWidth = 1 + rnd() * 3;
      x.beginPath(); x.moveTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18); x.lineTo(cx + Math.cos(a) * (40 + rnd() * 22), cy + Math.sin(a) * (40 + rnd() * 22)); x.stroke();
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = true;
  // Higgsfield 바닥 자국: 튄 피(0) · 피 웅덩이(2) · 그을음(4, 5) 칸을 사진 모양으로 (핏방울 줄 · 두 번째 튄 피는 그대로)
  loadDecalImage((img) => {
    const h = img.width / 2;
    for (const [src, dst] of [[0, 0], [1, 2], [2, 4], [3, 5]]) {
      const ox = (dst % 3) * C, oy = Math.floor(dst / 3) * C;
      x.clearRect(ox, oy, C, C);
      x.drawImage(img, (src % 2) * h, Math.floor(src / 2) * h, h, h, ox, oy, C, C);
    }
    t.needsUpdate = true;
  });
  // 6: 스피터 독 자국 (Higgsfield 산성액 웅덩이)
  loadDecalImage((img) => {
    x.clearRect(0, 2 * C, C, C);
    x.drawImage(img, 0, 0, img.width, img.height, 0, 2 * C, C, C);
    t.needsUpdate = true;
  }, 'acid');
  // 7: 보스 내려찍기 · 착지 균열 (Higgsfield)
  loadDecalImage((img) => {
    x.clearRect(C, 2 * C, C, C);
    x.drawImage(img, 0, 0, img.width, img.height, C, 2 * C, C, C);
    t.needsUpdate = true;
  }, 'crack');
  return t;
}

function decalMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    uniforms: { map: { value: atlasTexture() } },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      attribute float aTile;
      varying float vAlpha;
      varying float vTile;
      varying vec2 vUv;
      void main() {
        vAlpha = aAlpha;
        vTile = aTile;
        vec2 cell = vec2(mod(aTile, 3.0), 2.0 - floor(aTile / 3.0));
        vUv = (cell + uv) / vec2(3.0, 3.0);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      varying float vAlpha;
      varying float vTile;
      varying vec2 vUv;
      void main() {
        float a = texture2D(map, vUv).a * vAlpha;
        if (a < 0.01) discard;
        // 피: 검붉은색 (가운데 진하게) · 그을음: 거의 검정
        vec3 col = vTile < 3.5 ? vec3(0.045, 0.002, 0.002) : vTile < 5.5 ? vec3(0.006, 0.005, 0.005) : vTile < 6.5 ? vec3(0.16, 0.5, 0.05) : vec3(0.012, 0.011, 0.01);
        float op = vTile < 3.5 ? 0.9 : vTile < 5.5 ? 0.92 : vTile < 6.5 ? 0.75 : 0.85;
        gl_FragColor = vec4(col, a * op);
        #include <colorspace_fragment>
      }`,
  });
}
