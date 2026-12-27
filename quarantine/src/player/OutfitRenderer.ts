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
      const objs = this.partsFor(look);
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
    const hardHead = looks.head?.slot === 'head' && (looks.head.kind === 'helmet' || looks.head.kind === 'hardhat');
    const hairCut = this.headMinY + this.headH * 0.64;
    const shirt = new THREE.Color(body?.color ?? this.colors.shirt), shirt2 = new THREE.Color(body?.color2 ?? body?.color ?? this.colors.shirt);
    const pants = new THREE.Color(legs?.color ?? this.colors.pants), pants2 = new THREE.Color(legs?.color2 ?? legs?.color ?? this.colors.pants);
    const skin = new THREE.Color(this.colors.skin);
    const v = new THREE.Vector3();
    const footMinY = this.footMinY();
    const sh = this.shade;
    const set = (i: number, c: THREE.Color) => { const s = sh && this.regions[i] < 3 ? sh[i] : 1; C[i * 3] = c.r * s; C[i * 3 + 1] = c.g * s; C[i * 3 + 2] = c.b * s; };
    for (let tri = 0; tri < this.n; tri += 3) {
      // 삼각형 중심 (무늬는 면 단위: 로우폴리 평면 셰이딩과 어울림)
      const cx = (B[tri * 3] + B[tri * 3 + 3] + B[tri * 3 + 6]) / 3, cy = (B[tri * 3 + 1] + B[tri * 3 + 4] + B[tri * 3 + 7]) / 3, cz = (B[tri * 3 + 2] + B[tri * 3 + 5] + B[tri * 3 + 8]) / 3;
      for (let i = tri; i < tri + 3 && i < this.n; i++) {
        const r = this.regions[i], nm = this.boneNames[this.dom[i]];
        let bulk = 1;
        if (r === 0) {
          set(i, skin);
          if (hands && HAND_BONES.test(nm) && !(hands.fingerless && FINGER_BONES.test(nm))) { set(i, c1.set(hands.color)); bulk = hands.cuff ? 1 + (hands.cuff - 1) * 0.35 : 1.04; }
        } else if (r === 1) {
          set(i, pattern(body?.pattern, cx, cy, cz, shirt, shirt2, c3));
          bulk = body?.bulk ?? 1;
          if (hands?.cuff && /^Palm[LR]$/.test(nm)) { set(i, c1.set(hands.color)); bulk = hands.cuff; }
        } else if (r === 2) {
          set(i, pattern(legs?.pattern, cx, cy, cz, pants, pants2, c3));
          bulk = legs?.bulk ?? 1;
          // 부츠: 정강이 아래쪽 (발목 쪽 boot 비율)
          if (feet && feet.boot > 0 && /^LowerLeg[LR]$/.test(nm)) {
            const t = this.along(i, v);
            if (t >= 1 - feet.boot) { set(i, c1.set(feet.color)); bulk = (feet.bulk ?? 1) * 1.04; }
          }
          if (feet && /^Foot[LR]$/.test(nm)) { set(i, c1.set(feet.color)); bulk = feet.bulk ?? 1; }
        } else if (hardHead && nm === 'Head' && B[i * 3 + 1] > hairCut) {
          // 딱딱한 헬멧 아래 머리카락: 헬멧을 뚫고 나오지 않게 머리 쪽으로 눌러 넣음
          bulk = 0.82;
        } else if (feet && (/^Foot[LR]$/.test(nm) || /^LowerLeg[LR]$/.test(nm))) {
          // 원래 신발 (고정 색 영역): 밑창은 아래쪽 정점
          const y = B[i * 3 + 1];
          set(i, y < footMinY + 0.012 ? c2.set(feet.sole ?? feet.color) : c1.set(feet.color));
          bulk = feet.bulk ?? 1;
        }
        if (bulk !== 1) { const o = this.inflate(i, bulk).applyMatrix4(this.fromBody); P[i * 3] = o.x; P[i * 3 + 1] = o.y; P[i * 3 + 2] = o.z; }
      }
    }
    this.pos.needsUpdate = true;
    this.col.needsUpdate = true;
    this.mesh.geometry.computeBoundingBox();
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
  private partsFor(look: Look): THREE.Object3D[] {
    const key = JSON.stringify(look);
    let list = this.cache.get(key);
    if (!list) {
      list = this.build(look);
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
          const [b0, t0, kw, kd] = look.kind === 'hardhat' ? [0.6, 1.22, 1.62, 1.62] : [0.46, 1.17, 1.42, 1.38];
          const bottom = this.headMinY + H * b0, topY = this.headMinY + H * t0;
          return [this.fitRigid(gm, head, new THREE.Vector3(this.headC.x, (bottom + topY) / 2, this.headC.z + this.headD * 0.02), new THREE.Vector3(this.headW * kw, topY - bottom, this.headD * kd), 0)];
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
        if (gm) return [this.fitVest(gm, look.kind)];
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

  private buildPack(look: Extract<Look, { slot: 'back' }>): THREE.Object3D[] {
    const T = this.torsoBox, W = T.max.x - T.min.x, cx = (T.min.x + T.max.x) / 2;
    const torso = this.bone('Torso');
    if (!torso) return [];
    // 5차: Higgsfield 배낭 모델 (등판이 등에 붙게, 어깨 아래 → 허리 위)
    const gm = gearModel(look.model);
    if (gm) {
      const span = this.neckY - this.waistY, D = T.max.z - T.min.z;
      // 크기: 배낭 종류별 (몸통 높이 · 너비 대비)
      const [kh, kw, kd] = ({ daypack: [0.72, 0.78, 0.6], hiking: [1.2, 0.86, 0.85], military: [0.92, 0.9, 0.8], radio: [0.85, 0.8, 0.75], tanks: [1.12, 0.95, 0.95] } as const)[look.kind];
      const h = span * kh, d = D * kd, w = W * kw;
      return [this.fitRigid(gm, torso, new THREE.Vector3(cx, this.waistY + span * 0.02 + h / 2, T.min.z - d / 2 + D * 0.08), new THREE.Vector3(w, h, d), 0)];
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
  private fitVest(model: GearModel, kind: Extract<Look, { slot: 'armor' }>['kind'] = 'heavy'): THREE.SkinnedMesh {
    const T = this.torsoBox, W = T.max.x - T.min.x, D = T.max.z - T.min.z;
    const cx = (T.min.x + T.max.x) / 2, cz = (T.min.z + T.max.z) / 2;
    const span = this.neckY - this.waistY;
    const top = this.neckY + span * 0.07, bottom = this.waistY - span * 0.1;
    const g = this.geo(model.geometry.clone());
    g.computeBoundingBox();
    const bb = g.boundingBox!, c = new THREE.Vector3();
    bb.getCenter(c);
    // 얇은 조끼는 몸에 더 붙게, 무거운 장갑은 두껍게
    const [kx, kz] = ({ soft: [1.04, 1.16], plate: [1.08, 1.24], heavy: [1.1, 1.28] } as const)[kind];
    const s = new THREE.Vector3(W * kx / (bb.max.x - bb.min.x), (top - bottom) / (bb.max.y - bb.min.y), D * kz / (bb.max.z - bb.min.z));
    const pos = g.getAttribute('position') as THREE.BufferAttribute, nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const n = pos.count;
    // 몸 쪽 후보 정점: 몸통 · 목 · 어깨
    const cand: number[] = [];
    for (let i = 0; i < this.n; i++) if (/^(Body|Hips|Abdomen|Torso|Neck|Shoulder[LR])$/.test(this.boneNames[this.dom[i]])) cand.push(i);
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
