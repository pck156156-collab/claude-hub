/**
 * 장비 외형: 주인공 3D 모델(Animated Men, 정점 색 · 스킨 메시)에 장비를 실제로 입힌다.
 *
 * 방식 (애니메이션 · 래그돌을 그대로 따라가도록)
 * 1) 'mesh' — 몸 메시 자체를 바꾼다: 상의 · 바지 · 장갑 · 신발 영역의 정점 색(무늬 포함)과 굵기(뼈 축에서 바깥으로).
 *    같은 스킨 메시라서 달리기 · 사격 · 근접 · 사망 래그돌을 그대로 따라간다.
 * 2) 'shell' — 몸 메시 표면 일부(머리 윗부분 · 몸통)를 떼어 바깥으로 부풀린 껍질 메시. 원래 정점의 뼈 가중치를 그대로 써서
 *    같은 뼈대로 스킨한다 (모자 · 헬멧 · 조끼). 자체 제작 임시 모델.
 * 3) 'temp' — 뼈에 붙인 자체 제작 로우폴리 부품 (챙 · 고글 · 판 · 파우치 · 배낭 · 무릎 보호대). 임시 모델.
 *
 * 좌표: 모두 메시(휴식 자세) 공간. 뼈에 붙이는 부품은 boneInverse 로 뼈 지역 좌표로 바꿔 붙인다.
 * 성능: 껍질 · 부품 지오메트리는 장비별로 한 번 만들어 캐시(교체 시 재사용), 재질은 색별 공유. dispose 에서 모두 해제.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Look, SlotId } from '../meta/Equipment';
import { gearModel, type GearModel } from './GearModels';
import { BACKPACK_FITS, type BackpackFit } from './BackpackFit';

/** 비주얼 개편 5단계 (장비 착용 검증) 이전 모습: ?gear5=old */
/** 바지 접단 접힌 선 높이 (발바닥 기준, m): 부츠 색은 이 아래까지 */
const HEM_FOLD = 0.115;
const GEAR5 = typeof location === 'undefined' || !/[?&]gear5=old\b/.test(location.search);

export type OutfitLooks = Partial<Record<SlotId, Look>>;

/** 기본 옷 색 (장비 없음) */
export interface BaseColors { skin: number; shirt: number; pants: number }

const HAND_BONES = /^(Palm|MiddleHand|Fingers|Thumb1|Thumb2)[LR]$/;
const FINGER_BONES = /^(Fingers|Thumb2)[LR]$/;
const TORSO_BONES = /^(Body|Hips|Abdomen|Torso)$/;

interface Seg { a: THREE.Vector3; b: THREE.Vector3; sphere: boolean }

export class OutfitRenderer {
  private readonly pos: THREE.BufferAttribute;
  private readonly col: THREE.BufferAttribute;
  /** 원래 정점 위치 (메시 공간: 되돌릴 때) */
  private readonly orig: Float32Array;
  /** 원래 정점 위치 (몸 공간: y 위 · +z 앞, 대략 m 단위). 계산은 모두 이 공간에서 */
  private readonly base: Float32Array;
  /** 몸 공간 ↔ 메시 공간 (모델 파일마다 축 · 단위가 달라서: 이 모델은 메시가 z 위 · 1/100 단위) */
  private readonly toBody = new THREE.Matrix4();
  private readonly fromBody = new THREE.Matrix4();
  private readonly fixed: Float32Array;
  private readonly n: number;
  /** 정점별 주 뼈 번호 */
  private readonly dom: Int16Array;
  private readonly boneNames: string[];
  /** 뼈별 휴식 자세 위치 (메시 공간) */
  private readonly bonePos: THREE.Vector3[];
  private readonly segs: Seg[];
  private readonly headC = new THREE.Vector3();
  private headH = 0.2;
  private headMinY = 0;
  /** 머리 너비 · 깊이 (몸 공간) */
  private headW = 0.15;
  private headD = 0.18;
  private torsoBox = new THREE.Box3();
  private neckY = 0;
  private waistY = 0;
  /** 껍질 · 부품 캐시 (장비 외형 키 → 오브젝트) */
  private readonly cache = new Map<string, THREE.Object3D[]>();
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats = new Map<string, THREE.MeshStandardMaterial>();
  /** 지금 붙어 있는 슬롯별 오브젝트 */
  private readonly attached = new Map<SlotId, THREE.Object3D[]>();
  private current = '';

  constructor(
    private readonly mesh: THREE.SkinnedMesh,
    private readonly regions: ArrayLike<number>,
    private readonly colors: BaseColors,
    /** 정점별 명암 (새 주인공 모델). 피부 · 옷 · 바지 색칠에 곱한다 */
    private readonly shade?: Float32Array,
  ) {
    const g = mesh.geometry;
    this.pos = g.getAttribute('position') as THREE.BufferAttribute;
    this.col = g.getAttribute('color') as THREE.BufferAttribute;
    this.n = this.pos.count;
    this.orig = Float32Array.from(this.pos.array as ArrayLike<number>);
    // 모델 최상위(부모 없음) 기준 메시 변환 = 몸 공간 (모델이 장면에 붙기 전에 만든다)
    let top: THREE.Object3D = mesh;
    while (top.parent) top = top.parent;
    top.updateMatrixWorld(true);
    this.toBody.copy(mesh.matrixWorld);
    this.fromBody.copy(this.toBody).invert();
    this.base = new Float32Array(this.orig.length);
    const tv = new THREE.Vector3();
    for (let i = 0; i < this.n; i++) tv.fromArray(this.orig, i * 3).applyMatrix4(this.toBody).toArray(this.base, i * 3);
    this.fixed = Float32Array.from(this.col.array as ArrayLike<number>);
    const sk = mesh.skeleton;
    this.boneNames = sk.bones.map((b) => b.name);
    // 뼈 바인드 위치 (메시 공간 → 몸 공간). 노드 휴식 자세는 바인드 자세(T 자세)와 달라서 boneInverse 로 구한다.
    // bindMatrixInverse 는 'attached' 모드에서 매 프레임 바뀌므로 bindMatrix 를 직접 뒤집어 쓴다
    const m = new THREE.Matrix4(), bindInv = new THREE.Matrix4().copy(mesh.bindMatrix).invert();
    this.bonePos = sk.boneInverses.map((bi) => new THREE.Vector3().setFromMatrixPosition(m.copy(bi).invert().premultiply(bindInv)).applyMatrix4(this.toBody));
    const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    this.dom = new Int16Array(this.n);
    for (let i = 0; i < this.n; i++) {
      let best = 0, bw = -1;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
      this.dom[i] = best;
    }
    this.segs = this.boneNames.map((nm, i) => this.segmentFor(nm, i));
    this.measure();
  }

  /** 장비 외형 적용 (같은 조합이면 아무것도 안 함) */
  apply(looks: OutfitLooks): void {
    const key = JSON.stringify(looks);
    if (key === this.current) return;
    this.current = key;
    this.paintAndShape(looks);
    for (const slot of ['head', 'armor', 'back', 'legs', 'hands'] as SlotId[]) {
      for (const o of this.attached.get(slot) ?? []) o.removeFromParent();
      this.attached.delete(slot);
      const look = looks[slot];
      if (!look) continue;
      // 배낭은 조끼 두께에 따라 등 표면이 달라짐 → 조끼 외형을 함께 넘김 (캐시 키에도 포함)
      const objs = slot === 'back' ? this.partsFor(look, looks.armor) : this.partsFor(look);
      for (const o of objs) (o.userData.bone as THREE.Object3D ?? this.mesh.parent!).add(o);
      this.attached.set(slot, objs);
    }
  }

  /** 붙어 있는 장비 부품 수 (테스트 · 디버그) */
  /** 지금 붙은 장비 부품 전부 (껍질 메시 · 뼈 부품) */
  get parts(): THREE.Object3D[] { return [...this.attached.values()].flat(); }
  get partCount(): number { let c = 0; for (const l of this.attached.values()) c += l.length; return c; }

  dispose(): void {
    for (const l of this.attached.values()) for (const o of l) o.removeFromParent();
    this.attached.clear();
    this.cache.clear();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats.values()) m.dispose();
  }

  // ── 몸 메시: 색 · 무늬 · 굵기

  private paintAndShape(looks: OutfitLooks): void {
    const P = this.pos.array as Float32Array, C = this.col.array as Float32Array, B = this.base;
    P.set(this.orig);
    C.set(this.fixed);
    const c1 = new THREE.Color(), c2 = new THREE.Color(), c3 = new THREE.Color();
    const body = looks.body?.slot === 'body' ? looks.body : null;
    const legs = looks.legs?.slot === 'legs' ? looks.legs : null;
    const hands = looks.hands?.slot === 'hands' ? looks.hands : null;
    const feet = looks.feet?.slot === 'feet' ? looks.feet : null;
    const hardHead = looks.head?.slot === 'head' && (looks.head.kind === 'helmet' || looks.head.kind === 'hardhat' || (GEAR5 && looks.head.kind === 'beanie') || (looks.head.kind === 'cap' && !!gearModel(looks.head.model)));
    const hairCut = this.headMinY + this.headH * 0.64;
    // 모델 조끼 아래 몸통: 조끼 안쪽 면보다 바깥에 있는 셔츠 정점(어깨뼈 · 등)을 조끼 안으로 넣음 → 셔츠가 조끼 밖으로 비치지 않음
    const vestCap = looks.armor?.slot === 'armor' && gearModel(looks.armor.model) ? this.vestCap(looks.armor) : null;
    // 모델 조끼 아래 몸통 셔츠는 조끼 색에 맞춘 어두운 전투 셔츠로 (조끼 옆 · 겨드랑이 틈으로 밝은 셔츠가 비치지 않게)
    const under = vestCap && looks.armor?.slot === 'armor' ? new THREE.Color(looks.armor.color).lerp(new THREE.Color(0x15171a), 0.55) : null;
    const vy1 = this.vestRange[1], tcx = (this.torsoBox.min.x + this.torsoBox.max.x) / 2, tHalf = (this.torsoBox.max.x - this.torsoBox.min.x) / 2;
    const shirt = new THREE.Color(body?.color ?? this.colors.shirt), shirt2 = new THREE.Color(body?.color2 ?? body?.color ?? this.colors.shirt);
    const pants = new THREE.Color(legs?.color ?? this.colors.pants), pants2 = new THREE.Color(legs?.color2 ?? legs?.color ?? this.colors.pants);
    const skin = new THREE.Color(this.colors.skin);
    const v = new THREE.Vector3();
    const footMinY = this.footMinY();
    const sh = this.shade;
    const set = (i: number, c: THREE.Color) => { const s = sh && this.regions[i] < 3 ? sh[i] : 1; C[i * 3] = c.r * s; C[i * 3 + 1] = c.g * s; C[i * 3 + 2] = c.b * s; };
    const shoeV = [0, 0, 0];
    for (let tri = 0; tri < this.n; tri += 3) {
      // 삼각형 중심 (무늬는 면 단위: 로우폴리 평면 셰이딩과 어울림)
      const cx = (B[tri * 3] + B[tri * 3 + 3] + B[tri * 3 + 6]) / 3, cy = (B[tri * 3 + 1] + B[tri * 3 + 4] + B[tri * 3 + 7]) / 3, cz = (B[tri * 3 + 2] + B[tri * 3 + 5] + B[tri * 3 + 8]) / 3;
      for (let i = tri; i < tri + 3 && i < this.n; i++) {
        const r = this.regions[i], nm = this.boneNames[this.dom[i]];
        shoeV[i - tri] = 0;
        let bulk = 1;
        if (r === 0) {
          set(i, skin);
          if (hands && HAND_BONES.test(nm) && !(hands.fingerless && FINGER_BONES.test(nm))) { set(i, c1.set(hands.color)); bulk = hands.cuff ? 1 + (hands.cuff - 1) * 0.35 : 1.04; }
        } else if (r === 1) {
          set(i, pattern(body?.pattern, cx, cy, cz, shirt, shirt2, c3));
          if (under && cy < vy1 - 0.03 && (/^(Body|Hips|Abdomen|Torso|UpperLeg[LR])$/.test(nm) || (/^Shoulder[LR]$/.test(nm) && Math.abs(B[i * 3] - tcx) < tHalf * 0.9))) set(i, under);
          bulk = body?.bulk ?? 1;
          if (hands?.cuff && /^Palm[LR]$/.test(nm)) { set(i, c1.set(hands.color)); bulk = hands.cuff; }
        } else if (r === 2) {
          set(i, pattern(legs?.pattern, cx, cy, cz, pants, pants2, c3));
          bulk = legs?.bulk ?? 1;
          // 부츠: 정강이 아래쪽 (발목 쪽 boot 비율)
          if (!GEAR5 && feet && feet.boot > 0 && /^LowerLeg[LR]$/.test(nm)) {
            const t = this.along(i, v);
            if (t >= 1 - feet.boot) { set(i, c1.set(feet.color)); bulk = (feet.bulk ?? 1) * 1.04; shoeV[i - tri] = 1; }
          }
          if (feet && /^Foot[LR]$/.test(nm) && (!GEAR5 || feet.boot > 0)) { set(i, c1.set(feet.color)); bulk = feet.bulk ?? 1; shoeV[i - tri] = 1; }
        } else if (hardHead && nm === 'Head' && B[i * 3 + 1] > hairCut) {
          // 딱딱한 헬멧 아래 머리카락: 헬멧을 뚫고 나오지 않게 머리 쪽으로 눌러 넣음
          bulk = 0.82;
        } else if (feet && (/^Foot[LR]$/.test(nm) || /^LowerLeg[LR]$/.test(nm))) {
          // 원래 신발 (고정 색 영역): 밑창은 아래쪽 정점
          const y = B[i * 3 + 1];
          set(i, y < footMinY + 0.012 ? c2.set(feet.sole ?? feet.color) : c1.set(feet.color));
          bulk = feet.bulk ?? 1;
          shoeV[i - tri] = y < footMinY + 0.012 ? 2 : 1;
          // 5단계: 정강이의 검은 정점 = 바지의 찢어진 밑단 (신발이 아님). 부츠 안이 아니면 바지 색 그대로 → 신발 위 톱니 없앰
          // 부츠는 접단까지 부츠 색 (접단 윗선은 깨끗한 고리라 경계가 매끈), 운동화는 바지 색
          if (GEAR5 && y > footMinY + 0.045 && (!(feet.boot > 0) || cy > footMinY + HEM_FOLD) && this.fixed[i * 3] + this.fixed[i * 3 + 1] + this.fixed[i * 3 + 2] < 0.12) {
            set(i, pattern(legs?.pattern, cx, cy, cz, pants, pants2, c3));
            bulk = legs?.bulk ?? 1;
            shoeV[i - tri] = 0;
          }
        }
        // 원래 색 영역(r ≥ 3)의 푸른 셔츠 자락(찢어진 밑단)도 조끼 아래에선 전투 셔츠 색으로
        if (under && r >= 3 && /^(Hips|Abdomen|Torso|UpperLeg[LR])$/.test(nm) && B[i * 3 + 1] > this.waistY - 0.2 && (this.fixed[i * 3] + this.fixed[i * 3 + 1] + this.fixed[i * 3 + 2]) / 3 > 0.22 && this.fixed[i * 3 + 2] > this.fixed[i * 3] * 1.08) set(i, under);
        if (vestCap && bulk === 1 && /^(Body|Hips|Abdomen|Torso|Neck|Shoulder[LR])$/.test(nm)) {
          const o = vestCap(B[i * 3], B[i * 3 + 1], B[i * 3 + 2]);
          if (o) { const q = o.applyMatrix4(this.fromBody); P[i * 3] = q.x; P[i * 3 + 1] = q.y; P[i * 3 + 2] = q.z; continue; }
        }
        if (bulk !== 1) { const o = this.inflate(i, bulk).applyMatrix4(this.fromBody); P[i * 3] = o.x; P[i * 3 + 1] = o.y; P[i * 3 + 2] = o.z; }
      }
      // 5단계: 신발 · 부츠 경계 삼각형은 꼭짓점 색이 섞여 톱니가 생김 → 삼각형 안에서 많은 쪽 색으로 맞춤
      if (GEAR5 && feet && tri + 2 < this.n) {
        const k = (shoeV[0] ? 1 : 0) + (shoeV[1] ? 1 : 0) + (shoeV[2] ? 1 : 0);
        if (k === 1 || k === 2) {
          const want = k === 2;
          let src = -1;
          for (let j = 0; j < 3; j++) if (want ? shoeV[j] === 1 : !shoeV[j]) { src = tri + j; break; }
          if (src >= 0) for (let j = 0; j < 3; j++) if (!!shoeV[j] !== want) { const d = tri + j; C[d * 3] = C[src * 3]; C[d * 3 + 1] = C[src * 3 + 1]; C[d * 3 + 2] = C[src * 3 + 2]; }
        }
      }
    }
    this.pos.needsUpdate = true;
    this.col.needsUpdate = true;
    this.mesh.geometry.computeBoundingBox();
  }

  /**
   * 조끼 안쪽 한계: 몸통 축(몸 공간 cx, cz) 둘레를 높이 2.5cm × 각도 32칸으로 나눠, 칸마다 조끼 정점 반지름의 최댓값 - 두께.
   * 반환 함수는 그 한계보다 바깥인 몸 정점을 한계 - 여유 로 당긴 위치(몸 공간)를, 아니면 null 을 준다. 조끼가 없는 칸(팔 구멍 · 목)은 그대로.
   */
  /** 마지막으로 맞춘 모델 조끼의 높이 범위 (몸 공간) */
  private vestRange: [number, number] = [0, 0];

  private vestCap(armor: Look): ((x: number, y: number, z: number) => THREE.Vector3 | null) | null {
    const vest = this.partsFor(armor).find((o) => (o as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh | undefined;
    if (!vest) return null;
    const T = this.torsoBox, cx = (T.min.x + T.max.x) / 2, cz = (T.min.z + T.max.z) / 2;
    const pa = vest.geometry.getAttribute('position');
    const v = new THREE.Vector3();
    let y0 = Infinity, y1 = -Infinity;
    const pts: number[] = [];
    const vp: THREE.Vector3[] = [];
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(this.toBody);
      vp.push(v.clone()); pts.push(v.x, v.y, v.z); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    // 저폴리 조끼는 삼각형이 커서 정점만 보면 빈 칸이 생겨 셔츠가 뚫고 나옴 → 삼각형 면 위의 점도 뿌림
    const ix = vest.geometry.getIndex();
    const tri = ix ? ix.count : pa.count;
    for (let t = 0; t + 2 < tri; t += 3) {
      const a = vp[ix ? ix.getX(t) : t], b = vp[ix ? ix.getX(t + 1) : t + 1], c = vp[ix ? ix.getX(t + 2) : t + 2];
      const L = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      const N = Math.min(12, Math.ceil(L / 0.012));
      for (let i = 0; i <= N; i++) for (let j = 0; i + j <= N; j++) {
        const u = i / N, w = j / N, q = 1 - u - w;
        pts.push(a.x * q + b.x * u + c.x * w, a.y * q + b.y * u + c.y * w, a.z * q + b.z * u + c.z * w);
      }
    }
    this.vestRange = [y0, y1];
    const DY = 0.025, NA = 32, NY = Math.max(1, Math.ceil((y1 - y0) / DY));
    const hi = new Float32Array(NY * NA), lo = new Float32Array(NY * NA).fill(Infinity);
    const bin = (x: number, y: number, z: number): number => {
      const iy = Math.min(NY - 1, Math.max(0, Math.floor((y - y0) / DY)));
      const ia = Math.floor(((Math.atan2(z - cz, x - cx) + Math.PI) / (Math.PI * 2)) * NA) % NA;
      return iy * NA + ia;
    };
    for (let k = 0; k < pts.length; k += 3) {
      const b = bin(pts[k], pts[k + 1], pts[k + 2]), r = Math.hypot(pts[k] - cx, pts[k + 2] - cz);
      if (r > hi[b]) hi[b] = r;
      if (r < lo[b]) lo[b] = r;
    }
    const out = new THREE.Vector3();
    return (x, y, z) => {
      if (y < y0 + DY * 0.5 || y > y1 - DY * 0.5) return null;
      const b = bin(x, y, z);
      if (hi[b] <= 0) return null;
      // 조끼 두께의 절반 안쪽까지 (얇은 조끼도 최소 1.2cm 안)
      const cap = hi[b] - Math.max(0.014, (hi[b] - lo[b]) * 0.5) - 0.01;
      const r = Math.hypot(x - cx, z - cz);
      if (r <= cap || r < 1e-4) return null;
      const k = cap / r;
      return out.set(cx + (x - cx) * k, y, cz + (z - cz) * k);
    };
  }

  /** 정점 i 를 주 뼈 축(또는 머리 중심)에서 바깥으로 k 배 한 위치 (공유 벡터) */
  private inflate(i: number, k: number): THREE.Vector3 {
    const s = this.segs[this.dom[i]];
    const x = this.base[i * 3], y = this.base[i * 3 + 1], z = this.base[i * 3 + 2];
    const out = _v.set(x, y, z);
    if (s.sphere) {
      out.sub(s.a).multiplyScalar(k).add(s.a);
    } else {
      const d = _d.subVectors(s.b, s.a);
      const len2 = d.lengthSq() || 1;
      const t = _w.subVectors(out, s.a).dot(d) / len2;
      const axis = _w.copy(s.a).addScaledVector(d, t);
      out.sub(axis).multiplyScalar(k).add(axis);
    }
    return out;
  }

  /** 정점 i 가 주 뼈 축의 어디쯤인지 (0 = 뼈 시작, 1 = 다음 관절) */
  private along(i: number, v: THREE.Vector3): number {
    const s = this.segs[this.dom[i]];
    v.set(this.base[i * 3], this.base[i * 3 + 1], this.base[i * 3 + 2]);
    const d = _d.subVectors(s.b, s.a);
    return _w.subVectors(v, s.a).dot(d) / (d.lengthSq() || 1);
  }

  private segmentFor(name: string, i: number): Seg {
    const a = this.bonePos[i];
    const idx = (nm: string) => this.boneNames.indexOf(nm);
    const side = name.slice(-1);
    let j = -1;
    if (/^UpperLeg[LR]$/.test(name)) j = idx(`LowerLeg${side}`);
    else if (/^LowerLeg[LR]$/.test(name)) j = idx(`Foot${side}`);
    else if (TORSO_BONES.test(name)) j = idx('Neck');
    else if (name === 'Head') return { a: a.clone(), b: a.clone(), sphere: true };
    else {
      const bone = this.mesh.skeleton.bones[i];
      const child = bone.children.find((c) => (c as THREE.Bone).isBone && this.boneNames.includes(c.name));
      if (child) j = idx(child.name);
    }
    if (j >= 0 && this.bonePos[j].distanceToSquared(a) > 1e-8) return { a: a.clone(), b: this.bonePos[j].clone(), sphere: false };
    // 끝 뼈: 부모 → 자기 방향으로 연장
    const parent = this.mesh.skeleton.bones[i].parent;
    const pi = parent ? idx(parent.name) : -1;
    const dir = pi >= 0 ? a.clone().sub(this.bonePos[pi]) : new THREE.Vector3(0, 0.05, 0);
    if (dir.lengthSq() < 1e-8) dir.set(0, 0.05, 0);
    return { a: a.clone(), b: a.clone().add(dir.multiplyScalar(0.6)), sphere: false };
  }

  private measure(): void {
    const head = new THREE.Box3(), torso = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < this.n; i++) {
      const nm = this.boneNames[this.dom[i]];
      v.fromArray(this.base, i * 3);
      if (nm === 'Head') head.expandByPoint(v);
      if ((this.regions[i] === 1 || this.regions[i] === 4) && TORSO_BONES.test(nm)) torso.expandByPoint(v);
    }
    head.getCenter(this.headC);
    this.headH = head.max.y - head.min.y;
    this.headMinY = head.min.y;
    this.headW = head.max.x - head.min.x;
    this.headD = head.max.z - head.min.z;
    // 머리 중심은 아래턱 쪽이 아니라 머리통 가운데
    this.headC.y = head.min.y + this.headH * 0.55;
    this.torsoBox = torso;
    const neck = this.boneNames.indexOf('Neck');
    this.neckY = neck >= 0 ? this.bonePos[neck].y : torso.max.y;
    const ab = this.boneNames.indexOf('Abdomen');
    this.waistY = ab >= 0 ? this.bonePos[ab].y : torso.min.y;
    // 머리 껍질은 머리 중심 기준 구 확대
    const hi = this.boneNames.indexOf('Head');
    if (hi >= 0) this.segs[hi] = { a: this.headC.clone(), b: this.headC.clone(), sphere: true };
  }

  private footMinY(): number {
    let m = Infinity;
    for (let i = 0; i < this.n; i++) if (/^Foot[LR]$/.test(this.boneNames[this.dom[i]])) m = Math.min(m, this.base[i * 3 + 1]);
    return Number.isFinite(m) ? m : 0;
  }

  // ── 껍질 메시 · 부품

  private mat(color: number, opts: { emissive?: number; opacity?: number; metal?: number; smooth?: boolean } = {}): THREE.MeshStandardMaterial {
    const key = `${color}|${opts.emissive ?? 0}|${opts.opacity ?? 1}|${opts.metal ?? 0}|${opts.smooth ? 1 : 0}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: opts.metal ? 0.5 : 0.85, metalness: opts.metal ?? 0, flatShading: !opts.smooth, side: THREE.DoubleSide });
      if (opts.emissive) { m.emissive.setHex(opts.emissive); m.emissiveIntensity = 1.4; }
      if (opts.opacity !== undefined && opts.opacity < 1) { m.transparent = true; m.opacity = opts.opacity; m.depthWrite = false; }
      this.mats.set(key, m);
    }
    return m;
  }

  private geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }

  /** 모서리를 둥글린 상자 (천 · 판의 각진 느낌 줄이기) */
  private rbox(w: number, h: number, d: number): THREE.BufferGeometry {
    return new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.3);
  }

  /** 장비 외형 → 붙일 오브젝트 (캐시) */
  private partsFor(look: Look, armor?: Look): THREE.Object3D[] {
    const key = JSON.stringify(armor && look.slot === 'back' ? [look, armor] : look);
    let list = this.cache.get(key);
    if (!list) {
      list = look.slot === 'back' ? this.buildPack(look, armor) : this.build(look);
      for (const o of list) o.traverse((x) => { const mm = x as THREE.Mesh; if (mm.isMesh) { mm.castShadow = true; mm.receiveShadow = true; mm.frustumCulled = false; } });
      this.cache.set(key, list);
    }
    return list;
  }

  private build(look: Look): THREE.Object3D[] {
    const H = this.headH;
    switch (look.slot) {
      case 'head': {
        const cut = { cap: 0.6, beanie: 0.52, hardhat: 0.56, helmet: 0.5 }[look.kind];
        const k = { cap: 1.07, beanie: 1.1, hardhat: 1.16, helmet: 1.15 }[look.kind];
        const minY = this.headMinY + H * cut;
        const head = this.bone('Head');
        const hard = look.kind === 'helmet' || look.kind === 'hardhat';
        // 5단계: 비니는 머리 껍질(삐죽한 머리카락까지 부풀어 보임) 대신 머리를 감싸는 매끈한 니트 돔 + 머리에 붙는 접단
        if (GEAR5 && look.kind === 'beanie' && head) {
          // 아랫단은 눈썹 위 (머리 높이 62%), 위는 정수리보다 조금 솟게 (니트 모자의 끝이 살짝 뾰족)
          const top = this.headMinY + H, y0 = this.headMinY + H * 0.62;
          const g = new THREE.SphereGeometry(1, 20, 9, 0, Math.PI * 2, 0, Math.PI * 0.5);
          const gp = g.getAttribute('position') as THREE.BufferAttribute;
          for (let i = 0; i < gp.count; i++) { const y = gp.getY(i); gp.setY(i, y * (1 + 0.22 * y * y)); }
          g.computeVertexNormals();
          const dome = this.onBone(new THREE.Mesh(this.geo(g), this.mat(look.color)), head,
            new THREE.Vector3(this.headC.x, y0, this.headC.z - this.headD * 0.04), new THREE.Euler(-0.12, 0, 0), new THREE.Vector3(this.headW * 0.57, (top - y0) * 1.02, this.headD * 0.58));
          // 접단: 머리에 붙는 납작한 띠 (원통 옆면, 아래가 살짝 좁음)
          const cuff = this.onBone(new THREE.Mesh(this.geo(new THREE.CylinderGeometry(1.03, 1.0, 1, 28, 1, true)), this.mat(new THREE.Color(look.color).multiplyScalar(0.8).getHex())), head,
            new THREE.Vector3(this.headC.x, y0 + H * 0.045, this.headC.z - this.headD * 0.04), new THREE.Euler(-0.12, 0, 0), new THREE.Vector3(this.headW * 0.585, H * 0.11, this.headD * 0.595));
          return [dome, cuff];
        }
        // 천 모자(야구모자 · 비니)는 머리 모양을 따라가는 껍질, 딱딱한 헬멧 · 안전모는 머리에 맞춘 매끈한 돔
        const shell = hard
          ? this.onBone(new THREE.Mesh(this.geo(new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.5)), this.mat(look.color, { metal: look.kind === 'hardhat' ? 0.15 : 0.05, smooth: true })), head,
            new THREE.Vector3(this.headC.x, minY, this.headC.z - this.headD * 0.02), new THREE.Euler(), new THREE.Vector3(this.headW * 0.6, (this.headMinY + H - minY) * 1.12, this.headD * 0.6))
          : this.shell((i) => this.boneNames[this.dom[i]] === 'Head' && this.base[i * 3 + 1] >= minY, k, this.mat(look.color));
        const out: THREE.Object3D[] = [shell];
        const front = this.headFrontZ();
        // 5차: Higgsfield 헬멧 모델 (머리 윗부분을 덮고 바이저는 눈 높이까지)
        const gm = gearModel(look.model);
        if (gm && head) {
          // 안전모는 챙이 넓어 상자가 커야 하고, 눈을 가리지 않게 조금 위로
          // 격리부대 방호 헬멧: 얼굴 전체를 덮는 바이저 헬멧 → 턱 아래부터 머리 위까지
          // 야구모자: 이마(머리 높이 50%)에서 정수리 바로 위까지 머리에 붙게, 챙이 앞으로 나오도록 앞으로 0.23
          const [b0, t0, kw, kd] = look.kind === 'hardhat' ? [0.6, 1.22, 1.62, 1.62] : look.model === 'helmet_qrf' ? [-0.04, 1.12, 1.3, 1.34] : look.kind === 'cap' ? [0.5, 1.03, 1.08, 1.6] : [0.46, 1.17, 1.42, 1.38];
          const bottom = this.headMinY + H * b0, topY = this.headMinY + H * t0;
          return [this.fitRigid(gm, head, new THREE.Vector3(this.headC.x, (bottom + topY) / 2, this.headC.z + this.headD * (look.kind === 'cap' ? 0.23 : 0.02)), new THREE.Vector3(this.headW * kw, topY - bottom, this.headD * kd), 0)];
        }
        if (look.kind === 'cap') {
          // 챙: 앞쪽으로 납작한 반원판
          const g = this.geo(new THREE.CylinderGeometry(H * 0.36, H * 0.38, H * 0.025, 14, 1, false, -Math.PI / 2, Math.PI));
          out.push(this.onBone(new THREE.Mesh(g, this.mat(look.color)), head, new THREE.Vector3(this.headC.x, minY + H * 0.02, front - H * 0.12), new THREE.Euler(-0.12, 0, 0)));
        } else if (look.kind === 'hardhat') {
          const g = this.geo(new THREE.CylinderGeometry(1, 1.04, 0.05, 32));
          out.push(this.onBone(new THREE.Mesh(g, this.mat(look.color, { metal: 0.15, smooth: true })), head, new THREE.Vector3(this.headC.x, minY + H * 0.01, this.headC.z + this.headD * 0.06), new THREE.Euler(), new THREE.Vector3(this.headW * 0.78, H * 0.5, this.headD * 0.78)));
          const ridge = this.geo(new RoundedBoxGeometry(1, 1, 1, 2, 0.3));
          out.push(this.onBone(new THREE.Mesh(ridge, this.mat(look.color, { metal: 0.15, smooth: true })), head, new THREE.Vector3(this.headC.x, minY + (this.headMinY + H - minY) * 1.06, this.headC.z), new THREE.Euler(), new THREE.Vector3(this.headW * 0.14, H * 0.05, this.headD * 0.95)));
        } else if (look.kind === 'beanie') {
          const g = this.geo(new THREE.TorusGeometry(H * 0.5, H * 0.07, 6, 18));
          out.push(this.onBone(new THREE.Mesh(g, this.mat(look.color)), head, new THREE.Vector3(this.headC.x, minY + H * 0.04, this.headC.z), new THREE.Euler(Math.PI / 2, 0, 0)));
        } else if (look.kind === 'helmet') {
          // 테두리 + 앞 장치
          // 테두리: 돔 아랫단에 맞춘 타원 고리
          const rim = this.geo(new THREE.TorusGeometry(1, 0.045, 6, 32));
          out.push(this.onBone(new THREE.Mesh(rim, this.mat(look.color, { smooth: true })), head, new THREE.Vector3(this.headC.x, minY, this.headC.z - this.headD * 0.02), new THREE.Euler(Math.PI / 2, 0, 0), new THREE.Vector3(this.headW * 0.62, this.headD * 0.62, this.headW * 0.62)));
          const eyeY = this.headMinY + H * 0.56;
          if (look.extra === 'goggles') {
            const lens = this.geo(new THREE.BoxGeometry(H * 0.2, H * 0.12, H * 0.08));
            for (const sx of [-1, 1]) out.push(this.onBone(new THREE.Mesh(lens, this.mat(0x6fa8c8, { metal: 0.6 })), head, new THREE.Vector3(this.headC.x + sx * H * 0.13, minY + H * 0.12, front + H * 0.02)));
            const band = this.geo(new THREE.BoxGeometry(H * 0.5, H * 0.07, H * 0.05));
            out.push(this.onBone(new THREE.Mesh(band, this.mat(look.accent ?? 0x1c1c1c)), head, new THREE.Vector3(this.headC.x, minY + H * 0.12, front - H * 0.01)));
          } else if (look.extra === 'nvg') {
            const mount = this.geo(new THREE.BoxGeometry(H * 0.18, H * 0.14, H * 0.12));
            out.push(this.onBone(new THREE.Mesh(mount, this.mat(0x1a1a1a)), head, new THREE.Vector3(this.headC.x, minY + H * 0.16, front + H * 0.06)));
            const tube = this.geo(new THREE.CylinderGeometry(H * 0.07, H * 0.08, H * 0.22, 8));
            for (const sx of [-1, 1]) out.push(this.onBone(new THREE.Mesh(tube, this.mat(0x202020)), head, new THREE.Vector3(this.headC.x + sx * H * 0.1, eyeY + H * 0.08, front + H * 0.18), new THREE.Euler(Math.PI / 2, 0, 0)));
            const glow = this.geo(new THREE.CircleGeometry(H * 0.06, 8));
            for (const sx of [-1, 1]) out.push(this.onBone(new THREE.Mesh(glow, this.mat(look.accent ?? 0x55ff99, { emissive: look.accent ?? 0x55ff99 })), head, new THREE.Vector3(this.headC.x + sx * H * 0.1, eyeY + H * 0.08, front + H * 0.295)));
          } else if (look.extra === 'visor') {
            // 반투명 안면 가리개 + 호흡기
            const g = this.geo(new THREE.SphereGeometry(H * 0.6, 14, 8, Math.PI * 0.12, Math.PI * 0.76, Math.PI * 0.4, Math.PI * 0.3));
            out.push(this.onBone(new THREE.Mesh(g, this.mat(look.accent ?? 0xff8a1f, { opacity: 0.55, metal: 0.4 })), head, new THREE.Vector3(this.headC.x, this.headC.y, this.headC.z)));
            const can = this.geo(new THREE.CylinderGeometry(H * 0.09, H * 0.1, H * 0.12, 8));
            out.push(this.onBone(new THREE.Mesh(can, this.mat(0x2a2a2a)), head, new THREE.Vector3(this.headC.x, this.headMinY + H * 0.2, front + H * 0.06), new THREE.Euler(Math.PI / 2, 0, 0)));
          }
        }
        return out;
      }
      case 'armor': {
        // 5차: Higgsfield 조끼 모델이 있으면 몸에 맞춰 입힌 스킨 메시 하나로
        const gm = gearModel(look.model);
        if (gm) return [this.fitVest(gm, look.kind, look.model)];
        const k = look.kind === 'soft' ? 1.1 : 1.15;
        const top = this.neckY - (this.neckY - this.waistY) * 0.12;
        const bottom = this.waistY - (this.neckY - this.waistY) * 0.12;
        const shell = this.shell((i) => (this.regions[i] === 1 || this.regions[i] === 4) && TORSO_BONES.test(this.boneNames[this.dom[i]]) && this.base[i * 3 + 1] <= top && this.base[i * 3 + 1] >= bottom, k, this.mat(look.color));
        const out: THREE.Object3D[] = [shell];
        const T = this.torsoBox, W = T.max.x - T.min.x, D = T.max.z - T.min.z, cx = (T.min.x + T.max.x) / 2;
        const chestY = (top + this.waistY) / 2 + (top - this.waistY) * 0.15;
        const torso = this.bone('Torso'), abdomen = this.bone('Abdomen') ?? torso;
        if (look.kind === 'soft' && look.accent !== undefined) {
          const patch = this.geo(new THREE.BoxGeometry(W * 0.42, W * 0.12, D * 0.06));
          out.push(this.onBone(new THREE.Mesh(patch, this.mat(look.accent)), torso, new THREE.Vector3(cx, chestY + W * 0.08, T.max.z * k + D * 0.04)));
        }
        if (look.kind !== 'soft') {
          // 앞 · 뒤 판 + 배 파우치
          const plate = this.geo(this.rbox(W * 0.6, (top - this.waistY) * 0.6, D * 0.1));
          out.push(this.onBone(new THREE.Mesh(plate, this.mat(look.color)), torso, new THREE.Vector3(cx, chestY + (top - this.waistY) * 0.06, T.max.z * k - D * 0.01)));
          out.push(this.onBone(new THREE.Mesh(plate, this.mat(look.color)), torso, new THREE.Vector3(cx, chestY + (top - this.waistY) * 0.06, T.min.z * k + D * 0.01)));
          const pouch = this.geo(this.rbox(W * 0.19, W * 0.22, D * 0.2));
          for (const sx of [-1, 0, 1]) out.push(this.onBone(new THREE.Mesh(pouch, this.mat(look.accent ?? look.color)), abdomen!, new THREE.Vector3(cx + sx * W * 0.22, this.waistY + (top - this.waistY) * 0.12, T.max.z * k + D * 0.04)));
        }
        if (look.kind === 'heavy') {
          // 어깨 보호대 (위팔에) · 목 보호대
          const pad = this.geo(new THREE.SphereGeometry(W * 0.2, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2));
          for (const s of ['L', 'R']) {
            const arm = this.bone(`UpperArm${s}`);
            const ai = this.boneNames.indexOf(`UpperArm${s}`);
            if (!arm || ai < 0) continue;
            const p = this.bonePos[ai];
            out.push(this.onBone(new THREE.Mesh(pad, this.mat(look.accent ?? look.color)), arm, new THREE.Vector3(p.x + Math.sign(p.x - cx) * W * 0.06, p.y - W * 0.02, p.z), new THREE.Euler(0, 0, -Math.sign(p.x - cx) * 0.5), new THREE.Vector3(1.1, 0.8, 1.1)));
          }
          const collar = this.geo(new THREE.TorusGeometry(W * 0.24, W * 0.06, 5, 14, Math.PI * 1.3));
          out.push(this.onBone(new THREE.Mesh(collar, this.mat(look.color)), torso, new THREE.Vector3(cx, top + W * 0.02, (T.min.z + T.max.z) / 2), new THREE.Euler(Math.PI / 2, 0, Math.PI * 1.35)));
          if (look.accent !== undefined) {
            const strip = this.geo(new THREE.BoxGeometry(W * 0.5, W * 0.045, D * 0.04));
            out.push(this.onBone(new THREE.Mesh(strip, this.mat(look.accent, { emissive: look.accent })), torso, new THREE.Vector3(cx, chestY + (top - this.waistY) * 0.22, T.max.z * k + D * 0.05)));
          }
        }
        return out;
      }
      case 'back': return this.buildPack(look);
      case 'legs': {
        if (look.kneepads === undefined) return [];
        const out: THREE.Object3D[] = [];
        const pad = this.geo(new THREE.SphereGeometry(1, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2));
        for (const s of ['L', 'R']) {
          const ki = this.boneNames.indexOf(`LowerLeg${s}`);
          const lower = this.bone(`LowerLeg${s}`);
          if (ki < 0 || !lower) continue;
          const knee = this.bonePos[ki];
          const r = this.legRadius(ki) * (look.bulk ?? 1);
          out.push(this.onBone(new THREE.Mesh(pad, this.mat(look.kneepads)), lower, new THREE.Vector3(knee.x, knee.y - r * 0.6, knee.z - r * 0.92), new THREE.Euler(-Math.PI / 2, 0, 0), new THREE.Vector3(r * 0.75, r * 0.4, r * 0.95)));
        }
        return out;
      }
      default: return [];
    }
  }

  private buildPack(look: Extract<Look, { slot: 'back' }>, armor?: Look): THREE.Object3D[] {
    const T = this.torsoBox, W = T.max.x - T.min.x, cx = (T.min.x + T.max.x) / 2;
    const torso = this.bone('Torso');
    if (!torso) return [];
    // 5차: Higgsfield 배낭 모델 (등판이 등에 붙게, 어깨 아래 → 허리 위)
    const gm = gearModel(look.model);
    const fit = look.model ? BACKPACK_FITS[look.model] : undefined;
    if (gm && fit) {
      const out: THREE.Object3D[] = [this.fitPack(gm, fit, torso, armor)];
      if (fit.strap) out.push(this.packStraps(fit.strap, armor));
      return out;
    }
    // 등에 살짝 파묻히게 (자세가 바뀌어도 틈이 보이지 않도록)
    const backZ = T.min.z + W * 0.06;
    const midY = (this.neckY + this.waistY) / 2;
    const m = this.mat(look.color), a = this.mat(look.accent ?? 0x1b1c1c);
    const out: THREE.Object3D[] = [];
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat = m) =>
      out.push(this.onBone(new THREE.Mesh(this.geo(this.rbox(w, h, d)), mat), torso, new THREE.Vector3(x, y, z)));
    const cyl = (r: number, h: number, x: number, y: number, z: number, rot: THREE.Euler, mat = a, seg = 10) =>
      out.push(this.onBone(new THREE.Mesh(this.geo(new THREE.CylinderGeometry(r, r, h, seg)), mat), torso, new THREE.Vector3(x, y, z), rot));
    // 어깨끈은 없음: 몸에 붙지 않고 떠 보여서 뺐다 (사용자 요청)
    switch (look.kind) {
      case 'daypack': {
        const d = W * 0.32;
        box(W * 0.62, W * 0.74, d, cx, midY, backZ - d / 2);
        cyl(W * 0.12, W * 0.62, cx, midY + W * 0.44, backZ - d * 0.5, new THREE.Euler(0, 0, Math.PI / 2));
        break;
      }
      case 'hiking': {
        const d = W * 0.4;
        box(W * 0.62, W * 1.05, d, cx, midY + W * 0.12, backZ - d / 2);
        box(W * 0.66, W * 0.16, d * 1.05, cx, midY + W * 0.7, backZ - d / 2, a);
        cyl(W * 0.13, W * 0.68, cx, midY - W * 0.48, backZ - d * 0.55, new THREE.Euler(0, 0, Math.PI / 2), this.mat(0x2a6a3a));
        box(W * 0.3, W * 0.3, d * 0.3, cx, midY - W * 0.05, backZ - d - d * 0.12, a);
        break;
      }
      case 'military': {
        const d = W * 0.46;
        box(W * 0.72, W * 0.95, d, cx, midY + W * 0.05, backZ - d / 2);
        for (const sx of [-1, 1]) box(W * 0.16, W * 0.42, d * 0.7, cx + sx * W * 0.44, midY - W * 0.08, backZ - d / 2, a);
        box(W * 0.4, W * 0.32, d * 0.25, cx, midY - W * 0.05, backZ - d - d * 0.1, a);
        cyl(W * 0.14, W * 0.78, cx, midY + W * 0.6, backZ - d * 0.5, new THREE.Euler(0, 0, Math.PI / 2), this.mat(0x2f3326));
        break;
      }
      case 'radio': {
        const d = W * 0.36;
        box(W * 0.6, W * 0.8, d, cx, midY, backZ - d / 2);
        box(W * 0.36, W * 0.3, d * 0.3, cx, midY + W * 0.12, backZ - d - d * 0.12, this.mat(0x1a1a1a));
        box(W * 0.08, W * 0.05, d * 0.06, cx + W * 0.1, midY + W * 0.12, backZ - d - d * 0.29, this.mat(look.accent ?? 0x6fd8ff, { emissive: look.accent ?? 0x6fd8ff }));
        cyl(W * 0.012, W * 1.3, cx + W * 0.22, midY + W * 0.95, backZ - d * 0.6, new THREE.Euler(0.12, 0, -0.08), this.mat(0x111111), 5);
        break;
      }
      case 'tanks': {
        const r = W * 0.17;
        for (const sx of [-1, 1]) {
          cyl(r, W * 1.0, cx + sx * r * 1.08, midY + W * 0.02, backZ - r * 1.05, new THREE.Euler(0, 0, 0), m, 12);
          cyl(r * 0.45, W * 0.1, cx + sx * r * 1.08, midY + W * 0.57, backZ - r * 1.05, new THREE.Euler(0, 0, 0), this.mat(0x3a3a3a, { metal: 0.6 }), 8);
        }
        box(W * 0.74, W * 0.12, r * 1.2, cx, midY - W * 0.3, backZ - r * 0.95, a);
        box(W * 0.74, W * 0.12, r * 1.2, cx, midY + W * 0.32, backZ - r * 0.95, a);
        break;
      }
    }
    return out;
  }

  /**
   * 5차: Higgsfield 조끼 모델을 몸통에 맞춘다.
   * 1) 상자 맞춤: 너비 · 깊이는 몸통보다 조금 크게, 높이는 목 아래 → 허리띠 아래
   * 2) 뚫림 방지: 같은 높이의 몸 표면(가장 가까운 몸 정점의 축 거리)보다 안쪽이면 바깥으로 밀어냄
   * 3) 가중치: 가장 가까운 몸통 · 어깨 정점의 뼈 가중치를 그대로 → 허리를 굽히거나 돌려도 같이 움직임 (스킨 메시)
   */
  private fitVest(model: GearModel, kind: Extract<Look, { slot: 'armor' }>['kind'] = 'heavy', id?: string): THREE.SkinnedMesh {
    const T = this.torsoBox, W = T.max.x - T.min.x, D = T.max.z - T.min.z;
    const cx = (T.min.x + T.max.x) / 2, cz = (T.min.z + T.max.z) / 2;
    const span = this.neckY - this.waistY;
    const top = this.neckY + span * 0.07, bottom = this.waistY - span * 0.1;
    const g = this.geo(model.geometry.clone());
    g.computeBoundingBox();
    const bb = g.boundingBox!, c = new THREE.Vector3();
    bb.getCenter(c);
    // 얇은 조끼는 몸에 더 붙게, 무거운 장갑은 두껍게
    // 중장갑(vest_heavy)은 모델 너비에 어깨 보호대가 포함돼 몸통 부분이 좁아짐 → 더 넓혀 등 · 어깨뼈를 덮게
    const [kx, kz] = id === 'vest_heavy' ? [1.42, 1.34] : ({ soft: [1.04, 1.16], plate: [1.08, 1.24], heavy: [1.1, 1.28] } as const)[kind];
    const s = new THREE.Vector3(W * kx / (bb.max.x - bb.min.x), (top - bottom) / (bb.max.y - bb.min.y), D * kz / (bb.max.z - bb.min.z));
    const pos = g.getAttribute('position') as THREE.BufferAttribute, nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const n = pos.count;
    // 몸 쪽 후보 정점: 몸통 · 목 (어깨뼈는 제외 — 팔을 앞으로 내밀면 어깨뼈가 앞으로 돌아 조끼 등판 위쪽이 몸 안으로 끌려 들어가 셔츠가 비쳐 보였음)
    const cand: number[] = [];
    for (let i = 0; i < this.n; i++) if (/^(Body|Hips|Abdomen|Torso|Neck)$/.test(this.boneNames[this.dom[i]])) cand.push(i);
    const src = this.mesh.geometry;
    const si = src.getAttribute('skinIndex') as THREE.BufferAttribute, sw = src.getAttribute('skinWeight') as THREE.BufferAttribute;
    const SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4);
    const B = this.base, v = new THREE.Vector3(), nm = new THREE.Vector3();
    const nmat = new THREE.Matrix3().getNormalMatrix(this.fromBody);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).sub(c).multiply(s);
      v.x += cx; v.y += (top + bottom) / 2; v.z += cz;
      let best = -1, bd = Infinity;
      for (const j of cand) {
        const dx = B[j * 3] - v.x, dy = B[j * 3 + 1] - v.y, dz = B[j * 3 + 2] - v.z;
        const d = dx * dx + dy * dy * 2 + dz * dz;
        if (d < bd) { bd = d; best = j; }
      }
      if (best >= 0) {
        const rb = Math.hypot(B[best * 3] - cx, B[best * 3 + 2] - cz), rx = v.x - cx, rz = v.z - cz, rv = Math.hypot(rx, rz);
        const want = rb + 0.018;
        if (rv > 1e-4 && rv < want) { v.x = cx + rx / rv * want; v.z = cz + rz / rv * want; }
        for (let k = 0; k < 4; k++) { SI[i * 4 + k] = si.getComponent(best, k); SW[i * 4 + k] = sw.getComponent(best, k); }
      }
      v.applyMatrix4(this.fromBody);
      pos.setXYZ(i, v.x, v.y, v.z);
      if (nor) { nm.fromBufferAttribute(nor, i).divide(s).applyMatrix3(nmat).normalize(); nor.setXYZ(i, nm.x, nm.y, nm.z); }
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4));
    if (!nor) g.computeVertexNormals();
    const m = new THREE.SkinnedMesh(g, model.material);
    m.name = 'gear-model';
    m.bind(this.mesh.skeleton, this.mesh.bindMatrix);
    return m;
  }

  /** 배낭 착용 결과 (테스트 · 보고용): 모델별 균일 스케일 · 위치 */
  readonly packInfo = new Map<string, { scale: number; height: number; width: number; depth: number; top: number; backZ: number; panelZ: number }>();

  /**
   * 배낭을 등에 메운다 (BackpackFit 설정값 기준).
   * 1) 모델을 설정 회전으로 돌림 (등판이 몸 쪽 +Z)
   * 2) 균일 스케일: 높이 기준, 어깨 너비를 넘으면 줄임 → 디자인 비율 그대로
   * 3) 등판 접촉면(몸 쪽 정점 85% 지점, 고리 · 끈 끝 같은 튀어나온 점 제외)을 몸 · 조끼 등 표면에 맞춤
   * 4) 몸통 뼈에 붙임 → 걷기 · 달리기 · 사격 · 재장전 · 사망 래그돌을 그대로 따라감
   */
  private fitPack(model: GearModel, fit: BackpackFit, torso: THREE.Object3D, armor?: Look): THREE.Object3D {
    const T = this.torsoBox, W = T.max.x - T.min.x, cx = (T.min.x + T.max.x) / 2;
    const R = new THREE.Quaternion().setFromEuler(new THREE.Euler(...fit.rotation));
    const pos = model.geometry.getAttribute('position');
    const v = new THREE.Vector3();
    const bb = new THREE.Box3();
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyQuaternion(R); bb.expandByPoint(v); pts.push(v.clone()); }
    const size = bb.getSize(new THREE.Vector3());
    let s = fit.height / size.y;
    if (size.x * s > W * fit.maxWidth) s = (W * fit.maxWidth) / size.x;
    // 등판 접촉면: 가방 높이 가운데 60% 구간 정점들의 z 상위 15% 지점 (몸 쪽)
    const mid = pts.filter((p) => p.y > bb.min.y + size.y * 0.2 && p.y < bb.max.y - size.y * 0.2).map((p) => p.z).sort((a, b) => a - b);
    const panelZ = mid.length ? mid[Math.floor(mid.length * 0.85)] : bb.max.z;
    const topY = this.neckY + fit.top;
    const botY = topY - size.y * s;
    const backZ = this.backSurfaceZ(botY, topY, W * 0.28, armor);
    // 몸 공간 위치: 윗면 = topY, 좌우 가운데 = 몸통 가운데, 등판 접촉면 = 등 표면 - backContact
    const p = new THREE.Vector3(
      cx - ((bb.min.x + bb.max.x) / 2) * s + fit.offset[0],
      topY - bb.max.y * s + fit.offset[1],
      backZ - fit.backContact - panelZ * s + fit.offset[2],
    );
    const inner = new THREE.Mesh(model.geometry, model.material);
    inner.name = 'gear-model';
    inner.quaternion.copy(R);
    inner.scale.setScalar(s);
    const holder = new THREE.Group();
    holder.add(inner);
    this.packInfo.set(fit.modelId, { scale: +s.toFixed(4), height: +(size.y * s).toFixed(3), width: +(size.x * s).toFixed(3), depth: +(size.z * s).toFixed(3), top: +topY.toFixed(3), backZ: +backZ.toFixed(3), panelZ: +(panelZ * s).toFixed(3) });
    return this.onBone(holder, torso, p);
  }

  /**
   * 어깨끈: 몸 표면을 따라가는 매끈한 띠 (좌우 각 1개).
   * x = 몸통 가운데 ± W*0.21 단면에서 몸 정점의 (y,z) 윤곽을 잡고, 어깨 위 중심에서 각도별로 가장 바깥 점을 찾아
   * 등(가방 윗부분 아래) → 어깨 위 → 가슴(목 - frontDrop)까지 길을 만든다. 정점마다 가장 가까운 몸 정점의 뼈 가중치를 복사 →
   * 팔 · 몸통 · 숨쉬기 움직임을 몸과 똑같이 따라가 뚫거나 뜨지 않음.
   */
  private packStraps(st: { color: number; width: number; frontDrop: number }, armor?: Look): THREE.Object3D {
    const T = this.torsoBox, W = T.max.x - T.min.x, cx = (T.min.x + T.max.x) / 2, cz = (T.min.z + T.max.z) / 2;
    const B = this.base, span = this.neckY - this.waistY;
    const src = this.mesh.geometry;
    const si = src.getAttribute('skinIndex') as THREE.BufferAttribute, sw = src.getAttribute('skinWeight') as THREE.BufferAttribute;
    const P: number[] = [], SI: number[] = [], SW: number[] = [], IDX: number[] = [];
    const cy = this.neckY - span * 0.12; // 어깨 단면의 중심 (각도 기준)
    const N = 40, lift = 0.008;
    for (const side of [-1, 1]) {
      const sx = cx + side * W * 0.21;
      // 단면 윤곽: 몸통 · 어깨 · 목 정점 중 x 가 sx 근처
      const prof: number[] = [];
      for (let i = 0; i < this.n; i++) {
        if (Math.abs(B[i * 3] - sx) > 0.018) continue;
        if (!/^(Torso|Abdomen|Neck|Shoulder[LR]|UpperArm[LR])$/.test(this.boneNames[this.dom[i]])) continue;
        prof.push(i);
      }
      // 조끼를 입었으면 같은 단면의 조끼 정점도 윤곽에 넣음 → 끈이 조끼 안으로 파묻히지 않고 조끼 위로 지나감
      const vest: [number, number][] = [];
      if (armor) {
        const v = new THREE.Vector3();
        for (const o of this.partsFor(armor)) {
          const m = o as THREE.SkinnedMesh;
          if (!m.isSkinnedMesh) continue;
          const pa = m.geometry.getAttribute('position');
          for (let i = 0; i < pa.count; i++) {
            v.fromBufferAttribute(pa, i).applyMatrix4(this.toBody);
            if (Math.abs(v.x - sx) <= 0.025) vest.push([v.y - cy, v.z - cz]);
          }
        }
      }
      // 각도: 0 = 위, -π/2 = 뒤(-z), +π/2 = 앞(+z). 뒤 아래 → 앞 아래
      // 각도별 가장 바깥 점(반지름) → 비어 있으면 이웃으로 채우고, 오목한 곳에서 띠가 들쭉날쭉하지 않게 펴기
      const angs: number[] = [], rad: number[] = [], idx: number[] = [];
      for (let k = 0; k <= N; k++) {
        const ang = -2.3 + (k / N) * 4.4;
        const dy = Math.cos(ang), dz = Math.sin(ang);
        let best = -1, bd = 0;
        for (const i of prof) {
          const y = B[i * 3 + 1] - cy, z = B[i * 3 + 2] - cz;
          const along = y * dy + z * dz, perp = Math.abs(-y * dz + z * dy);
          if (along <= 0 || perp > 0.025) continue;
          if (along > bd) { bd = along; best = i; }
        }
        if (best >= 0) for (const [y, z] of vest) {
          const along = y * dy + z * dz, perp = Math.abs(-y * dz + z * dy);
          if (along > bd && perp <= 0.03) bd = along;
        }
        angs.push(ang); rad.push(best < 0 ? NaN : bd); idx.push(best);
      }
      for (let k = 0; k <= N; k++) if (Number.isNaN(rad[k])) { let j = 1; while (j <= N) { const a2 = rad[k - j], b2 = rad[k + j]; if (a2 === a2 && a2 !== undefined) { rad[k] = a2; idx[k] = idx[k - j]; break; } if (b2 === b2 && b2 !== undefined) { rad[k] = b2; idx[k] = idx[k + j]; break; } j++; } }
      const dil = rad.map((_, k) => Math.max(rad[Math.max(0, k - 1)], rad[k], rad[Math.min(N, k + 1)]));
      const sm = dil.map((_, k) => (dil[Math.max(0, k - 1)] + dil[k] * 2 + dil[Math.min(N, k + 1)]) / 4);
      const ring: { i: number; y: number; z: number }[] = [];
      for (let k = 0; k <= N; k++) {
        if (idx[k] < 0) continue;
        const dy = Math.cos(angs[k]), dz = Math.sin(angs[k]);
        const y = cy + dy * (sm[k] + lift), z = cz + dz * (sm[k] + lift);
        // 등 쪽은 가방 위쪽 안까지만, 앞쪽은 가슴까지만
        if (dz < 0 && y < this.neckY - span * 0.34) continue;
        if (dz > 0 && y < this.neckY - st.frontDrop) continue;
        ring.push({ i: idx[k], y, z });
      }
      const base = P.length / 3;
      for (const r of ring) {
        for (const ox of [-st.width / 2, st.width / 2]) {
          const v = new THREE.Vector3(sx + ox, r.y, r.z).applyMatrix4(this.fromBody);
          P.push(v.x, v.y, v.z);
          for (let c = 0; c < 4; c++) { SI.push(si.getComponent(r.i, c)); SW.push(sw.getComponent(r.i, c)); }
        }
      }
      for (let k = 0; k + 1 < ring.length; k++) {
        const a = base + k * 2;
        IDX.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = this.geo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4));
    g.setIndex(IDX);
    g.computeVertexNormals();
    const mat = this.mat(st.color).clone(); mat.side = THREE.DoubleSide;
    const m = new THREE.SkinnedMesh(g, mat);
    m.name = 'gear-strap';
    m.bind(this.mesh.skeleton, this.mesh.bindMatrix);
    return m;
  }

  /**
   * 몸 공간에서 높이 y0~y1, 몸통 가운데 ±halfW 안의 등 표면 z (가장 뒤쪽 = 최솟값).
   * 조끼를 입었으면 조끼(스킨 메시: 모델 조끼 · 껍질 조끼)의 등 표면까지 포함.
   */
  private backSurfaceZ(y0: number, y1: number, halfW: number, armor?: Look): number {
    const T = this.torsoBox, cx = (T.min.x + T.max.x) / 2, B = this.base;
    const ya = Math.max(y0, this.waistY - 0.05), yb = Math.min(y1, this.neckY);
    const zs: number[] = [];
    for (let i = 0; i < this.n; i++) {
      const y = B[i * 3 + 1];
      if (y < ya || y > yb || Math.abs(B[i * 3] - cx) > halfW || !TORSO_BONES.test(this.boneNames[this.dom[i]])) continue;
      zs.push(B[i * 3 + 2]);
    }
    if (armor) {
      const v = new THREE.Vector3();
      for (const o of this.partsFor(armor)) {
        const m = o as THREE.SkinnedMesh;
        if (!m.isSkinnedMesh) continue;
        const pa = m.geometry.getAttribute('position');
        for (let i = 0; i < pa.count; i++) {
          v.fromBufferAttribute(pa, i).applyMatrix4(this.toBody);
          if (v.y < ya || v.y > yb || Math.abs(v.x - cx) > halfW) continue;
          zs.push(v.z);
        }
      }
    }
    if (!zs.length) return T.min.z;
    zs.sort((a, b) => a - b);
    // 맨 뒤 5% 는 튀어나온 점(주름 · 고리)일 수 있어 제외
    return zs[Math.floor(zs.length * 0.05)];
  }

  /** 5차: 장비 모델을 상자(몸 공간 중심 · 크기)에 맞춰 뼈에 붙인다 (헬멧 · 배낭: 관절 변형이 필요 없는 단단한 장비) */
  private fitRigid(model: GearModel, bone: THREE.Object3D, center: THREE.Vector3, size: THREE.Vector3, yaw: number): THREE.Object3D {
    const g = model.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox!, c = new THREE.Vector3(), sz = new THREE.Vector3();
    bb.getCenter(c); bb.getSize(sz);
    // 돌린 뒤의 크기로 맞춤 (180° 면 x · z 그대로)
    const inner = new THREE.Mesh(g, model.material);
    inner.name = 'gear-model';
    inner.position.copy(c).negate();
    const wrap = new THREE.Group();
    wrap.add(inner);
    wrap.rotation.y = yaw;
    const holder = new THREE.Group();
    holder.add(wrap);
    const s = new THREE.Vector3(size.x / sz.x, size.y / sz.y, size.z / sz.z);
    return this.onBone(holder, bone, center, new THREE.Euler(), s);
  }

  /** 조건에 맞는 삼각형(세 정점 모두)을 떼어 k 배 부풀린 껍질 스킨 메시 */
  private shell(pick: (i: number) => boolean, k: number, mat: THREE.Material): THREE.SkinnedMesh {
    const src = this.mesh.geometry;
    const si = src.getAttribute('skinIndex') as THREE.BufferAttribute, sw = src.getAttribute('skinWeight') as THREE.BufferAttribute;
    const P: number[] = [], SI: number[] = [], SW: number[] = [];
    for (let t = 0; t + 2 < this.n; t += 3) {
      if (!pick(t) || !pick(t + 1) || !pick(t + 2)) continue;
      for (let i = t; i < t + 3; i++) {
        const o = this.inflate(i, k).applyMatrix4(this.fromBody);
        P.push(o.x, o.y, o.z);
        for (let c = 0; c < 4; c++) { SI.push(si.getComponent(i, c)); SW.push(sw.getComponent(i, c)); }
      }
    }
    const g = this.geo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4));
    g.computeVertexNormals();
    const m = new THREE.SkinnedMesh(g, mat);
    m.name = 'gear-shell';
    m.bind(this.mesh.skeleton, this.mesh.bindMatrix);
    return m;
  }

  /** 메시 공간 위치 · 회전으로 뼈에 붙인다 (휴식 자세 기준) */
  private onBone(o: THREE.Object3D, bone: THREE.Object3D | null, p: THREE.Vector3, r = new THREE.Euler(), s = new THREE.Vector3(1, 1, 1)): THREE.Object3D {
    o.name = 'gear-part';
    if (!bone) return o;
    const bi = this.mesh.skeleton.bones.indexOf(bone as THREE.Bone);
    const local = new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(r), s);
    // 몸 공간 → 메시 공간 → 뼈 지역: boneInverse × bindMatrix × fromBody × local
    local.premultiply(this.fromBody).premultiply(this.mesh.bindMatrix).premultiply(this.mesh.skeleton.boneInverses[bi]);
    local.decompose(o.position, o.quaternion, o.scale);
    o.userData.bone = bone;
    return o;
  }

  private bone(name: string): THREE.Bone | null {
    return this.mesh.skeleton.bones.find((b) => b.name === name) ?? null;
  }

  private headFrontZ(): number {
    let z = -Infinity;
    for (let i = 0; i < this.n; i++) if (this.boneNames[this.dom[i]] === 'Head' && this.regions[i] === 0) z = Math.max(z, this.base[i * 3 + 2]);
    return Number.isFinite(z) ? z : this.headC.z + this.headH * 0.5;
  }

  /** 무릎 높이 다리 반지름 (정강이 위쪽 정점 평균 거리) */
  private legRadius(ki: number): number {
    const s = this.segs[ki];
    let sum = 0, c = 0;
    const v = new THREE.Vector3();
    for (let i = 0; i < this.n; i++) {
      if (this.dom[i] !== ki) continue;
      const t = this.along(i, v);
      if (t > 0.25) continue;
      const d = _d.subVectors(s.b, s.a);
      const axis = _w.copy(s.a).addScaledVector(d, t);
      sum += v.distanceTo(axis); c++;
    }
    return c ? sum / c : 0.03;
  }
}

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _w = new THREE.Vector3();

/** 면 단위 무늬 색 */
function pattern(p: string | undefined, x: number, y: number, z: number, a: THREE.Color, b: THREE.Color, out: THREE.Color): THREE.Color {
  switch (p) {
    case 'camo': {
      const n = Math.sin(x * 37 + z * 11) + Math.sin(y * 29 - x * 17) + Math.sin(z * 41 + y * 13);
      return n > 0.9 ? out.copy(b) : n < -0.9 ? out.copy(a).lerp(b, 0.5).offsetHSL(0.02, 0, -0.06) : out.copy(a);
    }
    case 'check': {
      const s = 0.045;
      const c = (Math.floor(y / s) + Math.floor((x + z) / s)) & 1;
      const row = Math.floor(y / s) & 1;
      return c ? out.copy(b) : row ? out.copy(a).lerp(b, 0.35) : out.copy(a);
    }
    case 'stripe': {
      const f = ((y * 14) % 1 + 1) % 1;
      return f < 0.14 ? out.copy(b) : out.copy(a);
    }
    default: return out.copy(a);
  }
}
