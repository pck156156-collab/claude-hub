import * as THREE from 'three';
import { Random } from '../core/random';

/** 절차적 캔버스 텍스처. 외부 이미지 없이 바닥 · 건물 · 소품 질감을 만든다. */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/**
 * 맵을 만드는 동안 생성된 텍스처 목록 (World 가 정리할 때 전부 해제 → 맵 전환 시 텍스처 누적 방지).
 * 맵 밖(설정 화면 등)에서 만든 텍스처는 등록하지 않는다.
 */
let textureSink: THREE.Texture[] | null = null;
export function setTextureSink(sink: THREE.Texture[] | null): void {
  textureSink = sink;
}

function toTexture(c: HTMLCanvasElement, repeat = 1, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  textureSink?.push(t);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, rng: Random, count: number, light: string, dark: string, maxSize = 2) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = rng.chance(0.5) ? light : dark;
    const s = rng.range(0.5, maxSize);
    ctx.fillRect(rng.range(0, w), rng.range(0, h), s, s);
  }
}

function blotches(ctx: CanvasRenderingContext2D, w: number, h: number, rng: Random, count: number, color: string, minR: number, maxR: number) {
  for (let i = 0; i < count; i++) {
    const x = rng.range(0, w);
    const y = rng.range(0, h);
    const r = rng.range(minR, maxR);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

function cracks(ctx: CanvasRenderingContext2D, w: number, h: number, rng: Random, count: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    let x = rng.range(0, w);
    let y = rng.range(0, h);
    let a = rng.range(0, Math.PI * 2);
    ctx.lineWidth = rng.range(0.6, 1.6);
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = rng.int(4, 12);
    for (let s = 0; s < steps; s++) {
      a += rng.range(-0.7, 0.7);
      x += Math.cos(a) * rng.range(4, 14);
      y += Math.sin(a) * rng.range(4, 14);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

/** 콘크리트 바닥 (보도 · 광장) */
export function concreteTexture(): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = canvas(S, S);
  const rng = new Random(11);
  ctx.fillStyle = '#6f6d68';
  ctx.fillRect(0, 0, S, S);
  blotches(ctx, S, S, rng, 40, 'rgba(40,38,34,0.22)', 20, 90);
  blotches(ctx, S, S, rng, 25, 'rgba(150,145,135,0.15)', 20, 70);
  speckle(ctx, S, S, rng, 9000, 'rgba(160,156,148,0.35)', 'rgba(30,30,28,0.35)');
  // 슬래브 이음매
  ctx.strokeStyle = 'rgba(35,33,30,0.55)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * 128, 0); ctx.lineTo(i * 128, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * 128); ctx.lineTo(S, i * 128); ctx.stroke();
  }
  cracks(ctx, S, S, rng, 14, 'rgba(25,24,22,0.6)');
  return toTexture(c);
}

/** 아스팔트 도로 */
export function asphaltTexture(): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = canvas(S, S);
  const rng = new Random(23);
  ctx.fillStyle = '#3a3a3c';
  ctx.fillRect(0, 0, S, S);
  blotches(ctx, S, S, rng, 50, 'rgba(20,20,22,0.3)', 15, 80);
  blotches(ctx, S, S, rng, 20, 'rgba(90,88,84,0.15)', 15, 60);
  speckle(ctx, S, S, rng, 14000, 'rgba(120,120,118,0.4)', 'rgba(10,10,12,0.45)', 1.6);
  cracks(ctx, S, S, rng, 22, 'rgba(12,12,12,0.7)');
  // 땜질 자국
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = 'rgba(24,24,26,0.55)';
    ctx.fillRect(rng.range(0, S), rng.range(0, S), rng.range(30, 90), rng.range(20, 60));
  }
  return toTexture(c);
}

/** 거칠기 맵 (밝을수록 거침) */
export function roughnessNoise(seed: number, base = 200): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = canvas(S, S);
  const rng = new Random(seed);
  ctx.fillStyle = `rgb(${base},${base},${base})`;
  ctx.fillRect(0, 0, S, S);
  blotches(ctx, S, S, rng, 30, 'rgba(60,60,60,0.5)', 10, 50);
  speckle(ctx, S, S, rng, 3000, 'rgba(255,255,255,0.3)', 'rgba(0,0,0,0.3)');
  return toTexture(c, 1, false);
}

export interface FacadeTextures {
  map: THREE.CanvasTexture;
  emissive: THREE.CanvasTexture;
}

/**
 * 건물 외벽: 층별 창문, 일부 깨진 창, 그을음.
 * 한 장에 4개 층 × 4개 창. 건물 크기에 맞춰 반복한다.
 */
export function facadeTexture(seed: number, wall: string, trim: string): FacadeTextures {
  const W = 256;
  const H = 256;
  const [c, ctx] = canvas(W, H);
  const [ec, ectx] = canvas(W, H);
  const rng = new Random(seed);
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, W, H);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, W, H);
  speckle(ctx, W, H, rng, 3000, 'rgba(255,255,255,0.08)', 'rgba(0,0,0,0.15)');
  const floors = 4;
  const cols = 4;
  const fh = H / floors;
  const cw = W / cols;
  for (let f = 0; f < floors; f++) {
    // 층 구분 띠
    ctx.fillStyle = trim;
    ctx.fillRect(0, f * fh + fh - 6, W, 6);
    for (let k = 0; k < cols; k++) {
      const x = k * cw + cw * 0.18;
      const y = f * fh + fh * 0.2;
      const w = cw * 0.64;
      const h = fh * 0.55;
      const r = rng.next();
      ctx.fillStyle = trim;
      ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
      if (r < 0.35) {
        // 깨진 창: 검은 구멍 + 유리 조각
        ctx.fillStyle = '#0b0c0d';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = 'rgba(120,140,150,0.5)';
        ctx.beginPath();
        ctx.moveTo(x, y); ctx.lineTo(x + w * rng.range(0.2, 0.6), y); ctx.lineTo(x, y + h * rng.range(0.3, 0.7));
        ctx.fill();
      } else if (r < 0.45) {
        // 판자로 막은 창
        ctx.fillStyle = '#4a3a28';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = '#2c2216';
        for (let p = 0; p < 3; p++) {
          ctx.beginPath(); ctx.moveTo(x, y + (p + 0.5) * h / 3); ctx.lineTo(x + w, y + (p + 0.5) * h / 3); ctx.stroke();
        }
      } else {
        const g = ctx.createLinearGradient(x, y, x + w, y + h);
        g.addColorStop(0, '#26323a');
        g.addColorStop(1, '#151b20');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(x + w * 0.1, y + 2, w * 0.2, h - 4);
        // 아주 드물게 불 켜진 창 (생존자의 흔적)
        if (r > 0.97) {
          ectx.fillStyle = '#d9a35a';
          ectx.fillRect(x, y, w, h);
          ctx.fillStyle = '#7a5a30';
          ctx.fillRect(x, y, w, h);
        }
      }
    }
  }
  // 그을음 · 얼룩
  blotches(ctx, W, H, rng, 6, 'rgba(10,10,10,0.35)', 20, 70);
  for (let i = 0; i < 8; i++) {
    const x = rng.range(0, W);
    const g = ctx.createLinearGradient(x, 0, x, H);
    g.addColorStop(0, 'rgba(0,0,0,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, rng.range(3, 10), H);
  }
  const map = toTexture(c);
  const emissive = toTexture(ec);
  return { map, emissive };
}

/** 나무 상자 판자 */
export function crateTexture(): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const rng = new Random(5);
  ctx.fillStyle = '#7b5d3a';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i % 2 ? '#6e5232' : '#84633e';
    ctx.fillRect(0, i * 32 + 2, S, 28);
  }
  speckle(ctx, S, S, rng, 800, 'rgba(255,230,190,0.12)', 'rgba(30,20,10,0.25)');
  ctx.strokeStyle = '#4a361f';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, S - 6, S - 6);
  ctx.beginPath(); ctx.moveTo(6, 6); ctx.lineTo(S - 6, S - 6); ctx.stroke();
  return toTexture(c);
}

/** 녹슨 금속 (드럼통 · 차량 부식) */
export function rustTexture(seed: number, base: string): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const rng = new Random(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  blotches(ctx, S, S, rng, 18, 'rgba(110,55,20,0.55)', 6, 26);
  blotches(ctx, S, S, rng, 10, 'rgba(50,25,10,0.5)', 4, 14);
  speckle(ctx, S, S, rng, 900, 'rgba(160,90,40,0.4)', 'rgba(20,10,5,0.35)');
  return toTexture(c);
}

/** 차량 도장: 단색 위 옅은 때 · 잔 긁힘 · 작은 녹 점 (rustTexture 는 얼룩이 커서 위장 무늬처럼 보였음) */
export function carPaintTexture(seed: number): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const rng = new Random(seed);
  ctx.fillStyle = '#d4d4d4';
  ctx.fillRect(0, 0, S, S);
  blotches(ctx, S, S, rng, 10, 'rgba(70,60,50,0.12)', 10, 30);
  blotches(ctx, S, S, rng, 6, 'rgba(110,60,25,0.35)', 1, 4);
  speckle(ctx, S, S, rng, 500, 'rgba(255,255,255,0.08)', 'rgba(30,25,20,0.12)');
  // 가는 긁힘
  ctx.strokeStyle = 'rgba(235,235,235,0.18)';
  ctx.lineWidth = 0.6;
  for (let i = 0; i < 8; i++) { const x = rng.range(0, S), y = rng.range(0, S); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + rng.range(-20, 20), y + rng.range(-4, 4)); ctx.stroke(); }
  return toTexture(c);
}

/** 바닥 데칼 (핏자국 · 기름 얼룩 · 탄 자국) */
export function decalTexture(kind: 'stain' | 'scorch' | 'blood'): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const rng = new Random(kind === 'stain' ? 3 : kind === 'scorch' ? 8 : 13);
  const color = kind === 'stain' ? 'rgba(10,10,12,0.35)' : kind === 'scorch' ? 'rgba(8,6,5,0.45)' : 'rgba(70,8,8,0.55)';
  for (let i = 0; i < 14; i++) {
    const a = rng.range(0, Math.PI * 2);
    const d = rng.range(0, kind === 'blood' ? 34 : 22);
    const x = S / 2 + Math.cos(a) * d;
    const y = S / 2 + Math.sin(a) * d;
    const r = rng.range(8, kind === 'blood' ? 18 : 34);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(0.7, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  textureSink?.push(t);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 경고 줄무늬 (노랑 · 검정) */
export function hazardTexture(): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  ctx.fillStyle = '#c9a227';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#1a1a1a';
  for (let i = -S; i < S * 2; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0); ctx.lineTo(i + 16, 0); ctx.lineTo(i + 16 - S, S); ctx.lineTo(i - S, S);
    ctx.fill();
  }
  const rng = new Random(4);
  speckle(ctx, S, S, rng, 600, 'rgba(255,255,255,0.1)', 'rgba(0,0,0,0.3)');
  return toTexture(c);
}

/** 다른 모듈에서 만든 텍스처도 이 맵 정리 목록에 넣음 */
export function setTextureSinkPush(t: THREE.Texture): void {
  textureSink?.push(t);
}

/** 녹슨 철제 셔터 (가로 골) */
export function shutterTexture(seed: number): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const rng = new Random(seed + 7);
  ctx.fillStyle = '#6b6e6c';
  ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 6) {
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, y, S, 2);
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(0, y + 4, S, 2);
  }
  blotches(ctx, S, S, rng, 10, 'rgba(110,55,20,0.4)', 4, 16);
  // 낙서 줄
  ctx.strokeStyle = rng.chance(0.5) ? 'rgba(180,40,40,0.55)' : 'rgba(40,90,160,0.55)';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(20, 70); ctx.bezierCurveTo(40, 30, 70, 100, 105, 55); ctx.stroke();
  speckle(ctx, S, S, rng, 300, 'rgba(255,255,255,0.06)', 'rgba(0,0,0,0.12)');
  return toTexture(c);
}

/** 벽 밑 그늘: 위쪽(벽 쪽)이 어둡고 바깥으로 옅어짐, 좌우 끝도 부드럽게 */
export function contactShadowTexture(): THREE.CanvasTexture {
  const W = 64, H = 64;
  const [c, ctx] = canvas(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.35, 'rgba(0,0,0,0.25)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'destination-in';
  const e = ctx.createLinearGradient(0, 0, W, 0);
  e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(0.08, 'rgba(0,0,0,1)'); e.addColorStop(0.92, 'rgba(0,0,0,1)'); e.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = e;
  ctx.fillRect(0, 0, W, H);
  return toTexture(c);
}

/**
 * 비주얼 개편 2단계: 바닥 데칼을 잡음 모양으로 (둥글고 흐린 '떠 있는 그림자 덩어리' 대신 가장자리가 불규칙하고 또렷한 얼룩).
 * 픽셀 단위로 만든다 — 바깥 테두리는 항상 투명 (사각형 경계 안 보이게)
 */
export type NoiseDecalKind = 'puddle' | 'oil' | 'stain' | 'scorch' | 'blood' | 'grime';
export function noiseDecal(kind: NoiseDecalKind, seed: number, size = 128): THREE.CanvasTexture {
  const S = size;
  const [c, ctx] = canvas(S, S);
  const img = ctx.createImageData(S, S);
  const rng = new Random(seed);
  const G = 64;
  const grid = new Float32Array((G + 1) * (G + 1));
  for (let i = 0; i < grid.length; i++) grid[i] = rng.next();
  const vn = (x: number, y: number) => {
    x = ((x % G) + G) % G; y = ((y % G) + G) % G;
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = grid[iy * (G + 1) + ix], b = grid[iy * (G + 1) + ix + 1], c2 = grid[(iy + 1) * (G + 1) + ix], d = grid[(iy + 1) * (G + 1) + ix + 1];
    return a + (b - a) * sx + (c2 - a) * sy + (a - b - c2 + d) * sx * sy;
  };
  const fbm = (x: number, y: number) => vn(x, y) * 0.5 + vn(x * 2.03 + 5.2, y * 2.03 + 1.7) * 0.28 + vn(x * 4.1 + 9.1, y * 4.1 + 3.3) * 0.14 + vn(x * 8.3 + 2.2, y * 8.3 + 7.7) * 0.08;
  const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const col: Record<NoiseDecalKind, [number, number, number]> = {
    puddle: [34, 38, 42], oil: [10, 10, 12], stain: [30, 26, 20], scorch: [12, 10, 9], blood: [62, 6, 6], grime: [44, 38, 28],
  };
  const [cr, cg, cb] = col[kind];
  // 데칼마다 무작위 오프셋 (같은 종류도 모양이 다르게)
  const ox = rng.range(0, 40), oy = rng.range(0, 40);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S - 0.5, v = y / S - 0.5;
    const r = Math.hypot(u, v) * 2; // 0 중심 → 1 가장자리
    const n = fbm(ox + u * 6, oy + v * 6);
    let a = 0, k = 1;
    if (kind === 'puddle') {
      const m = n - r * 0.75;
      a = sm(0.02, 0.05, m) * 0.42 + sm(0.02, 0.035, m) * (1 - sm(0.035, 0.09, m)) * 0.2; // 젖은 가장자리가 조금 더 진함
      k = 1 - fbm(ox + u * 20, oy + v * 20) * 0.25;
    } else if (kind === 'oil' || kind === 'stain') {
      const m = n - r * 0.8;
      a = sm(0.0, 0.05, m) * (kind === 'oil' ? 0.62 : 0.45);
      // 주변에 떨어진 작은 방울
      const d = fbm(ox + 30 + u * 22, oy + v * 22);
      a = Math.max(a, sm(0.72, 0.76, d) * (1 - sm(0.6, 0.95, r)) * 0.5);
      k = 0.8 + fbm(ox + u * 18, oy + v * 18) * 0.4;
    } else if (kind === 'scorch') {
      const ang = Math.atan2(v, u);
      const ray = vn(ang * 4 + 20 + ox, 3.3) * 0.5 + vn(ang * 11 + ox, 9.1) * 0.5; // 사방으로 뻗는 그을음 줄기
      const reach = 0.35 + ray * 0.6 + (n - 0.5) * 0.3;
      a = (1 - sm(reach * 0.35, reach, r)) * 0.85;
      a *= 0.75 + n * 0.35;
    } else if (kind === 'blood') {
      const m = n - r * 0.95;
      a = sm(0.0, 0.03, m) * 0.7;
      const d = fbm(ox + 50 + u * 26, oy + v * 26);
      a = Math.max(a, sm(0.74, 0.77, d) * (1 - sm(0.5, 0.9, r)) * 0.7);
    } else {
      const m = fbm(ox + u * 3.2, oy + v * 3.2);
      a = sm(0.35, 0.8, m) * (1 - sm(0.45, 1.0, r)) * 0.26;
      a *= 0.6 + fbm(ox + u * 16, oy + v * 16) * 0.7;
    }
    if (r > 0.98) a = 0;
    const i = (y * S + x) * 4;
    img.data[i] = cr * k; img.data[i + 1] = cg * k; img.data[i + 2] = cb * k; img.data[i + 3] = Math.max(0, Math.min(1, a)) * 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  textureSink?.push(t);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
