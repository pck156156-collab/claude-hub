/**
 * 쓰러지는 좀비용 래그돌 (Verlet 점 + 거리 제약).
 * 관절 16개를 점으로 두고, 몸통은 단단하게(모든 점 쌍을 묶음), 팔 · 다리 · 목은 관절로 꺾이게 한다.
 * 사망 순간의 애니메이션 자세에서 시작해 맞은 방향으로 밀려 넘어지고, 바닥에 닿아 멈춘다.
 * 결과는 뼈 회전으로 옮겨 모델이 따라 움직인다 (물리 엔진 없이 직접 계산).
 */
import * as THREE from 'three';

/** 관절 점 */
export const enum J { Hips, Chest, Neck, Top, LSh, LEl, LHa, RSh, REl, RHa, LHip, LKn, LFt, RHip, RKn, RFt }
const COUNT = 16;

/** 모델별 뼈 이름 */
export interface RagSpec {
  root: string;
  chest: string;
  neck: string;
  /** 머리 끝 뼈 (없으면 목 → 머리 방향으로 늘려 만든다) */
  top: string | null;
  head: string;
  arm: [string, string, string, string, string, string];
  leg: [string, string, string, string, string, string];
  /** 정강이 아래에 붙어 있지 않은 발 뼈 (IK 리그): 위치 · 회전을 직접 맞춘다 */
  freeFeet: [string, string] | null;
}

export const ZOMBIE_RAG: RagSpec = {
  root: 'Hips', chest: 'Spine2', neck: 'Neck', top: 'HeadTop_End', head: 'Head',
  arm: ['LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand'],
  leg: ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'],
  freeFeet: null,
};

export const MEN_RAG: RagSpec = {
  root: 'Body', chest: 'Torso', neck: 'Neck', top: null, head: 'Head',
  arm: ['UpperArmL', 'LowerArmL', 'PalmL', 'UpperArmR', 'LowerArmR', 'PalmR'],
  leg: ['UpperLegL', 'LowerLegL', 'FootL', 'UpperLegR', 'LowerLegR', 'FootR'],
  freeFeet: ['FootL', 'FootR'],
};

/** 몸통으로 묶는 점 (서로 거리 고정) */
const TORSO = [J.Hips, J.Chest, J.Neck, J.LSh, J.RSh, J.LHip, J.RHip];
/** 방향으로 회전시키는 뼈: [뼈가 있는 점, 향하는 점] — 부모가 먼저 오도록 정렬 */
const DRIVEN: [J, J][] = [[J.Neck, J.Top], [J.LSh, J.LEl], [J.LEl, J.LHa], [J.RSh, J.REl], [J.REl, J.RHa], [J.LHip, J.LKn], [J.LKn, J.LFt], [J.RHip, J.RKn], [J.RKn, J.RFt]];

const GRAVITY = 9.8;
/** 렉돌 개선 이전: ?rag=old (바닥 튕김 없음) */
const RAG_OLD = typeof location !== 'undefined' && /[?&]rag=old\b/.test(location.search);
/** 바닥에 세게 떨어질 때 튕기는 정도 (몸통 · 머리) */
const BOUNCE = RAG_OLD ? 0 : 0.28;
const STEP = 1 / 60;
const ITER = 7;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();

export class Ragdoll {
  /** 점 위치 · 이전 위치 (월드, xyz) */
  readonly pos = new Float32Array(COUNT * 3);
  readonly prev = new Float32Array(COUNT * 3);
  private readonly bones: (THREE.Object3D | null)[] = [];
  private readonly root: THREE.Object3D;
  private readonly head: THREE.Object3D;
  private readonly freeFeet: THREE.Object3D[] = [];
  /** 제약: a, b, 길이, 종류(0 고정 · 1 최소 거리) */
  private readonly ca: number[] = [];
  private readonly cb: number[] = [];
  private readonly cl: number[] = [];
  private readonly ck: number[] = [];
  /** 사망 순간 뼈 월드 회전 · 방향 */
  private readonly q0: THREE.Quaternion[] = DRIVEN.map(() => new THREE.Quaternion());
  private readonly d0: THREE.Vector3[] = DRIVEN.map(() => new THREE.Vector3());
  private readonly rootQ0 = new THREE.Quaternion();
  private readonly rootB0inv = new THREE.Quaternion();
  private readonly footQ0 = [new THREE.Quaternion(), new THREE.Quaternion()];
  private readonly footOff = [new THREE.Vector3(), new THREE.Vector3()];
  private radius = 0.06;
  private acc = 0;
  private still = 0;
  time = 0;
  sleeping = false;

  /** 필요한 뼈가 없으면 null (그 모델은 기존 방식으로 쓰러짐) */
  static create(skeletonRoot: THREE.Object3D, spec: RagSpec): Ragdoll | null {
    const get = (n: string) => skeletonRoot.getObjectByName(n) ?? null;
    const names = [spec.root, spec.chest, spec.neck, spec.head, ...spec.arm, ...spec.leg];
    if (names.some((n) => !get(n))) return null;
    return new Ragdoll(get, spec);
  }

  private constructor(get: (n: string) => THREE.Object3D | null, spec: RagSpec) {
    const [ls, le, lh, rs, re, rh] = spec.arm;
    const [lu, lk, lf, ru, rk, rf] = spec.leg;
    const order = [spec.root, spec.chest, spec.neck, spec.top, ls, le, lh, rs, re, rh, lu, lk, lf, ru, rk, rf];
    for (const n of order) this.bones.push(n ? get(n) : null);
    this.root = this.bones[J.Hips]!;
    this.head = get(spec.head)!;
    if (spec.freeFeet) for (const n of spec.freeFeet) this.freeFeet.push(get(n)!);
  }

  /**
   * 지금 자세(뼈 월드 행렬이 최신이어야 함)에서 시작.
   * @param vel 점별 처음 속도 (m/s)
   * @param scale 키 (m): 점 반지름 · 최소 거리 계산용
   */
  start(vel: (j: J, out: THREE.Vector3) => THREE.Vector3, scale: number): void {
    for (let j = 0; j < COUNT; j++) {
      const b = this.bones[j];
      if (b) b.getWorldPosition(_a);
      else {
        // 머리 끝이 없으면: 목 → 머리 방향으로 머리 길이만큼
        const neck = this.bones[J.Neck]!.getWorldPosition(_b);
        this.head.getWorldPosition(_a);
        _c.subVectors(_a, neck);
        const len = Math.max(_c.length(), 0.05 * scale);
        _a.addScaledVector(_c.normalize(), len * 1.4);
      }
      this.pos[j * 3] = _a.x; this.pos[j * 3 + 1] = _a.y; this.pos[j * 3 + 2] = _a.z;
      vel(j as J, _c.set(0, 0, 0));
      this.prev[j * 3] = _a.x - _c.x * STEP; this.prev[j * 3 + 1] = _a.y - _c.y * STEP; this.prev[j * 3 + 2] = _a.z - _c.z * STEP;
    }
    this.radius = 0.035 * scale;
    // 제약 (지금 자세의 거리)
    this.ca.length = this.cb.length = this.cl.length = this.ck.length = 0;
    for (let i = 0; i < TORSO.length; i++) for (let k = i + 1; k < TORSO.length; k++) this.link(TORSO[i], TORSO[k], 0, 1);
    this.link(J.Neck, J.Top, 0, 1);
    for (const [a, b] of DRIVEN) if (a !== J.Neck) this.link(a, b, 0, 1);
    // 접힘 방지: 손이 어깨에, 발이 엉덩이에 붙지 않게 · 머리가 몸통 속으로 들어가지 않게
    this.link(J.LSh, J.LHa, 1, 0.45, this.dist(J.LSh, J.LEl) + this.dist(J.LEl, J.LHa));
    this.link(J.RSh, J.RHa, 1, 0.45, this.dist(J.RSh, J.REl) + this.dist(J.REl, J.RHa));
    this.link(J.LHip, J.LFt, 1, 0.62, this.dist(J.LHip, J.LKn) + this.dist(J.LKn, J.LFt));
    this.link(J.RHip, J.RFt, 1, 0.62, this.dist(J.RHip, J.RKn) + this.dist(J.RKn, J.RFt));
    this.link(J.Top, J.Chest, 1, 0.85);
    this.link(J.Top, J.Hips, 1, 0.9);
    this.link(J.LKn, J.RKn, 1, 0.5);
    this.link(J.LFt, J.RFt, 1, 0.4);
    // 회전 기준 (사망 순간)
    this.root.getWorldQuaternion(this.rootQ0);
    this.basis(this.rootB0inv).invert();
    DRIVEN.forEach(([a, b], i) => {
      this.bones[a]!.getWorldQuaternion(this.q0[i]);
      this.dir(a, b, this.d0[i]);
    });
    this.freeFeet.forEach((f, i) => {
      f.getWorldQuaternion(this.footQ0[i]);
      // 발 뼈 위치와 발 점(정강이 끝)의 차이 (IK 리그는 보통 같은 위치)
      f.getWorldPosition(this.footOff[i]).sub(this.p(i === 0 ? J.LFt : J.RFt, _a));
    });
    this.acc = 0;
    this.still = 0;
    this.time = 0;
    this.sleeping = false;
  }

  /** 시뮬레이션 진행. collide: 점을 장애물 밖으로 밀어냄 (높이 y 아래만) */
  step(dt: number, collide?: (p: { x: number; z: number }, r: number, y: number) => void): void {
    if (this.sleeping) return;
    this.acc = Math.min(this.acc + dt, STEP * 4);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.time += STEP;
      this.integrate();
      for (let it = 0; it < ITER; it++) {
        this.solve();
        this.ground(collide, it === ITER - 1);
      }
      // 멈춤 판정: 0.4초 동안 거의 안 움직이면 고정 (또는 5초 후)
      let maxMove = 0;
      for (let i = 0; i < COUNT * 3; i++) maxMove = Math.max(maxMove, Math.abs(this.pos[i] - this.prev[i]));
      this.still = maxMove < 0.0015 && this.time > 0.5 ? this.still + 1 : 0;
      if (this.still > 24 || this.time > 5) { this.sleeping = true; break; }
    }
  }

  /** 점 위치를 뼈에 옮긴다. sink: 시체가 가라앉는 깊이 (m) */
  apply(sink = 0): void {
    // 몸통: 위(엉덩이 → 가슴) · 옆(오른 엉덩이 → 왼 엉덩이) 축으로 회전
    this.basis(_q).multiply(this.rootB0inv).multiply(this.rootQ0);
    this.setWorld(this.root, _q, this.p(J.Hips, _a).setY(_a.y - sink));
    for (let i = 0; i < DRIVEN.length; i++) {
      const [a, b] = DRIVEN[i];
      const bone = this.bones[a]!;
      this.dir(a, b, _b);
      _q.setFromUnitVectors(this.d0[i], _b).multiply(this.q0[i]);
      this.setWorld(bone, _q, null);
    }
    // IK 리그 발: 정강이를 따라 위치 · 회전
    this.freeFeet.forEach((f, i) => {
      const si = i === 0 ? 6 : 8; // DRIVEN 안의 정강이 (LKn→LFt, RKn→RFt)
      this.dir(DRIVEN[si][0], DRIVEN[si][1], _b);
      _q.setFromUnitVectors(this.d0[si], _b).multiply(this.footQ0[i]);
      this.p(i === 0 ? J.LFt : J.RFt, _a).add(this.footOff[i]);
      _a.y -= sink;
      this.setWorld(f, _q, _a);
    });
  }

  /** 점 하나의 위치 */
  p(j: J, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.pos[j * 3], this.pos[j * 3 + 1], this.pos[j * 3 + 2]);
  }

  /** 가장 낮은 점 높이 (테스트용) */
  lowest(): number {
    let y = Infinity;
    for (let j = 0; j < COUNT; j++) y = Math.min(y, this.pos[j * 3 + 1]);
    return y;
  }

  /** 제약 a-b 의 지금 길이와 처음 길이의 최대 오차 비율 (테스트용) */
  maxStretch(): number {
    let e = 0;
    for (let i = 0; i < this.ca.length; i++) if (this.ck[i] === 0) e = Math.max(e, Math.abs(this.dist(this.ca[i], this.cb[i]) / this.cl[i] - 1));
    return e;
  }

  // ── 내부

  private link(a: J, b: J, kind: 0 | 1, k: number, base?: number): void {
    const len = (base ?? this.dist(a, b)) * k;
    if (len < 1e-4) return;
    this.ca.push(a); this.cb.push(b); this.cl.push(len); this.ck.push(kind);
  }

  private dist(a: number, b: number): number {
    const dx = this.pos[a * 3] - this.pos[b * 3], dy = this.pos[a * 3 + 1] - this.pos[b * 3 + 1], dz = this.pos[a * 3 + 2] - this.pos[b * 3 + 2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  private dir(a: J, b: J, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.pos[b * 3] - this.pos[a * 3], this.pos[b * 3 + 1] - this.pos[a * 3 + 1], this.pos[b * 3 + 2] - this.pos[a * 3 + 2]).normalize();
  }

  /** 몸통 방향 (위 · 옆 축) 을 회전으로 */
  private basis(out: THREE.Quaternion): THREE.Quaternion {
    const up = this.p(J.Chest, _a).sub(this.p(J.Hips, _c)).normalize();
    const side = this.p(J.LHip, _b).sub(this.p(J.RHip, _c));
    // 엉덩이 두 점이 거의 붙어 있으면 어깨로
    if (side.lengthSq() < 1e-6) side.copy(this.p(J.LSh, _b)).sub(this.p(J.RSh, _c));
    side.addScaledVector(up, -side.dot(up)).normalize();
    const fwd = _c.crossVectors(side, up);
    _m.makeBasis(side, up, fwd);
    return out.setFromRotationMatrix(_m);
  }

  private integrate(): void {
    const g = GRAVITY * STEP * STEP;
    for (let j = 0; j < COUNT; j++) {
      const i = j * 3;
      for (let k = 0; k < 3; k++) {
        const x = this.pos[i + k];
        const v = (x - this.prev[i + k]) * 0.995;
        this.prev[i + k] = x;
        this.pos[i + k] = x + v - (k === 1 ? g : 0);
      }
    }
  }

  private solve(): void {
    const P = this.pos;
    for (let c = 0; c < this.ca.length; c++) {
      const a = this.ca[c] * 3, b = this.cb[c] * 3;
      const dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      if (this.ck[c] === 1 && d >= this.cl[c]) continue;
      const k = ((d - this.cl[c]) / d) * 0.5;
      P[a] += dx * k; P[a + 1] += dy * k; P[a + 2] += dz * k;
      P[b] -= dx * k; P[b + 1] -= dy * k; P[b + 2] -= dz * k;
    }
  }

  private readonly cp = { x: 0, z: 0 };

  private ground(collide: ((p: { x: number; z: number }, r: number, y: number) => void) | undefined, last: boolean): void {
    const P = this.pos, Q = this.prev, r = this.radius;
    for (let j = 0; j < COUNT; j++) {
      const i = j * 3;
      if (P[i + 1] < r) {
        // 세게 떨어진 몸통 · 머리는 살짝 튕겨 오름 (털썩 · 출렁) — 느린 접촉은 그대로 멈춤
        const vy = P[i + 1] - Q[i + 1];
        P[i + 1] = r;
        if (BOUNCE > 0 && last && j <= J.RSh && vy < -0.035) { Q[i + 1] = r + vy * BOUNCE; Q[i] += (P[i] - Q[i]) * 0.55; Q[i + 2] += (P[i + 2] - Q[i + 2]) * 0.55; continue; }
        // 바닥 마찰: 미끄러지지 않게 이전 위치를 끌어당김
        Q[i] += (P[i] - Q[i]) * 0.55;
        Q[i + 2] += (P[i + 2] - Q[i + 2]) * 0.55;
        if (Q[i + 1] < r) Q[i + 1] = r;
      }
      if (collide && last) {
        this.cp.x = P[i]; this.cp.z = P[i + 2];
        collide(this.cp, r, P[i + 1]);
        P[i] = this.cp.x; P[i + 2] = this.cp.z;
      }
    }
  }

  /** 뼈의 월드 회전(· 위치)을 맞추도록 지역 값을 정하고 아래 뼈 행렬까지 갱신 */
  private setWorld(bone: THREE.Object3D, worldQ: THREE.Quaternion, worldPos: THREE.Vector3 | null): void {
    const parent = bone.parent!;
    parent.matrixWorld.decompose(_s.set(0, 0, 0), _pq, _c);
    bone.quaternion.copy(_pq.invert().multiply(worldQ));
    if (worldPos) bone.position.copy(parent.worldToLocal(_s.copy(worldPos)));
    bone.updateMatrixWorld(true);
  }
}
