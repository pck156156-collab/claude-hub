/**
 * 주인공 3D 모델 (Quaternius Animated Men, CC0).
 * 움직임은 PlayerModel 의 절차적 리그(다리 걸음 · 상체 조준 · 팔 IK · 재장전 · 근접 · 사망)가 그대로 계산하고,
 * 이 모델의 뼈가 매 프레임 그 관절 위치 · 방향을 따라간다. 게임 로직 · 조준 · 총 위치는 바뀌지 않는다.
 * - 골반 · 가슴 · 머리: 절차적 리그의 방향을 그대로 옮김
 * - 팔 · 다리: 모델 자신의 뼈 길이로 2관절 IK (손은 손잡이로, 발은 발목 위치로, 팔꿈치 · 무릎 방향은 리그를 따름)
 */
import { OutfitRenderer, type OutfitLooks } from './OutfitRenderer';
import * as THREE from 'three';
import { applyCharacterDetail } from '../render/CharacterDetail';
import { J, MEN_RAG, Ragdoll, RagSpec, ZOMBIE_RAG } from '../enemies/Ragdoll';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

/** 절차적 리그가 매 프레임 넘겨주는 관절 (월드 좌표 · 회전) */
export interface RigPose {
  /** 발밑 (캐릭터 위치, y 0) */
  base: THREE.Vector3;
  /** 엉덩이 관절 가운데 · 골반 회전 */
  hipCenter: THREE.Vector3;
  pelvisQ: THREE.Quaternion;
  chestQ: THREE.Quaternion;
  headQ: THREE.Quaternion;
  /** [왼, 오른] 어깨 → 팔꿈치 → 손, 엉덩이 → 무릎 → 발목 · 발 회전 */
  elbow: [THREE.Vector3, THREE.Vector3];
  hand: [THREE.Vector3, THREE.Vector3];
  knee: [THREE.Vector3, THREE.Vector3];
  ankle: [THREE.Vector3, THREE.Vector3];
  footQ: [THREE.Quaternion, THREE.Quaternion];
  /** 총 회전 (월드) · 손이 총을 쥐는 정도 [왼, 오른] (0 = 팔 끝 그대로, 1 = 손잡이를 감아쥠) · 권총 여부 */
  gunQ: THREE.Quaternion;
  gripW: [number, number];
  pistol: boolean;
  /** 근접 무기 길이 방향 (월드, 손에서 날 쪽) · 왼손이 그 손잡이를 쥔 정도 0~1 */
  meleeDir: THREE.Vector3;
  meleeW: number;
}

/** 동작 선택에 쓰는 상태 (PlayerModel 이 매 프레임 넘김) */
export interface AnimInput {
  dt: number;
  /** 이동 속도 (m/s) · 조준 방향 기준 앞쪽 속도 성분 */
  speed: number;
  forward: number;
  /** 왼쪽 속도 성분 · 조준 방향 회전 속도 (rad/s, + 왼쪽) */
  lateral: number;
  yawRate: number;
  /** 조준(사격) 정도 0~1 */
  aim: number;
  /** 재장전 · 근접 · 교체 · 권총 등 직접 만든 상체 동작을 써야 하는 정도 0~1 */
  override: number;
  /** 권총: 팔은 직접 만든 자세 그대로, 배 · 가슴 · 목만 권총 이동 동작을 따르는 정도 (0~1) */
  spine?: number;
  dead: boolean;
  /** 제자리에서 조준을 돌릴 때 발을 땅에 고정할지 (전투 중만. 메뉴 · 상점은 false) */
  plant?: boolean;
}

/**
 * 제자리 돌기 (발 고정): 서 있는 동안 조준만 돌리면 발은 땅에 그대로 두고 골반 위 상체만 따라 돈다.
 * 비틀림이 stepAt 을 넘거나, 조준을 멈춘 채 settleAt 이상 비틀려 있으면 발을 디디는 동작으로 다시 정면을 맞춘다.
 * (조정 전: 몸 전체가 조준과 함께 돌아 디딘 발이 0.2~2 m/s 로 미끄러졌고, 1.2 rad 이상 돌아야 디딤 동작이 나왔음)
 */
/** 동작 섞기 스프링 고유 진동수 (1/s): 50% 약 0.08초 · 90% 약 0.19초 */
const BLEND_W = 20;
/**
 * 보폭 보정 (발 미끄러짐): 게임 이동 속도(6.2m/s)에 비해 동작의 보폭이 짧아 디딘 발이 앞으로 끌렸다
 * (측정: 디딘 발이 몸 속도의 50~80% 만큼만 뒤로 감). 재생만 빠르게 하면 초당 7걸음이 되어 허둥대므로
 * 허벅지 · 무릎 흔들림을 [gain] 배로 넓히고, 재생은 [rate] 배만 빠르게. ?stride=old 로 이전
 */
const STRIDE_OFF = typeof location !== 'undefined' && /[?&]stride=old\b/.test(location.search);
/** ?run=old: 예전 달리기(Rifle_Charge, 낮게 웅크린 돌격 달리기) + 그때의 보폭 보정 */
/** 앞 · 대각 · 옆 달리기 보폭: 재생 1.12배(초당 약 3.2걸음) · 다리 흔들림 1.1배 (1.25배는 돌진하듯 깊은 런지 걸음이 됨). 예전 1 · 1.28(초당 3.6걸음)은 종종거림. ?gait=old 로 예전 */
const GAIT_OLD = typeof location !== 'undefined' && /[?&]gait=old\b/.test(location.search);
/** 걸음 빠르기 낮춤: 재생 1.12 → 1.0배(초당 약 2.9걸음), 대신 다리 흔들림 1.1 → 1.18배로 보폭을 넓혀 발이 덜 미끄러지게. ?cadence=old 로 예전 */
const CAD_OLD = typeof location !== 'undefined' && /[?&]cadence=old\b/.test(location.search);
const _SG = GAIT_OLD ? 1 : CAD_OLD ? 1.1 : 1.18, _SR = GAIT_OLD ? 1.28 : CAD_OLD ? 1.12 : 1.0;
/** 옆 달리기: 보폭 원본 그대로 · 재생 1.2배 */
const _LG = GAIT_OLD || CAD_OLD ? 1 : 1.08, _LR = GAIT_OLD ? 1.28 : CAD_OLD ? 1.2 : 1.06;
/** 달릴 때 몸 위아래 출렁임 배율 (1 = 낮은 발을 늘 땅에 붙임: 머리 29cm 오르내림 → 0.25: 약 10cm, 디딘 발이 땅 아래로 가면 무릎을 굽힘). ?bob=old 로 1 */
const BOB = typeof location !== 'undefined' && /[?&]bob=old\b/.test(location.search) ? 1 : 0.25;
const RUN_OLD = typeof location !== 'undefined' && /[?&]run=old\b/.test(location.search);
const STRIDE: Record<string, [gain: number, rate: number]> = STRIDE_OFF ? {} : RUN_OLD ? {
  run2: [1.35, 1.25], runFire: [1.35, 1.3], fl: [1.35, 1.3], fr: [1.35, 1.25], l: [1.3, 1.25], r: [1.3, 1.25],
  b: [1.3, 0.95], bRun: [1.3, 0.95], bl: [1.3, 0.95], br: [1.3, 0.95],
} : {
  // 앞 · 대각 · 옆: Run_02 (똑바로 선 자연스러운 달리기). 다리 흔들림은 원본 그대로, 재생만 1.28배 → 초당 약 3.6걸음 · 디딘 발 미끄러짐 0.93~1.04
  run2: [_SG, _SR], runFire: [_SG, _SR], fl: [_SG, _SR], fr: [_SG, _SR], l: [_LG, _LR], r: [_LG, _LR],
  // 뒤: 예전 1.3배는 무릎이 과하게 굽어 앉은 듯 → 1.12배, 재생을 조금 빠르게
  ...(CAD_OLD ? { b: [1.12, 0.98], bRun: [1.12, 0.98], bl: [1.12, 0.98], br: [1.12, 0.98] } as Record<string, [number, number]>
    : { b: [1.18, 0.9], bRun: [1.18, 0.9], bl: [1.18, 0.9], br: [1.18, 0.9] } as Record<string, [number, number]>),
};
/**
 * 애니메이션 전면 개선 (mx6): Mixamo Pro Rifle Pack 8 방향 × 걷기 · 달리기 · 질주 (상체 · 하체 한 세트).
 * 동작별 실측 이동 속도(주인공 크기, m/s): 걸음 주기를 실제 이동 속도로 돌려 디딘 발이 땅에 머물게. 보폭 과장 · 다리 돌리기 · 골반 비틀기 없음
 */
const MX6_SPEED: Record<string, number> = { w: 1.718, r: 4.29, s: 6.44 };
const MX6_DIRS = ['b', 'br', 'r', 'fr', 'f', 'fl', 'l', 'bl', 'b'];
/** 권총 이동 (Mixamo Pistol 팩 C3~C5): 앞 · 뒤는 걷기/달리기, 옆은 옆걸음 하나. 동작별 실측 속도(주인공 m/s) */
/** 재장전 몸 동작 세기 (동작 원본의 평균 자세에서 달라진 만큼의 비율) */
const RLBODY_GAIN = 0.5;
const PISTOL_OLD = typeof location !== 'undefined' && /[?&]ploco=old\b/.test(location.search);
const P_SPEED: Record<string, number> = { p_wf: 2.378, p_wb: 1.307, p_rf: 4.42, p_rb: 3.072, p_sl: 2.004, p_sr: 2.25 };
const P_DIRS = [['p_wb', 'p_rb'], ['p_sr', 'p_sr'], ['p_wf', 'p_rf'], ['p_sl', 'p_sl'], ['p_wb', 'p_rb']];
/** mx6: 낮은 발 땅 맞춤으로 몸 높이를 얼마나 따라갈지 (1 = 늘 낮은 발을 땅에, 0 = 동작 원본 출렁임 그대로) */
const MX6_BOB = 0.5;
/** mx6 자세 다듬기: 질주 동작의 깊은 앞숙임을 세움 [배, 가슴] rad · 서 있을 때 골반 올림(m, 무릎 폄) · 배를 뒤로 세움(rad) */
const MX6_UPRIGHT = [0.17, 0.08];
const MX6_STAND = { lift: 0.05, back: 0.08 };
/** 발 고정: 디딘 발(발목이 땅 + contact 이내)을 디딘 자리에 붙잡음. 붙잡은 자리에서 release 이상 벌어지면 놓음 (m) */
const FOOT_LOCK = { contact: 0.03, release: 0.14, rate: 30, off: typeof location !== 'undefined' && /[?&]footlock=off\b/.test(location.search) };
const STRIDE_BONES = /UpLeg$|^UpperLeg|(Left|Right)Leg$|^LowerLeg/;
export const PLANT = { stepAt: (55 * Math.PI) / 180, maxTwist: (100 * Math.PI) / 180, settleAt: (22 * Math.PI) / 180, settleDelay: 0.45, stepScale: 1.7, release: 14 };

/** 손 하나의 뼈: 쇄골 · 손가락(손가락마다 뿌리 → 끝 마디) · 엄지 마디 · 손끝 방향 기준 뼈(가운데 손가락 뿌리) */
interface HandSpec {
  clav: string; fingers: string[][]; thumb: string[]; base: string;
  /** 손바닥 가로 방향 [엄지 쪽 뿌리, 새끼 쪽 뿌리] (없으면 엄지 위치로) */
  across?: [string, string];
}

/** 모델 뼈대 이름 · 성질 */
export interface SkinRig {
  root: string;
  torso: string;
  head: string;
  arm: [[string, string, string], [string, string, string]];
  leg: [[string, string, string], [string, string, string]];
  hand: [HandSpec, HandSpec];
  /** 손가락 마디별 굽힘 (rad, 뿌리부터) */
  curl: number[];
  /** 다리 그룹 뼈 (나머지는 상체) */
  legBones: ReadonlySet<string>;
  rag: RagSpec;
  /** 텍스처 모델 (아니면 정점 색: 피부 · 옷 · 바지) · 모자 · 배낭을 붙임 */
  textured: boolean;
  gear: boolean;
  /** 이 체형이 든 총의 총구 - 기본 총구 (옆 · 높이 · 앞, m). 소총 동작 사격 자세에서 잰 평균 */
  muzzleAdjust: [number, number, number];
  /** 몸 굵기 배율 (없으면 1 = 모델 그대로) */
  bulk?: BodyBulk;
}

/** 몸 굵기 배율. pelvis: 골반(Body · Hips) — 없으면 torso 와 같음 */
export interface BodyBulk { torso: number; arm: number; leg: number; hand: number; pelvis?: number; legProfile?: readonly (readonly [number, number])[] }

/** legProfile: 다리 길이 비율(0 엉덩이 ~ 1 발목)마다 굵기 배율 (있으면 leg 대신). 사이는 부드럽게 이음 */
function profileAt(pr: readonly (readonly [number, number])[], t: number): number {
  if (t <= pr[0][0]) return pr[0][1];
  for (let i = 1; i < pr.length; i++) if (t <= pr[i][0]) { const [t0, a] = pr[i - 1], [t1, b] = pr[i]; const u = (t - t0) / (t1 - t0); return a + (b - a) * u * u * (3 - 2 * u); }
  return pr[pr.length - 1][1];
}

/** Quaternius Animated Men (정점 색 · 손가락 한 덩어리 · IK 발) */
/** 몸 굵기 (1 = Animated Men 원래 체형). 좀비(Polyart)와 체격을 맞추려고 몸통 · 팔 · 다리를 함께 넓힌다 */
export const BODY_BULK = { torso: 1.2, arm: 1.22, leg: 1.2, hand: 1.06 };

/**
 * 몸 전체 굵기 (좀비와 체격 맞추기): 몸통 · 팔 · 다리를 각각의 축에서 바깥으로 넓힌다.
 * 정점마다 스킨 가중치(최대 4개 뼈)로 각 뼈의 결과를 섞어 이음매 없이 이어지게 한다. 머리 · 손 · 발은 거의 그대로.
 * 다리: 허리 · 엉덩이는 골반 세로축, 허벅지부터는 다리 축 기준으로 자연스럽게 넘어간다.
 */
function bulkBody(g: THREE.BufferGeometry, mesh: THREE.SkinnedMesh, rig: SkinRig, k: BodyBulk): void {
  const kp = k.pelvis ?? k.torso;
  const src = g.getAttribute('position') as THREE.BufferAttribute;
  const pos = new THREE.BufferAttribute(new Float32Array(src.array as ArrayLike<number>), 3);
  const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  const sk = mesh.skeleton;
  const names = sk.bones.map((b) => b.name);
  const m = new THREE.Matrix4(), bindInv = new THREE.Matrix4().copy(mesh.bindMatrix).invert();
  const bp = sk.boneInverses.map((bi) => new THREE.Vector3().setFromMatrixPosition(m.copy(bi).invert().premultiply(bindInv)));
  const at = (n: string) => { const i = names.indexOf(n); return i < 0 ? null : bp[i]; };
  const legs = rig.leg.map(([up, , foot]) => ({ hip: at(up), ankle: at(foot) }));
  const neck = at('Neck') ?? at(rig.head);
  if (legs.some((l) => !l.hip || !l.ankle) || !neck) return;
  const hipC = new THREE.Vector3().addVectors(legs[0].hip!, legs[1].hip!).multiplyScalar(0.5);
  const up = new THREE.Vector3().subVectors(neck, hipC);
  up.normalize();
  // 팔 뼈 → 다음 관절 (축)
  const next: Record<string, string> = {};
  for (const s of ['L', 'R']) Object.assign(next, { [`Shoulder${s}`]: `UpperArm${s}`, [`UpperArm${s}`]: `LowerArm${s}`, [`LowerArm${s}`]: `Palm${s}`, [`Palm${s}`]: `MiddleHand${s}` });
  const kind = names.map((n) => /^(Body|Hips)$/.test(n) ? 'pelvis' : /^(Abdomen|Torso)$/.test(n) ? 'torso' : /^(Shoulder|UpperArm|LowerArm)[LR]$/.test(n) ? 'arm' : /^(UpperLeg|LowerLeg)[LR]$/.test(n) ? 'leg' : /^(Palm|MiddleHand|Fingers|Thumb1|Thumb2)[LR]$/.test(n) ? 'hand' : 'none');
  const sstep = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const v = new THREE.Vector3(), out = new THREE.Vector3(), acc = new THREE.Vector3(), tmp = new THREE.Vector3(), ax = new THREE.Vector3(), dir = new THREE.Vector3(), d = new THREE.Vector3(), a = new THREE.Vector3();
  // 축 ax · 방향 dir 에서 수직 성분만 f 배
  const widen = (f: number) => { tmp.subVectors(v, ax); const along = tmp.dot(dir); tmp.addScaledVector(dir, -along); return out.copy(ax).addScaledVector(dir, along).addScaledVector(tmp, f); };
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    acc.set(0, 0, 0);
    let wsum = 0;
    for (let c = 0; c < 4; c++) {
      const w = sw.getComponent(i, c);
      if (w <= 0) continue;
      const b = si.getComponent(i, c);
      const kd = kind[b];
      if (kd === 'torso' || kd === 'pelvis') {
        ax.copy(hipC); dir.copy(up);
        widen(kd === 'pelvis' ? kp : k.torso);
      } else if (kd === 'arm' || kd === 'hand') {
        const n2 = next[names[b]];
        const j = n2 ? names.indexOf(n2) : -1;
        if (j < 0) { out.copy(v); } else { ax.copy(bp[b]); dir.subVectors(bp[j], bp[b]).normalize(); widen(kd === 'arm' ? k.arm : k.hand); }
      } else if (kd === 'leg') {
        const L = Math.abs(v.x - legs[0].hip!.x) <= Math.abs(v.x - legs[1].hip!.x) ? legs[0] : legs[1];
        d.subVectors(L.ankle!, L.hip!);
        const len = d.length();
        d.divideScalar(len);
        const t = tmp.subVectors(v, L.hip!).dot(d) / len;
        a.copy(L.hip!).addScaledVector(d, Math.min(1, Math.max(0, t)) * len);
        const s = sstep(0.0, 0.3, t); // 0 = 골반 축, 1 = 다리 축
        const h = tmp.subVectors(v, hipC).dot(up);
        ax.copy(hipC).addScaledVector(up, h).lerp(a, s);
        dir.copy(up).lerp(d, s).normalize();
        const lf = k.legProfile ? profileAt(k.legProfile, t) : 1 + (k.leg - 1) * (1 - 0.4 * sstep(0.82, 1.0, t));
        widen(lf + (kp - lf) * (1 - s));
      } else {
        out.copy(v);
      }
      acc.addScaledVector(out, w);
      wsum += w;
    }
    if (wsum > 0) { acc.divideScalar(wsum); pos.setXYZ(i, acc.x, acc.y, acc.z); }
  }
  g.setAttribute('position', pos);
  g.computeBoundingBox();
}

export const MEN_SKIN: SkinRig = {
  root: 'Body', torso: 'Torso', head: 'Head',
  arm: [['UpperArmL', 'LowerArmL', 'PalmL'], ['UpperArmR', 'LowerArmR', 'PalmR']],
  leg: [['UpperLegL', 'LowerLegL', 'FootL'], ['UpperLegR', 'LowerLegR', 'FootR']],
  hand: (['L', 'R'] as const).map((s) => ({ clav: `Shoulder${s}`, fingers: [[`Fingers${s}`]], thumb: [`Thumb1${s}`], base: `Fingers${s}` })) as [HandSpec, HandSpec],
  curl: [1.5],
  legBones: new Set(['Body', 'UpperLegL', 'LowerLegL', 'FootL', 'UpperLegR', 'LowerLegR', 'FootR']),
  rag: MEN_RAG, textured: false, gear: true, muzzleAdjust: [0, 0, 0], bulk: BODY_BULK,
};

/**
 * 캐주얼 남자 모델 (scripts/hero-rig/casual.py 로 Animated Men 과 같은 뼈 이름 · 구조로 바꿈).
 * 손가락이 두 마디(뿌리 MiddleHand · 끝 Fingers), 엄지도 두 마디. 손바닥 길이는 손목 → 손가락 뿌리
 */
export const CASUAL_SKIN: SkinRig = {
  ...MEN_SKIN,
  hand: (['L', 'R'] as const).map((s) => ({ clav: `Shoulder${s}`, fingers: [[`MiddleHand${s}`, `Fingers${s}`]], thumb: [`Thumb1${s}`, `Thumb2${s}`], base: `MiddleHand${s}` })) as [HandSpec, HandSpec],
  curl: [0.95, 1.15],
  // 굵기는 그대로 두고 허리 아래 선만 다듬음: 원래 바지는 곧은 통에 밑단이 벌어져(발목이 무릎보다 넓음) 허리에서 내려오는 선이 어색했음.
  // 엉덩이를 살짝 채우고 허벅지 → 무릎 → 발목으로 자연스럽게 좁아지게. 몸통 · 팔은 모델 그대로
  bulk: { torso: 1, arm: 1, hand: 1, leg: 1, pelvis: 1.06, legProfile: [[0, 1.06], [0.2, 1.05], [0.5, 1.0], [0.8, 0.95], [1, 0.93]] },
};

/** 5차 Higgsfield 주인공: 손가락 뼈 없이 손 메시를 두 마디로 나눈 것이라 덜 굽어 보임 → 더 감아서 총몸 · 총열 덮개를 쥐게 */
export const HF_HERO_SKIN: SkinRig = { ...CASUAL_SKIN, curl: [1.6, 1.8] };

/** Mixamo 표준 뼈대 (접두어 없는 이름 · 손가락 4개 × 3마디) */
export const MIXAMO_SKIN: SkinRig = {
  root: 'Hips', torso: 'Spine2', head: 'Head',
  arm: [['LeftArm', 'LeftForeArm', 'LeftHand'], ['RightArm', 'RightForeArm', 'RightHand']],
  leg: [['LeftUpLeg', 'LeftLeg', 'LeftFoot'], ['RightUpLeg', 'RightLeg', 'RightFoot']],
  hand: (['Left', 'Right'] as const).map((S) => ({
    clav: `${S}Shoulder`, base: `${S}HandMiddle1`, across: [`${S}HandIndex1`, `${S}HandPinky1`],
    fingers: ['Index', 'Middle', 'Ring', 'Pinky'].map((f) => [1, 2, 3].map((k) => `${S}Hand${f}${k}`)),
    thumb: [1, 2, 3].map((k) => `${S}HandThumb${k}`),
  })) as [HandSpec, HandSpec],
  curl: [0.85, 1.0, 0.6],
  legBones: new Set(['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase']),
  rag: ZOMBIE_RAG, textured: true, gear: false, muzzleAdjust: [-0.15, -0.08, -0.19],
};
/** 동작별 원본 이동 속도 (m/s, 제자리로 바꾸기 전). 달리기 · 대각선 · 뒤 달리기는 디딘 발이 땅에서 미끄러지지 않도록
 *  실측으로 맞춤 (디딤 구간 가운데 발의 이동 방향 미끄러짐 ≈ 0, 이전 값은 이동 속도의 14~35% 만큼 발이 앞으로 끌림) */
const CLIP_SPEED: Record<string, number> = {
  run: 3.24, run2: 3.73, walkFire: 2.09, walkFire2: 1.58, runFire: 4.86,
  fl: 4.1, l: 4.84, bl: 3.2, b: 5.45, br: 3.2, r: 4.84, fr: 5.8, runBack: 2.76, walkBack: 1.94, bRun: 2.48, bWalk: 1.0,
};
/** 한 번만 재생하는 동작 */
const ONCE = /^(raise|stop|runStop|backRunStop|backWalkStop|turn)/;

/** 손 하나: 손바닥 · 손가락 · 엄지 · 쇄골 뼈와 휴식 자세 기준 */
interface Joint { o: THREE.Object3D; rest: THREE.Quaternion }
interface Hand {
  palm: THREE.Object3D;
  /** 손가락 뿌리 (손끝 방향 기준) */
  fingers: THREE.Object3D;
  /** 손가락 마디 줄 · 엄지 마디 줄 */
  chains: Joint[][];
  thumbs: Joint[];
  clav: THREE.Object3D;
  restClav: THREE.Quaternion;
  /** 휴식 자세 손 기준틀 (손끝 방향 · 손바닥 방향) → 회전 */
  restBasisInv: THREE.Quaternion;
  palmLen: number;
}

/**
 * 총 좌표에서 본 손 방향 [손끝(손목 → 손가락 뿌리), 손바닥이 향하는 쪽].
 * 오른손: 손잡이 오른쪽에서 손바닥을 총 쪽으로 대고 손가락이 앞을 감음.
 * 왼손: 총열 덮개 아래에서 손바닥을 위로, 손가락이 오른쪽 위로 감음. 권총은 오른손을 왼쪽에서 감쌈.
 */
const GRIP_FRAME = {
  right: [new THREE.Vector3(0.2, 0.15, 1).normalize(), new THREE.Vector3(1, 0, 0)],
  left: [new THREE.Vector3(-0.75, 0, 0.66).normalize(), new THREE.Vector3(0, 1, 0)],
  leftPistol: [new THREE.Vector3(-0.2, 0.1, 1).normalize(), new THREE.Vector3(-1, 0, 0)],
} as const;
/** 근접 무기를 쥔 손의 손바닥 방향 부호 (왼손 기준, 무기 축 × 손끝; 오른손은 반대) */
const MELEE_PALM_SIDE = 1;
/** 엄지 굽힘 (rad) */
const THUMB_CURL = 0.7;

/** 정점 색 영역 (ZombieModels 템플릿과 같은 값) */
interface SkinTemplate {
  root: THREE.Object3D;
  regions: Uint8Array;
  fixed: Float32Array;
  colors?: { skin: number; shirt: number; pants: number };
  /** 정점별 명암 (새 주인공 모델: 텍스처 음영을 피부 · 옷 색에 곱함) */
  shade?: Float32Array;
}


interface Limb {
  a: THREE.Object3D;
  b: THREE.Object3D;
  /** 끝 뼈 (손바닥 · 발) */
  c: THREE.Object3D;
  len1: number;
  len2: number;
  restDirA: THREE.Vector3;
  restDirB: THREE.Vector3;
  restQA: THREE.Quaternion;
  restQB: THREE.Quaternion;
  restQC: THREE.Quaternion;
  /**
   * 팔꿈치 경첩 축 (휴식 자세 세계 기준, restDirA 에 수직). 팔만 있음.
   * Mixamo 동작에서 아래팔은 자기 x 축으로만 굽는다 → 위팔 비틀림을 이 축이 팔 평면의 법선이 되게 정한다
   */
  hingeRest?: THREE.Vector3;
}

const _a = new THREE.Vector3();
const _swA = new THREE.Quaternion();
const _swInv = new THREE.Quaternion();
const _swB = new THREE.Quaternion();
const _swD = new THREE.Vector3();
const _hn = new THREE.Vector3();
const _hx = new THREE.Vector3();
const _hm1 = new THREE.Matrix4();
const _hm2 = new THREE.Matrix4();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qLv = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _t = new THREE.Vector3();
const _e = new THREE.Vector3();
const _f = new THREE.Vector3();
const _st0 = new THREE.Vector3(), _st1 = new THREE.Vector3(), _st2 = new THREE.Vector3(), _st3 = new THREE.Vector3(), _st4 = new THREE.Vector3(), _st5 = new THREE.Vector3(), _st6 = new THREE.Vector3(), _st7 = new THREE.Vector3();
const _st8 = new THREE.Quaternion();
const _lgR = new THREE.Quaternion(), _lgI = new THREE.Quaternion(), _lgD = new THREE.Vector3();
const _g1 = new THREE.Vector3();
const _g2 = new THREE.Vector3();
const _g3 = new THREE.Vector3();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _yawQ = new THREE.Quaternion();
const _leanQ = new THREE.Quaternion();
const _q4 = new THREE.Quaternion();
/** 서 있을 때 골반이 앞으로 나와 보이는 것 다듬기. ?stand=old 로 끔 */
const STAND_OLD = typeof location !== 'undefined' && /[?&]stand=old\b/.test(location.search);
/** [배 숙임, 가슴 숙임 (rad), 골반을 발 위로 뒤로 옮기는 거리 (m)] */
const STAND_PITCH = [0.11, 0.05, 0.09];
/** 앞으로 달릴 때 배 · 가슴을 세우는 각 (rad) */
const RUN_UPRIGHT = STAND_OLD ? [0, 0] : [0.2, 0.08];
/** ?fire=old: 사격 자세 다듬기 전 (달리며 쏠 때도 상체 세움 · 서서 쏠 때 골반 뒤로 그대로 · SMG 고개 숙임) */
/** ?stance=old: 서 있는 다리 자세 다듬기 전 (무릎이 안으로 모이고 깊게 굽음) */
const STANCE_OLD = typeof location !== 'undefined' && /[?&]stance=old\b/.test(location.search);
const FIRE_OLD = typeof location !== 'undefined' && /[?&]fire=old\b/.test(location.search);

const _lv = new THREE.Vector3();
const _la = new THREE.Vector3();
/**
 * 가속 기울기: 출발하면 앞으로, 멈추면 살짝 뒤로, 달리다 방향을 틀면 안쪽으로 몸이 기운다 (발 디딘 땅을 축으로 몸 전체).
 * 게임 이동은 0.1초 만에 최고 속도 · 0.08초 만에 정지라, 몸이 반응하지 않으면 미끄러지듯 딱딱 멈췄다.
 * 기울기 = k × (지금 속도 - 늦게 따라오는 속도). 늦은 속도가 lag 초 정도로 따라오므로 출발 · 정지 · 꺾기 뒤 약 0.3초 동안 기운다.
 * 계속 원을 그리며 달리면 원 안쪽으로 기운 채 유지. ?lean=old 로 끔
 */
const LEAN = { k: 0.03, max: (10 * Math.PI) / 180, lag: 0.22, w: 18, off: typeof location !== 'undefined' && /[?&]lean=old\b/.test(location.search) };
const DEG = Math.PI / 180;
const _m2 = new THREE.Matrix4();
const _Y = new THREE.Vector3(0, 1, 0);

/** 손끝 방향 f(x 축) · 손바닥 방향 n(y 축) 기준틀을 회전으로 */
function basisQ(f: THREE.Vector3, n: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const y = _g3.copy(n).addScaledVector(f, -n.dot(f)).normalize();
  const z = new THREE.Vector3().crossVectors(f, y);
  _m2.makeBasis(f, y, z);
  return out.setFromRotationMatrix(_m2);
}

export class PlayerSkin {
  /** 모델 전체 (PlayerModel.root 아래에 붙인다) */
  readonly holder = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private readonly root: THREE.Object3D;
  private readonly torso: THREE.Object3D;
  private readonly head: THREE.Object3D;
  private readonly arms: Limb[] = [];
  private readonly hands: Hand[] = [];
  private readonly legs: Limb[] = [];
  private readonly restRootQ = new THREE.Quaternion();
  private readonly restTorsoQ = new THREE.Quaternion();
  private readonly restHeadQ = new THREE.Quaternion();
  /** 엉덩이 관절 가운데 → Body 뼈 (휴식 자세, 월드) */
  private readonly rootOffset = new THREE.Vector3();
  /** 모델 발 뼈 높이 - 리그 발목 높이 */
  readonly ankleLift: number;
  /** 모델 다리 길이 / 리그 다리 길이: 하체 관절을 발밑 기준으로 이만큼 줄여 따라간다 */
  readonly legScale: number;
  readonly scale: number;
  /** 손이 목표에 닿지 못한 거리 (테스트 · 디버그) */
  readonly handGap = [0, 0];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private outfit: OutfitRenderer | null = null;
  private readonly model: THREE.Object3D;
  // ── 동작 (Mixamo 소총 동작)
  private mixer: THREE.AnimationMixer | null = null;
  private readonly acts = new Map<string, THREE.AnimationAction>();
  /** 동작 이름(다리 ':L' · 상체 ':U') → 현재 가중치 */
  private readonly weights = new Map<string, number>();
  /** 동작 가중치 변화 속도 (임계 감쇠 스프링) */
  private readonly weightV = new Map<string, number>();
  private moveFlat = 0;
  private strideGain = 1;
  /** 가속 기울기: 지난 프레임 속도 (조준 기준 앞 · 왼쪽) · 기울기 스프링 (앞 · 왼쪽, rad) */
  private readonly velLag = new THREE.Vector3();
  private readonly leanW = new THREE.Vector3();
  private readonly leanWV = new THREE.Vector3();
  private tracked: { bone: THREE.Object3D; leg: boolean; spine?: boolean; restQ: THREE.Quaternion; procQ: THREE.Quaternion }[] = [];
  private readonly restBodyP = new THREE.Vector3();
  private readonly procBodyP = new THREE.Vector3();
  private restFootY = 0;
  private liftAvg = 0; private liftInit = false;
  private legW = 0;
  /** 메뉴 서 있는 자세 다듬기 정도 (0~1) */
  private stance = 0;
  private upW = 0;
  private spW = 0;
  private readonly pUp = new Map<string, number>();
  private readonly hipSmp = new Map<string, THREE.Interpolant | null>();
  /** 권총 동작 원본의 엉덩이 회전 (다리는 소총 세트라 상체 자세가 원본대로 보이게 엉덩이 차이를 배에서 되돌린다) */
  private pistolHip(out: THREE.Quaternion): boolean {
    let tw = 0;
    for (const [n, w] of this.pUp) {
      if (w <= 1e-3) continue;
      let it = this.hipSmp.get(n);
      if (it === undefined) {
        const tr = this.acts.get(`${n}:L`)?.getClip().tracks.find((t) => t.name === `${this.rig.root}.quaternion`);
        it = tr ? tr.createInterpolant() : null;
        this.hipSmp.set(n, it);
      }
      if (!it) continue;
      const v = it.evaluate(this.acts.get(`${n}:U`)?.time ?? 0);
      _pq.set(v[0], v[1], v[2], v[3]);
      tw += w;
      if (tw === w) out.copy(_pq); else out.slerp(_pq, w / tw);
    }
    return tw > 0;
  }
  private readonly procTorsoW = new THREE.Quaternion();
  /** 걷다 멈춤 · 총 올리기 동작 남은 시간 */
  private stopT = 0;
  private raiseT = 0;
  private movedT = 0;
  private phase = 0;
  /** 옆 · 대각선 이동 때 골반 · 다리를 이동 방향으로 돌린 각 (라디안, + 왼쪽). 상체는 반대로 돌려 조준 방향 유지 */
  private hipYaw = 0;
  /** 옆으로 갈 때 다리를 앞쪽(앞 대각선 달리기)으로 쓸지 뒤쪽(뒤 대각선)으로 쓸지 */
  private hipBack = false;
  /** 새 8 방향 동작(mx6)이 있음 */
  private mx6 = false;
  private readonly recR = new THREE.Vector3();
  private gazeW = 0; private gazeInit = false;
  private readonly gazeCur = new THREE.Vector3(0, 0, 1);
  private readonly recQ = new THREE.Quaternion();
  private readonly lockOn = [false, false];
  private readonly lockW = [0, 0];
  private readonly lockP = [new THREE.Vector3(), new THREE.Vector3()];
  private abdomen: THREE.Object3D | null = null;
  private turnT = 0;
  /** 발 고정: 다리 방향 − 조준 방향 (라디안, + 왼쪽) · 조준이 멈춰 있던 시간 */
  private plantYaw = 0;
  /** 팔뚝 비틀림 나눔: 이전 프레임 비틀림 각 (뒤집힘 방지) */
  private readonly twistPrev = new Map<Limb, number>();
  /** 팔 굽힘 방향(어깨→손 축에 수직) 이전 프레임 값 · 이번 프레임 시간 */
  private readonly bendPrev = new Map<Limb, THREE.Vector3>();
  private readonly twistWind = new Map<Limb, number>();
  private armDt = 0;
  private stillT = 0;
  private turnDir = 0;
  private turnName = 'turnL';
  private stopName = '';
  /** 마지막 이동: x = 앞 방향 비율, y = 속도 */
  private readonly lastMove = new THREE.Vector2();
  private prevAim = 0;
  /** 동작에서 얻은 총 손잡이 위치 · 총 회전 · 팔꿈치 (월드), 그 가중치 */
  readonly clipGrip = new THREE.Vector3();
  readonly clipGunQ = new THREE.Quaternion();
  readonly clipElbow = [new THREE.Vector3(), new THREE.Vector3()];
  clipW = 0;
  // ── 사망 래그돌 (좀비와 같은 방식)
  private readonly rag: Ragdoll | null;
  private ragOn = false;
  /** 모든 뼈의 휴식 자세 (부활 시 복구) */
  private readonly restAll: { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion }[] = [];
  /** 지금 재생 중인 동작 (테스트 · 디버그): 다리 · 상체 */
  readonly playing = { legs: '', upper: '' };

  /**
   * @param height 모델 키 (m)
   * @param rigHip 리그의 엉덩이 관절 높이
   * @param rigAnkle 리그의 서 있을 때 발목 높이
   */
  constructor(tpl: SkinTemplate, colors: { skin: number; shirt: number; pants: number }, height: number, rigHip: number, rigAnkle: number, readonly rig: SkinRig = MEN_SKIN) {
    this.holder.name = 'player-skin';
    const B = rig;
    const model = cloneSkinned(tpl.root);
    let mesh!: THREE.SkinnedMesh;
    model.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
    if (rig.textured) {
      // 텍스처 모델: 모델 재질 그대로 (복제)
      const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
      this.material = m.clone();
      mesh.material = this.material;
    } else {
    // 정점 색: 피부 · 옷 · 바지 + 고정색 (머리카락 · 신발 등)
    const src = mesh.geometry;
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(src.attributes)) g.setAttribute(name, attr);
    if (src.index) g.setIndex(src.index);
    const n = src.attributes.position.count;
    const col = new Float32Array(n * 3);
    const pal = [colors.skin, colors.shirt, colors.pants].map((c) => new THREE.Color(c));
    for (let i = 0; i < n; i++) {
      const r = tpl.regions[i];
      if (r < 3) { const s = tpl.shade ? tpl.shade[i] : 1; col[i * 3] = pal[r].r * s; col[i * 3 + 1] = pal[r].g * s; col[i * 3 + 2] = pal[r].b * s; }
      else { col[i * 3] = tpl.fixed[i * 3]; col[i * 3 + 1] = tpl.fixed[i * 3 + 1]; col[i * 3 + 2] = tpl.fixed[i * 3 + 2]; }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // 새 주인공 모델은 체형이 이미 좀비와 맞음 → 굵기 조정 안 함
    if (B.bulk && !tpl.shade) bulkBody(g, mesh, B, B.bulk);
    g.boundingSphere = src.boundingSphere?.clone() ?? null;
    this.geometries.push(g);
    mesh.geometry = g;
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: !tpl.shade, roughness: 0.85, metalness: 0 });
    mesh.material = this.material;
    // 그래픽 개편: 옷감 결 · 옅은 때 · 발 쪽 그늘 · 가장자리 빛 (모델 모양 · 각진 음영은 그대로)
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox!;
    applyCharacterDetail(this.material, { minY: bb.min.y, maxY: bb.max.y, unit: 1 / Math.max(1e-4, bb.max.y - bb.min.y), grime: 0.18, cloth: 0.14, feet: 0.3, rim: 0.14, seed: 0.3 });
    // 장비 외형: 이 몸 메시(정점 색 · 굵기) + 같은 뼈대 껍질 · 뼈 부품
    if (rig.gear) this.outfit = new OutfitRenderer(mesh, tpl.regions, colors, tpl.shade);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.holder.add(model);
    this.model = model;

    const get = (name: string) => {
      const o = model.getObjectByName(name);
      if (!o) throw new Error(`주인공 모델 뼈 없음: ${name}`);
      return o;
    };
    this.root = get(B.root);
    this.torso = get(B.torso);
    this.head = get(B.head);
    // 몸통 가운데 뼈 (있으면 골반 비틀림을 배 · 가슴에 나눠 받음)
    this.abdomen = this.torso.parent && this.torso.parent !== this.root ? this.torso.parent : null;

    // 크기: 키를 맞춘다 (좀비와 같은 기준). 다리 비율은 리그와 달라 하체 관절을 비율대로 줄여 따라감
    this.holder.updateMatrixWorld(true);
    const top0 = new THREE.Box3().setFromObject(this.holder).max.y;
    this.scale = height / top0;
    this.holder.scale.setScalar(this.scale);
    this.holder.updateMatrixWorld(true);
    const hipY = (get(B.leg[0][0]).getWorldPosition(_a).y + get(B.leg[1][0]).getWorldPosition(_b).y) / 2;
    this.legScale = hipY / rigHip;

    // 휴식 자세 기록 (모델은 +z 를 보고 똑바로 섬)
    this.root.getWorldQuaternion(this.restRootQ);
    this.torso.getWorldQuaternion(this.restTorsoQ);
    this.head.getWorldQuaternion(this.restHeadQ);
    const hl = get(B.leg[0][0]).getWorldPosition(_a);
    const hr = get(B.leg[1][0]).getWorldPosition(_b);
    const hipC = _c.addVectors(hl, hr).multiplyScalar(0.5);
    this.root.getWorldPosition(this.rootOffset).sub(hipC);
    const limb = (names: readonly [string, string, string]): Limb => {
      const a = get(names[0]), b = get(names[1]), c = get(names[2]);
      const pa = a.getWorldPosition(new THREE.Vector3()), pb = b.getWorldPosition(new THREE.Vector3()), pc = c.getWorldPosition(new THREE.Vector3());
      return {
        a, b, c, len1: pa.distanceTo(pb), len2: pb.distanceTo(pc),
        restDirA: pb.clone().sub(pa).normalize(), restDirB: pc.clone().sub(pb).normalize(),
        restQA: a.getWorldQuaternion(new THREE.Quaternion()), restQB: b.getWorldQuaternion(new THREE.Quaternion()), restQC: c.getWorldQuaternion(new THREE.Quaternion()),
      };
    };
    for (const names of B.arm) {
      const L = limb(names);
      const h = new THREE.Vector3(1, 0, 0).applyQuaternion(L.restQB);
      h.addScaledVector(L.restDirA, -h.dot(L.restDirA));
      if (h.lengthSq() > 1e-6) L.hingeRest = h.normalize();
      this.arms.push(L);
    }
    // 손: 휴식 자세에서 손끝 방향(손바닥 → 손가락) · 손바닥 방향(엄지와 손끝으로 구함)
    B.hand.forEach((hs, i) => {
      const palm = this.arms[i].c, fingers = get(hs.base), thumb = get(hs.thumb[0]), clav = get(hs.clav);
      const joint = (n: string): Joint => { const o = get(n); return { o, rest: o.quaternion.clone() }; };
      const pp = palm.getWorldPosition(new THREE.Vector3());
      const f0 = fingers.getWorldPosition(new THREE.Vector3()).sub(pp);
      const palmLen = f0.length();
      f0.normalize();
      const t = hs.across ? get(hs.across[0]).getWorldPosition(new THREE.Vector3()).sub(get(hs.across[1]).getWorldPosition(_d)) : thumb.getWorldPosition(new THREE.Vector3()).sub(pp);
      const n0 = new THREE.Vector3().crossVectors(f0, t).multiplyScalar(i === 0 ? 1 : -1).normalize();
      this.hands.push({
        palm, fingers, clav, palmLen,
        chains: hs.fingers.map((c) => c.map(joint)), thumbs: hs.thumb.map(joint), restClav: clav.quaternion.clone(),
        restBasisInv: basisQ(f0, n0, new THREE.Quaternion()).invert(),
      });
    });
    for (const names of B.leg) this.legs.push(limb(names));
    this.ankleLift = this.legs[0].c.getWorldPosition(_a).y - rigAnkle * this.legScale;
    this.restFootY = Math.min(this.legs[0].c.getWorldPosition(_a).y, this.legs[1].c.getWorldPosition(_b).y);
    this.restBodyP.copy(this.root.position);
    model.traverse((o) => { if ((o as THREE.Bone).isBone) this.restAll.push({ o, p: o.position.clone(), q: o.quaternion.clone() }); });
    this.rag = Ragdoll.create(model, B.rag);

    if (B.gear && !this.outfit) this.addGear();
    this.addHolsters();
  }

  /** 소총 동작 연결. 다리 · 상체를 따로 섞을 수 있게 동작마다 둘로 나눈다 */
  setClips(clips: THREE.AnimationClip[]): void {
    if (this.mixer || !clips.length) return;
    this.mixer = new THREE.AnimationMixer(this.model);
    const names = new Set<string>();
    for (const c of clips) {
      for (const leg of [true, false]) {
        const tracks = c.tracks.filter((t) => this.rig.legBones.has(t.name.slice(0, t.name.lastIndexOf('.'))) === leg);
        const sub = new THREE.AnimationClip(`${c.name}:${leg ? 'L' : 'U'}`, c.duration, tracks);
        if (!tracks.length) continue;
        // Higgsfield 동작: 원본 이동 속도를 함께 (걸음 주기 맞춤)
        (sub as THREE.AnimationClip & { speed?: number }).speed = (c as THREE.AnimationClip & { speed?: number }).speed;
        const a = this.mixer.clipAction(sub);
        if (ONCE.test(c.name)) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
        a.setEffectiveWeight(0);
        a.play();
        this.acts.set(sub.name, a);
        this.weights.set(sub.name, 0);
        for (const t of tracks) names.add(t.name.slice(0, t.name.lastIndexOf('.')));
      }
    }
    this.mx6 = this.acts.has('r_f:L') && this.acts.has('s_f:L') && this.acts.has('w_f:L');
    for (const n of names) {
      const bone = this.model.getObjectByName(n);
      if (bone) this.tracked.push({ bone, leg: this.rig.legBones.has(n), spine: /^(Abdomen|Torso)$/.test(n), restQ: bone.quaternion.clone(), procQ: new THREE.Quaternion() });
    }
  }

  get hasClips(): boolean { return this.mixer !== null; }
  get hasRagdoll(): boolean { return this.rag !== null; }
  get ragdolling(): boolean { return this.ragOn; }

  /**
   * 사망: 지금 자세에서 래그돌로 넘어진다.
   * @param dx,dz 맞은 방향 (밀려나는 쪽, 수평) · force 0~1 · run 쓰러질 때 이동 속도 (월드)
   */
  ragdoll(dt: number, dx: number, dz: number, force: number, run: THREE.Vector3, collide?: (p: { x: number; z: number }, r: number, y: number) => void): void {
    const rag = this.rag;
    if (!rag) return;
    if (!this.ragOn) {
      this.model.updateMatrixWorld(true);
      const speed = 2.2 + force * 2.5;
      rag.start((j, out) => {
        const w = j === J.Top ? 1.2 : j <= J.RHa ? (j === J.Hips ? 0.5 : 1) : j === J.LHip || j === J.RHip ? 0.4 : j === J.LKn || j === J.RKn ? 0.15 : 0;
        const rnd = (k: number) => (Math.sin(j * 12.9898 + k * 4.1) * 43758.5453) % 1;
        out.set(dx * speed * w + rnd(1) * 0.5 * w, (j <= J.RHa && j !== J.Hips ? 0.7 : 0.2) * w, dz * speed * w + rnd(2) * 0.5 * w);
        return out.addScaledVector(run, w > 0 ? 0.35 : 0);
      }, 1.8);
      this.ragOn = true;
    }
    rag.step(dt, collide);
    rag.apply(0);
  }

  /** 메뉴 복귀: 동작 클립 시간 · 가중치 · 걸음 상태를 처음과 같이, 뼈는 휴식 자세로 */
  resetAnim(): void {
    this.ragOn = false;
    for (const r of this.restAll) { r.o.position.copy(r.p); r.o.quaternion.copy(r.q); }
    for (const [name, a] of this.acts) { a.reset(); a.setEffectiveWeight(0); a.play(); this.weights.set(name, 0); this.weightV.set(name, 0); }
    this.mixer?.setTime(0);
    this.legW = 0; this.upW = 0; this.spW = 0; this.stopT = 0; this.raiseT = 0; this.movedT = 0; this.phase = 0;
    this.hipYaw = 0; this.hipBack = false; this.turnT = 0; this.plantYaw = 0; this.stillT = 0; this.turnDir = 0; this.turnName = 'turnL'; this.stopName = '';
    this.lastMove.set(0, 0); this.prevAim = 0; this.clipW = 0; this.moveFlat = 0; this.procTorsoW.identity();
    this.twistPrev.clear(); this.bendPrev.clear(); this.twistWind.clear(); // 팔뚝 비틀림 이어붙임 기록도 처음처럼 (남아 있으면 같은 자세가 360° 다른 쪽으로 풀려 팔뚝이 180° 꼬임)
    this.playing.legs = ''; this.playing.upper = '';
    this.lockOn.fill(false); this.lockW.fill(0); this.gazeW = 0; this.gazeInit = false;
    this.model.updateMatrixWorld(true);
  }

  /** 부활: 래그돌을 끄고 뼈를 휴식 자세로 */
  resetRagdoll(): void {
    if (!this.ragOn) return;
    this.ragOn = false;
    for (const r of this.restAll) { r.o.position.copy(r.p); r.o.quaternion.copy(r.q); }
    this.model.updateMatrixWorld(true);
  }

  /** 어깨 관절 (위팔 뼈 시작, 월드). side 0 = 왼쪽, 1 = 오른쪽 */
  shoulderPos(side: 0 | 1, out: THREE.Vector3): THREE.Vector3 { return this.arms[side].a.getWorldPosition(out); }

  /** 오른손 손바닥 (총을 손에 붙여 같이 떨어뜨림) */
  get rightPalm(): THREE.Object3D { return this.hands[1].palm; }
  private rlSmp: { it: THREE.Interpolant[]; dur: number; ref: THREE.Quaternion } | null | undefined;
  private rlChain(time: number, out: THREE.Quaternion): THREE.Quaternion {
    out.identity();
    for (const it of this.rlSmp!.it) { const v = it.evaluate(time); out.multiply(_pq.set(v[0], v[1], v[2], v[3])); }
    return out;
  }
  /**
   * 재장전 몸 동작 (Mixamo Reloading): 동작 원본의 엉덩이 · 배 · 가슴 회전이 첫 프레임에서 달라진 만큼을
   * 배 위로 더한다 (u = 재장전 진행 0~1, w = 세기). 팔 IK 전에 불러 손은 총에 그대로 닿는다
   */
  reloadBody(u: number, w: number): void {
    if (w < 0.01 || !this.abdomen) return;
    if (this.rlSmp === undefined) {
      const L = this.acts.get('rl_body:L')?.getClip(), U = this.acts.get('rl_body:U')?.getClip();
      const tr = (c: THREE.AnimationClip | undefined, n: string) => c?.tracks.find((t) => t.name === `${n}.quaternion`);
      const ts = [tr(L, this.rig.root), tr(U, this.abdomen.name), tr(U, this.torso.name)];
      this.rlSmp = L && ts.every((t) => t) ? { it: ts.map((t) => t!.createInterpolant()), dur: L.duration, ref: new THREE.Quaternion() } : null;
      if (this.rlSmp) {
        // 기준 = 동작 전체의 평균 자세 (첫 프레임은 조준하며 20° 숙인 자세라 기준으로 쓰면 가운데에서 크게 뒤로 젖혀짐)
        const acc = [0, 0, 0, 0];
        for (let i = 0; i < 24; i++) {
          const q = this.rlChain(this.rlSmp.dur * i / 23, _q);
          const sg = q.w < 0 ? -1 : 1;
          acc[0] += q.x * sg; acc[1] += q.y * sg; acc[2] += q.z * sg; acc[3] += q.w * sg;
        }
        this.rlSmp.ref.set(acc[0], acc[1], acc[2], acc[3]).normalize().invert();
      }
    }
    if (!this.rlSmp) return;
    const D = this.rlChain(Math.min(1, Math.max(0, u)) * this.rlSmp.dur, _q).multiply(this.rlSmp.ref);
    _q.copy(_yawQ.identity().slerp(D, Math.min(1, w) * RLBODY_GAIN));
    this.root.parent!.getWorldQuaternion(_q2);
    _q.premultiply(_q2).multiply(_q2.invert());
    this.abdomen.getWorldQuaternion(_q2);
    setWorld(this.abdomen, _q2.premultiply(_q), null);
  }

  /** 왼발이 오른발보다 fwd 쪽으로 앞선 거리 (m, 팔 흔들기를 걸음에 맞출 때) */
  footLead(fwd: THREE.Vector3): number {
    if (this.legs.length < 2) return 0;
    return this.legs[0].c.getWorldPosition(_a).sub(this.legs[1].c.getWorldPosition(_b)).dot(fwd);
  }

  /** 리그 자세를 모델 뼈에 옮긴다 (holder 는 이미 장면에 붙어 있어야 함). 팔은 applyArms 에서 */
  apply(p: RigPose, anim?: AnimInput): void {
    this.holder.updateMatrixWorld(true);
    // 동작이 바꿔 둔 뼈를 휴식 자세로 되돌린 뒤 시작 (직접 만든 자세가 건드리지 않는 뼈 포함)
    if (this.mixer) { for (const t of this.tracked) t.bone.quaternion.copy(t.restQ); this.root.position.copy(this.restBodyP); this.model.updateMatrixWorld(true); }
    // 골반: 위치 · 회전 (하체 관절은 발밑 기준으로 다리 비율만큼 줄임)
    const k = this.legScale;
    const low = (v: THREE.Vector3, out: THREE.Vector3) => out.subVectors(v, p.base).multiplyScalar(k).add(p.base);
    _a.copy(this.rootOffset).applyQuaternion(p.pelvisQ).add(low(p.hipCenter, _t));
    setWorld(this.root, _q.copy(p.pelvisQ).multiply(this.restRootQ), _a);
    // 다리 (발목 목표는 모델 발 높이만큼 올림)
    for (let i = 0; i < 2; i++) {
      low(p.ankle[i], _t); _t.y += this.ankleLift;
      this.solve(this.legs[i], _t, low(p.knee[i], _f));
      // IK 리그 발: 정강이 끝에 놓고 리그 발 방향으로
      const L = this.legs[i];
      this.tipPos(L, _b);
      setWorld(L.c, _q.copy(p.footQ[i]).multiply(L.restQC), _b);
    }
    // 가슴 · 머리
    setWorld(this.torso, _q.copy(p.chestQ).multiply(this.restTorsoQ), null);
    setWorld(this.head, _q.copy(p.headQ).multiply(this.restHeadQ), null);
    this.clipW = 0;
    this.armDt = anim?.dt ?? 0;
    if (this.mixer && anim) this.blendClips(p, anim);
  }

  /** 팔 · 손: 손 목표(p.hand) · 팔꿈치 방향(p.elbow) · 총 회전(p.gunQ) 으로 */
  /** 머리의 옆 기울임(귀가 어깨 쪽으로 기우는 것)만 없앤다 (0~1). 바라보는 방향은 그대로.
   *  동작 원본은 조준할 때 고개를 왼쪽으로 기울여 조준선에 눈을 댄다 */
  /**
   * 상체 정면으로 (현대식 소총 자세: 몸을 옆으로 틀지 않고 총 뒤에 정면으로 선다).
   * 어깨선이 조준 방향과 직각이 되도록 frac 만큼 허리 위를 세로축으로 돌린다. 머리 방향은 그대로 둔다
   */
  squareTorso(frac: number, fwd: THREE.Vector3): void {
    if (frac <= 0.01 || !this.abdomen) return;
    const sL = this.arms[0].a.getWorldPosition(_a), sR = this.arms[1].a.getWorldPosition(_b);
    const vx = sL.x - sR.x, vz = sL.z - sR.z;
    const lx = fwd.z, lz = -fwd.x; // 왼쪽 = Y × fwd
    const ang = Math.atan2(vx * lz - vz * lx, vx * lx + vz * lz); // 어깨선 → 왼쪽 방향 (Y 축 기준 부호는 아래에서 맞춤)
    this.head.getWorldQuaternion(_q4);
    this.abdomen.getWorldQuaternion(_q);
    _q.premultiply(_q2.setFromAxisAngle(_Y, -ang * frac));
    setWorld(this.abdomen, _q, null);
    setWorld(this.head, _q4, null);
  }

  /**
   * 뺨 대기 (견착 조준): 고개를 앞으로 숙이고 오른쪽(개머리판 쪽)으로 기울여 눈이 조준선 가까이 오게.
   * fwd = 조준 방향 (수평), pitch · roll = 숙임 · 기울임 (rad)
   */
  cheekWeld(k: number, fwd: THREE.Vector3, pitch: number, roll: number): void {
    if (k <= 0.01) return;
    const right = _a.crossVectors(fwd, _Y).normalize(); // 캐릭터 오른쪽
    this.head.getWorldQuaternion(_q);
    _q.premultiply(_q2.setFromAxisAngle(right, pitch * k));
    _q.premultiply(_q2.setFromAxisAngle(fwd, roll * k));
    setWorld(this.head, _q, null);
  }

  /**
   * 시선: 머리(목 30%)를 target(월드)쪽으로 돌림. 몸 앞 기준 좌우 ±65° · 위 20° · 아래 35° 안에서, 부드럽게(약 0.1초) 따라감.
   * target 이 null 이면 서서히 원래 자세로
   */
  lookAt(target: THREE.Vector3 | null, w: number, dt: number): void {
    const k = 1 - Math.exp(-14 * Math.max(dt, 1 / 240));
    this.gazeW += ((target ? w : 0) - this.gazeW) * k;
    if (!target || this.gazeW < 0.01) return;
    const neck = this.head.parent as THREE.Object3D | null;
    const hp = this.head.getWorldPosition(_lv);
    const want = _la.subVectors(target, hp).normalize();
    // 몸 앞(허리 기준) 좌표에서 각도 제한
    this.holder.getWorldQuaternion(_q2);
    const fw = _e.set(0, 0, 1).applyQuaternion(_q2).setY(0).normalize();
    let yaw = Math.atan2(want.x * fw.z - want.z * fw.x, want.x * fw.x + want.z * fw.z);
    let pitch = Math.asin(clampN(want.y, -1, 1));
    yaw = clampN(yaw, -65 * DEG, 65 * DEG); pitch = clampN(pitch, -35 * DEG, 20 * DEG);
    const dir = this.gazeCur;
    const tx = Math.sin(yaw) * Math.cos(pitch), tz = Math.cos(yaw) * Math.cos(pitch);
    // fw 기준 yaw 만큼 돌린 방향 (Y 축 회전) — 왼쪽(+) 기준은 atan2 부호와 같게
    const wx = fw.x * tz + fw.z * tx, wz = fw.z * tz - fw.x * tx;
    const goal = _f.set(wx, Math.sin(pitch), wz).normalize();
    if (!this.gazeInit) { dir.copy(goal); this.gazeInit = true; } else dir.lerp(goal, k).normalize();
    // 지금 머리가 보는 방향 (휴식 자세의 앞 = 머리 로컬 앞)
    this.head.getWorldQuaternion(_q);
    const cur = _t.set(0, 0, 1).applyQuaternion(_q2.copy(this.restHeadQ).invert()).applyQuaternion(_q).normalize();
    _q3.setFromUnitVectors(cur, dir);
    const full = _q4.identity().slerp(_q3, this.gazeW);
    if (neck && neck !== this.torso && neck.name === 'Neck') {
      neck.getWorldQuaternion(_q2);
      const part = new THREE.Quaternion().identity().slerp(full, 0.3);
      setWorld(neck, _q2.premultiply(part), null);
      this.head.getWorldQuaternion(_q);
      const cur2 = _t.set(0, 0, 1).applyQuaternion(_q2.copy(this.restHeadQ).invert()).applyQuaternion(_q).normalize();
      _q3.setFromUnitVectors(cur2, dir);
      _q.premultiply(_q4.identity().slerp(_q3, this.gazeW));
    } else _q.premultiply(full);
    setWorld(this.head, _q, null);
  }

  /**
   * 사격 반동 몸 반응: k = 세기 (1 = 소총 한 발). 배 · 가슴이 뒤로 젖혀지고(오른쪽 어깨가 조금 더) 고개는 반쯤 덜 움직여 시선 유지.
   * side = 어깨 비틀림 비율 (권총은 두 팔 정면이라 작게)
   */
  recoilBody(k: number, fwd: THREE.Vector3, side = 1): void {
    if (k <= 0.005 || !this.abdomen) return;
    const right = this.recR.crossVectors(fwd, _Y).normalize();
    const hq = this.head.getWorldQuaternion(this.recQ);
    this.abdomen.getWorldQuaternion(_q);
    _q.premultiply(_q2.setFromAxisAngle(right, 0.035 * k)); // right = 캐릭터 오른쪽: + 가 뒤로 젖힘
    setWorld(this.abdomen, _q, null);
    this.torso.getWorldQuaternion(_q);
    _q.premultiply(_q2.setFromAxisAngle(right, 0.03 * k)).premultiply(_q2.setFromAxisAngle(_Y, -0.05 * k * side)); // 오른어깨가 뒤로
    setWorld(this.torso, _q, null);
    // 고개: 몸이 젖혀진 만큼의 40% 만 따라감 (시선이 조준선에서 크게 벗어나지 않게)
    this.head.getWorldQuaternion(_q);
    setWorld(this.head, _q.slerp(hq, 0.6), null);
  }

  levelHead(k: number, pitch = 0): void {
    if (k <= 0) return;
    // pitch: 고개 숙임도 되돌림 (지향사격 자세에서 상체를 숙이면 고개가 바닥을 봄 → 앞을 보게)
    if (pitch > 0 && !FIRE_OLD) {
      this.head.getWorldQuaternion(_q);
      const inv0 = _q2.copy(this.restHeadQ).invert();
      const f0 = _a.set(0, 0, 1).applyQuaternion(inv0).applyQuaternion(_q).normalize();
      const flat = _b.set(f0.x, 0, f0.z);
      if (flat.lengthSq() > 1e-6) {
        flat.normalize().setY(-0.12).normalize();
        _q2.setFromUnitVectors(f0, flat);
        _q.premultiply(_qLv.identity().slerp(_q2, Math.min(1, k * pitch)));
        setWorld(this.head, _q, null);
      }
    }
    const inv = _q2.copy(this.restHeadQ).invert();
    this.head.getWorldQuaternion(_q);
    const fwd = _a.set(0, 0, 1).applyQuaternion(inv).applyQuaternion(_q).normalize();
    const up = _b.set(0, 1, 0).applyQuaternion(inv).applyQuaternion(_q);
    up.addScaledVector(fwd, -up.dot(fwd)).normalize();
    const want = _f.set(0, 1, 0).addScaledVector(fwd, -fwd.y);
    if (want.lengthSq() < 1e-6) return;
    want.normalize();
    _q2.setFromUnitVectors(up, want);
    _q.premultiply(_qLv.identity().slerp(_q2, Math.min(1, k)));
    setWorld(this.head, _q, null);
  }

  applyArms(p: RigPose): void {
    // 팔 · 손: 손바닥 가운데가 손잡이에 오도록 손목 목표를 옮기고, 손을 총 방향에 맞춰 손가락을 감는다
    for (let i = 0; i < 2; i++) {
      const H = this.hands[i];
      const melee = i === 1 && p.meleeW > 0.001;
      const w = melee ? p.meleeW : p.gripW[i];
      const fr = i === 1 ? GRIP_FRAME.right : p.pistol ? GRIP_FRAME.leftPistol : GRIP_FRAME.left;
      const f1 = _g1.copy(fr[0]).applyQuaternion(p.gunQ);
      const n1 = _g2.copy(fr[1]).applyQuaternion(p.gunQ);
      if (melee) {
        // 망치 쥐기: 손가락은 아래팔 연장선(무기 축에 수직)으로 뻗었다가 손잡이를 감고, 손바닥은 손잡이 쪽.
        // 엄지 · 검지 쪽이 날 방향(무기 축)을 향한다
        const d = p.meleeDir;
        f1.subVectors(p.hand[i], p.elbow[i]);
        f1.addScaledVector(d, -f1.dot(d));
        if (f1.lengthSq() < 1e-6) f1.set(0, 0, 1).addScaledVector(d, -d.z);
        f1.normalize();
        n1.crossVectors(d, f1).multiplyScalar(-MELEE_PALM_SIDE);
      }
      n1.addScaledVector(f1, -n1.dot(f1)).normalize();
      _t.copy(p.hand[i]).addScaledVector(n1, -0.03 * w).addScaledVector(f1, -H.palmLen * 0.55 * w);
      // 쇄골: 손이 멀면 어깨를 앞으로 내밀어 닿게 (동작이 없으면 휴식 자세에서 시작)
      if (!this.mixer) H.clav.quaternion.copy(H.restClav);
      H.clav.updateMatrixWorld(true);
      this.reach(this.arms[i], H, _t);
      this.handGap[i] = this.solve(this.arms[i], _t, p.elbow[i]);
      // 손 방향
      for (const c of H.chains) for (const j of c) j.o.quaternion.copy(j.rest);
      for (const j of H.thumbs) j.o.quaternion.copy(j.rest);
      if (w <= 0.001) { H.palm.updateMatrixWorld(true); continue; }
      H.palm.getWorldQuaternion(_q2);
      basisQ(f1, n1, _q).multiply(H.restBasisInv).multiply(this.arms[i].restQC);
      setWorld(H.palm, _q2.slerp(_q, w), null);
      // 손목 비틀림의 절반을 아래팔로: 손목에 몰리면 손목이 사탕 껍질처럼 꼬여 보인다
      this.shareTwist(this.arms[i], H.palm, 0.5);
      // 손가락 · 엄지 굽힘: 손끝을 손바닥 쪽으로
      const axis = _g3.crossVectors(f1, n1).normalize();
      const curl = this.rig.curl;
      for (const c of H.chains) {
        // 마디마다 차례로 (부모가 굽은 뒤 자식을 더 굽힘)
        for (let k = 0; k < c.length; k++) {
          c[k].o.getWorldQuaternion(_q2);
          setWorld(c[k].o, _q.setFromAxisAngle(axis, (curl[k] ?? 0) * w).multiply(_q2), null);
        }
      }
      H.thumbs[0].o.getWorldQuaternion(_q2);
      setWorld(H.thumbs[0].o, _q.setFromAxisAngle(f1, THUMB_CURL * w * (i === 0 ? 1 : -1)).multiply(_q2), null);
      for (let k = 1; k < H.thumbs.length; k++) {
        H.thumbs[k].o.getWorldQuaternion(_q2);
        setWorld(H.thumbs[k].o, _q.setFromAxisAngle(axis, 0.35 * w).multiply(_q2), null);
      }
    }
  }

  /** 동작 고르기 · 섞기: 다리는 앞으로 이동할 때와 서 있을 때, 상체는 소총을 들 때 */
  private blendClips(p: RigPose, a: AnimInput): void {
    const k = 1 - Math.exp(-10 * a.dt);
    const moving = a.speed > 0.6;
    const firing = a.aim > 0.5;
    const ang0 = Math.atan2(a.lateral, a.forward); // 0 앞, + 왼쪽
    // 골반 비틀기: 옆으로 갈 때 다리는 앞(또는 뒤) 대각선으로 달리고 상체만 조준 방향을 본다.
    // 옆 달리기 동작(다리를 꼬며 옆으로 뜀)보다 자연스럽다. 앞 · 뒤 경계(약 90°)는 겹치게 두어 왔다 갔다 하지 않음
    let wantYaw = 0;
    if (a.speed > 0.6 && !a.dead && !this.mx6) {
      const aa = Math.abs(ang0);
      if (this.hipBack ? aa < 75 * DEG : aa > 105 * DEG) this.hipBack = !this.hipBack;
      const side = Math.sign(ang0) || 1;
      // 앞쪽: 앞에서 옆까지 0 → 60°, 뒤쪽: 뒤에서 옆까지 0 → -60° (골반이 반대로 돌아 뒤 대각선)
      wantYaw = this.hipBack
        ? -side * (Math.PI - Math.max(aa, Math.PI / 2)) * (2 / 3)
        : side * Math.min(aa, Math.PI / 2) * (2 / 3);
    }
    this.hipYaw += (wantYaw - this.hipYaw) * (1 - Math.exp(-9 * a.dt));
    const ang = ang0 - this.hipYaw;
    this.legW += ((a.dead ? 0 : 1) - this.legW) * k;
    this.upW += ((a.dead ? 0 : 1 - a.override) - this.upW) * (1 - Math.exp(-14 * a.dt));
    this.spW += ((a.dead || !this.mx6 || !p.pistol || PISTOL_OLD || !this.acts.has('p_wf:L') ? 0 : a.spine ?? 0) - this.spW) * (1 - Math.exp(-10 * a.dt));
    const legT = new Map<string, number>();
    const pLoco = this.mx6 && p.pistol && !PISTOL_OLD && this.acts.has('p_wf:L');
    // 권총: 다리는 소총과 같은 8 방향 세트(실측 속도가 질주 6.4 m/s 까지라 걸음이 빨라지지 않음),
    // 상체만 권총 동작 (앞 · 왼 · 뒤 · 오른 4 방향 × 걷기/달리기를 각도 · 속도로 섞고 같은 걸음 주기로)
    const pUp = this.pUp; pUp.clear();
    if (moving && pLoco) {
      const x = (ang + Math.PI) / (Math.PI / 2);
      const i = Math.min(3, Math.floor(x));
      const t = x - i;
      for (const [j, dw] of [[i, 1 - t], [i + 1, t]] as [number, number][]) {
        if (dw <= 1e-4) continue;
        const [wn, rn] = P_DIRS[j];
        const W = P_SPEED[wn], R = P_SPEED[rn];
        const rw = wn === rn ? 0 : Math.min(1, Math.max(0, (a.speed - W) / (R - W)));
        for (const [n, gw] of [[wn, 1 - rw], [rn, rw]] as [string, number][]) if (gw > 1e-4) pUp.set(n, (pUp.get(n) ?? 0) + dw * gw);
      }
    }
    else if (pLoco && this.turnT <= 0) pUp.set('p_idle', 1);
    if (moving && this.mx6) {
      // 8 방향 × 빠르기 3단(걷기 · 달리기 · 질주): 방향은 가까운 두 동작을 각도로, 빠르기는 실측 속도 사이를 속도로 섞는다
      const sp = a.speed, W = MX6_SPEED.w, R = MX6_SPEED.r, Sp = MX6_SPEED.s;
      const gaits: [string, number][] = sp <= W ? [['w', 1]] : sp <= R ? [['w', (R - sp) / (R - W)], ['r', (sp - W) / (R - W)]]
        : sp <= Sp ? [['r', (Sp - sp) / (Sp - R)], ['s', (sp - R) / (Sp - R)]] : [['s', 1]];
      const x = (ang + Math.PI) / (Math.PI / 4);
      const i = Math.min(7, Math.floor(x));
      const t = x - i;
      let stride = 0;
      for (const [g, gw] of gaits) {
        if (gw <= 1e-4) continue;
        for (const [d, dw] of [[MX6_DIRS[i], 1 - t], [MX6_DIRS[i + 1], t]] as [string, number][]) {
          const n = `${g}_${d}`, w = gw * dw;
          legT.set(n, (legT.get(n) ?? 0) + w);
          stride += w * MX6_SPEED[g] * (this.acts.get(`${n}:L`)?.getClip().duration ?? 0.5);
        }
      }
      this.phase = (this.phase + (a.dt * a.speed) / Math.max(0.3, stride)) % 1;
      this.lastMove.set(a.forward / a.speed, Math.max(a.speed, this.lastMove.y - a.dt * 8));
      this.movedT = 0.35;
      this.stopName = '';
      this.turnT = 0;
      this.plantYaw *= Math.exp(-PLANT.release * a.dt);
    } else if (moving) {
      // 8 방향: 가까운 두 방향 동작을 각도로 섞고, 걸음 주기(phase)를 함께 맞춘다
      const slow = a.speed < 2.6;
      const F = slow ? 'walkFire2' : firing ? 'runFire' : 'run2';
      const Bk = slow ? 'walkBack' : a.speed < 4.5 ? 'bRun' : 'b';
      const dirs = [Bk, 'br', 'r', 'fr', F, 'fl', 'l', 'bl', Bk];
      const x = (ang + Math.PI) / (Math.PI / 4);
      const i = Math.min(7, Math.floor(x));
      const t = x - i;
      legT.set(dirs[i], (legT.get(dirs[i]) ?? 0) + 1 - t);
      legT.set(dirs[i + 1], (legT.get(dirs[i + 1]) ?? 0) + t);
      let stride = 0;
      for (const [n, w] of legT) { const c = this.acts.get(`${n}:L`)?.getClip(); stride += w * ((c as (THREE.AnimationClip & { speed?: number }) | undefined)?.speed ?? CLIP_SPEED[n] ?? 4) * (c?.duration ?? 0.5) / (STRIDE[n]?.[1] ?? 1); }
      this.phase = (this.phase + (a.dt * a.speed) / Math.max(0.3, stride)) % 1;
      this.lastMove.set(a.forward / a.speed, Math.max(a.speed, this.lastMove.y - a.dt * 8));
      this.movedT = 0.35;
      this.stopName = '';
      this.turnT = 0;
      // 걷기 시작: 고정했던 다리 비틀림을 빠르게 풀어 이동 방향 다리로 (한 프레임에 튀지 않게)
      this.plantYaw *= Math.exp(-PLANT.release * a.dt);
    } else {
      this.movedT = Math.max(0, this.movedT - a.dt);
      // 멈춤: 움직이다 멈춘 순간, 가던 방향에 맞는 멈춤 동작 한 번 (사격 중이 아니면)
      if (this.movedT > 0 && !firing && !this.mx6) {
        const [f, sp] = [this.lastMove.x, this.lastMove.y];
        this.stopName = f > 0.4 ? (sp > 3 ? 'runStop' : 'stop') : f < -0.4 ? (sp > 3 ? 'backRunStop' : 'backWalkStop') : '';
        if (this.stopName) { this.stopT = this.acts.get(`${this.stopName}:L`)!.getClip().duration; for (const g of ['L', 'U']) this.acts.get(`${this.stopName}:${g}`)?.reset().play(); }
        this.movedT = 0;
      }
      // 제자리 돌기 (발 고정): 조준이 돈 만큼 다리는 반대로 남겨 발이 땅에서 미끄러지지 않게.
      // 비틀림이 커지면(또는 멈춘 채 비틀려 있으면) 발을 디디며 정면으로 돌아온다
      const yr = a.yawRate;
      if (a.plant === false || a.dead) this.plantYaw = 0;
      else {
        this.plantYaw -= yr * a.dt;
        this.plantYaw = Math.atan2(Math.sin(this.plantYaw), Math.cos(this.plantYaw));
        this.stillT = Math.abs(yr) < 0.3 ? this.stillT + a.dt : 0;
        if (this.turnT > 0) {
          // 디딤 동작 동안 남은 시간에 맞춰 다리를 정면으로 (동작의 발 디딤과 함께 돈다)
          this.plantYaw *= 1 - Math.min(1, a.dt / Math.max(a.dt, this.turnT));
        } else if (this.stopT <= 0) {
          const big = Math.abs(this.plantYaw) > PLANT.stepAt;
          const settle = Math.abs(this.plantYaw) > PLANT.settleAt && this.stillT > PLANT.settleDelay;
          if (big || settle) {
            // 조준이 왼쪽으로 돌면 plantYaw 는 음수 → 왼쪽으로 디딤
            this.turnDir = this.plantYaw < 0 ? 1 : -1;
            this.turnName = this.mx6 ? (this.turnDir > 0 ? 't90L' : 't90R') : this.turnDir > 0 ? 'turnL' : 'turnR';
            const act = this.acts.get(`${this.turnName}:L`)!;
            const sc = PLANT.stepScale * (settle && !big ? 0.8 : 1);
            act.reset().setEffectiveTimeScale(sc).play();
            this.turnT = act.getClip().duration / sc;
            this.acts.get(`${this.turnName}:U`)?.reset().setEffectiveTimeScale(sc).play();
          }
        }
        // 아주 빠르게 돌면 상체가 끝없이 비틀리지 않게 한계 (이때만 발이 조금 끌림)
        this.plantYaw = Math.max(-PLANT.maxTwist, Math.min(PLANT.maxTwist, this.plantYaw));
      }
      if (this.stopT > 0) legT.set(this.stopName, 1);
      else if (this.turnT > 0) legT.set(this.turnName, 1);
      else legT.set(this.mx6 ? (firing ? 'idleA' : 'idleN') : 'idle', 1);
    }
    if (firing) this.stopT = 0;
    this.stopT = Math.max(0, this.stopT - a.dt);
    this.turnT = Math.max(0, this.turnT - a.dt);
    // 총 올리기: 대기 → 조준으로 바뀔 때 한 번
    if (firing && this.prevAim <= 0.5 && !moving && !this.mx6) { this.raiseT = 0.35; this.acts.get('raise:U')!.reset().setEffectiveTimeScale(2.4).play(); }
    this.prevAim = a.aim;
    this.raiseT = Math.max(0, this.raiseT - a.dt);
    const back = a.speed > 0.6 && a.forward / a.speed < -0.5;
    let upper = 'idle';
    if (this.raiseT > 0) upper = 'raise';
    else if (firing) upper = !moving ? 'fire' : a.speed < 3 ? 'walkFire2' : 'runFire';
    else if (moving) upper = back ? (a.speed < 2.6 ? 'bWalk' : 'bRun') : 'run';
    else if (this.stopT > 0 && this.acts.has(`${this.stopName}:U`)) upper = this.stopName;
    // mx6: 상체도 다리와 같은 8 방향 동작 (한 세트라 골반 흔들림과 가슴이 맞물림). 서 있으면 조준 대기 / 대기, 제자리 돌기는 돌기 동작 상체
    const upT = this.mx6 ? (moving ? (pUp.size ? pUp : legT) : new Map([[this.turnT > 0 ? this.turnName : pLoco ? 'p_idle' : firing ? 'idleA' : 'idleN', 1]])) : null;
    if (upT) upper = [...upT.entries()].sort((p, q) => q[1] - p[1])[0][0];
    let main = '', mw = 0, gain = 0, gw = 0;
    for (const [n, w] of legT) { if (w > mw) { mw = w; main = n; } gain += w * (STRIDE[n]?.[0] ?? 1); gw += w; }
    // 보폭 넓히기 가중치: 스프링으로 부드럽게 (멈추거나 방향을 바꿀 때 다리가 툭 바뀌지 않게)
    this.strideGain += ((gw > 0 ? gain / gw : 1) - this.strideGain) * (1 - Math.exp(-8 * a.dt));
    this.playing.legs = main; this.playing.upper = upper;
    for (const [name, act] of this.acts) {
      const [base, grp] = name.split(':');
      const want = grp === 'L' ? legT.get(base) ?? 0 : upT ? upT.get(base) ?? 0 : upper === base ? 1 : 0;
      // 섞기: 임계 감쇠 스프링 (지수 감쇠는 바뀌는 첫 프레임에 변화가 가장 커서 손 · 총이 한 번 툭 튀었다 —
      // 대기 → 달리기 시작 첫 프레임에 손이 17cm). 스프링은 0 속도에서 부드럽게 출발하고 선형이라 가중치 합도 유지된다
      const x = this.weights.get(name)! - want, v = this.weightV.get(name) ?? 0;
      const e = Math.exp(-BLEND_W * a.dt), c = (v + BLEND_W * x) * a.dt;
      let w = want + (x + c) * e;
      let nv = (v - BLEND_W * c) * e;
      if (w < 0 || w > 1) { w = Math.min(1, Math.max(0, w)); nv = 0; }
      this.weights.set(name, w);
      this.weightV.set(name, nv);
      act.setEffectiveWeight(w);
      // 이동 동작: 모두 같은 걸음 주기 위치로 (발이 미끄러지지 않고 방향이 바뀌어도 걸음이 이어짐)
      if ((grp === 'L' || this.mx6) && (CLIP_SPEED[base] || (this.mx6 && /^([wrs]|p)_(?!idle)/.test(base)))) { act.setEffectiveTimeScale(0); act.time = this.phase * act.getClip().duration; }
    }
    if (this.legW < 1e-3 && this.upW < 1e-3) return;
    for (const t of this.tracked) t.procQ.copy(t.bone.quaternion);
    this.procBodyP.copy(this.root.position);
    // 직접 만든 자세의 가슴 방향(세계) — 재장전처럼 상체만 직접 만든 동작일 때 다리 동작의 엉덩이 흔들림을 받지 않게
    this.model.updateMatrixWorld(true);
    this.torso.getWorldQuaternion(this.procTorsoW);
    this.forceMixerWrite();
    this.mixer!.update(a.dt);
    for (const t of this.tracked) {
      _q.copy(t.bone.quaternion);
      if (t.leg && this.strideGain > 1.001 && STRIDE_BONES.test(t.bone.name)) { _q3.copy(_q); _q.copy(t.restQ).slerp(_q3, this.strideGain); }
      t.bone.quaternion.copy(t.procQ).slerp(_q, t.leg ? this.legW : t.spine ? Math.max(this.upW, this.spW) : this.upW);
    }
    // 권총 상체: 권총 동작의 엉덩이와 지금 엉덩이(소총 다리 동작)의 차이를 배에서 되돌려 가슴 · 목이 원본 자세 그대로
    if (this.spW > 0.01 && this.abdomen && this.pUp.size && this.pistolHip(_q3)) {
      _q2.copy(this.root.quaternion).invert().multiply(_q3);
      _q.identity().slerp(_q2, this.spW);
      this.abdomen.quaternion.premultiply(_q);
    }
    _a.copy(this.root.position);
    this.root.position.copy(this.procBodyP).lerp(_a, this.legW);
    this.model.updateMatrixWorld(true);
    // 골반 비틀기 적용: 몸 전체를 돌린 뒤 배 · 가슴을 반씩 되돌려 상체는 조준 방향 그대로
    const hy = (this.hipYaw + this.plantYaw) * this.legW;
    if (Math.abs(hy) > 1e-3) {
      this.root.getWorldQuaternion(_q2);
      setWorld(this.root, _q2.premultiply(_yawQ.setFromAxisAngle(_Y, hy)), null);
      const parts = this.abdomen ? [this.abdomen, this.torso] : [this.torso];
      for (const o of parts) { o.getWorldQuaternion(_q2); setWorld(o, _q2.premultiply(_yawQ.setFromAxisAngle(_Y, -hy / parts.length)), null); }
    }
    this.applyLean(a);
    // 서 있을 때: 대기 동작이 골반을 앞으로 내밀고 상체를 뒤로 젖혀 배가 튀어나온 듯 보였다 → 허리 위를 앞으로 조금 숙여 어깨를 골반 위로
    if (!STAND_OLD && !a.dead && this.abdomen) {
      const st = (1 - Math.min(1, a.speed / 1.5)) * this.legW;
      // 달릴 때: 동작 원본이 상체를 많이 숙여(돌진하듯) → 허리를 조금 세움 (앞으로 달릴 때만, 뒤 · 옆은 그대로)
      const fr = Math.max(0, Math.min(1, (a.speed - 2) / 2)) * Math.max(0, a.forward / Math.max(a.speed, 1e-3)) * this.legW * (FIRE_OLD ? 1 : 1 - a.aim);
      const up6 = this.mx6 ? Math.max(0, Math.min(1, (a.speed - 2) / 3)) * Math.max(0, a.forward / Math.max(a.speed, 1e-3)) * this.legW : 0;
      if (this.mx6 && up6 > 0.01) {
        this.holder.getWorldQuaternion(_q2);
        const fw = _lv.set(0, 0, 1).applyQuaternion(_q2).setY(0).normalize();
        const ax = _la.crossVectors(_Y, fw).normalize();
        for (const [o, ang] of [[this.abdomen, MX6_UPRIGHT[0]], [this.torso, MX6_UPRIGHT[1]]] as [THREE.Object3D, number][]) { o.getWorldQuaternion(_q2); setWorld(o, _q2.premultiply(_leanQ.setFromAxisAngle(ax, -ang * up6)), null); }
      }
      if (fr > 0.01 && RUN_UPRIGHT[0] > 0 && !this.mx6) {
        this.holder.getWorldQuaternion(_q2);
        const fw = _lv.set(0, 0, 1).applyQuaternion(_q2).setY(0).normalize();
        const ax = _la.crossVectors(_Y, fw).normalize();
        for (const [o, ang] of [[this.abdomen, RUN_UPRIGHT[0]], [this.torso, RUN_UPRIGHT[1]]] as [THREE.Object3D, number][]) { o.getWorldQuaternion(_q2); setWorld(o, _q2.premultiply(_leanQ.setFromAxisAngle(ax, -ang * fr)), null); }
      }
      if (st > 0.01 && this.mx6 && a.plant !== false) {
        // 서 있을 때 (mx6 대기 = 전투 자세로 무릎이 깊게 굽음): 골반을 조금 올려 무릎을 펴고 배를 조금 세움. 발은 제자리
        this.holder.getWorldQuaternion(_q2);
        const fw = _lv.set(0, 0, 1).applyQuaternion(_q2).setY(0).normalize();
        const ax = _la.crossVectors(_Y, fw).normalize();
        const tips = [this.tipPos(this.legs[0], _g1).clone(), this.tipPos(this.legs[1], _g2).clone()];
        const fq = [this.legs[0].c.getWorldQuaternion(new THREE.Quaternion()), this.legs[1].c.getWorldQuaternion(new THREE.Quaternion())];
        this.root.getWorldPosition(_e); _e.y += MX6_STAND.lift * st;
        this.root.getWorldQuaternion(_q2); setWorld(this.root, _q2, _e);
        for (let i = 0; i < 2; i++) { const L = this.legs[i]; const kp = L.b.getWorldPosition(_g3).addScaledVector(fw, 0.3); this.solve(L, tips[i], kp); this.tipPos(L, _f); setWorld(L.c, fq[i], _f); }
        if (this.abdomen) { this.abdomen.getWorldQuaternion(_q2); setWorld(this.abdomen, _q2.premultiply(_leanQ.setFromAxisAngle(ax, -MX6_STAND.back * st)), null); }
      }
      if (st > 0.01 && !this.mx6) {
        this.holder.getWorldQuaternion(_q2);
        const fw = _lv.set(0, 0, 1).applyQuaternion(_q2).setY(0).normalize();
        const ax = _la.crossVectors(_Y, fw).normalize();
        // 골반을 발 위로 뒤로 옮기고(발은 제자리 · 무릎으로 받음)
        if (STAND_PITCH[2] > 0 || !FIRE_OLD) {
          const tips = [this.tipPos(this.legs[0], _g1).clone(), this.tipPos(this.legs[1], _g2).clone()];
          const fq = [this.legs[0].c.getWorldQuaternion(new THREE.Quaternion()), this.legs[1].c.getWorldQuaternion(new THREE.Quaternion())];
          this.root.getWorldPosition(_e).addScaledVector(fw, -STAND_PITCH[2] * st * (FIRE_OLD ? 1 : 1 - 0.8 * a.aim));
          // 서서 쏠 때: 조준 동작이 무릎을 깊게 굽혀 쪼그린 듯 보임 → 골반을 조금 올려 무릎을 편다 (발은 제자리)
          if (!FIRE_OLD) _e.y += (STANCE_OLD ? 0.045 * a.aim : 0.03 + 0.03 * a.aim) * st;
          this.root.getWorldQuaternion(_q2);
          setWorld(this.root, _q2, _e);
          for (let i = 0; i < 2; i++) {
            const L = this.legs[i];
            // 무릎 방향: 앞 + 바깥 (안쪽으로 모여 엉거주춤하게 보이던 것 → 발끝 방향으로)
            const kp = L.b.getWorldPosition(_g3);
            if (!STANCE_OLD) { this.root.getWorldPosition(_f); const out = (kp.x - _f.x) * ax.x + (kp.z - _f.z) * ax.z; kp.addScaledVector(ax, Math.sign(out) * 0.12); }
            this.solve(L, tips[i], kp.addScaledVector(fw, 0.3));
            this.tipPos(L, _f);
            setWorld(L.c, fq[i], _f);
          }
        }
        const parts: [THREE.Object3D, number][] = [[this.abdomen, STAND_PITCH[0]], [this.torso, STAND_PITCH[1]]];
        for (const [o, ang] of parts) { o.getWorldQuaternion(_q2); setWorld(o, _q2.premultiply(_leanQ.setFromAxisAngle(ax, ang * st)), null); }
      }
    }
    // 동작 다리: 발(IK 뼈)을 정강이 끝에 놓고, 낮은 발이 땅에 닿게 몸 높이 보정
    if (this.legW > 1e-3) {
      const hy = this.holder.matrixWorld.elements[13];
      const lowY = Math.min(this.tipPos(this.legs[0], _g1).y, this.tipPos(this.legs[1], _g2).y) - hy;
      this.root.getWorldPosition(_e);
      // 몸 높이 보정값(낮은 발을 땅에 붙이는 양)이 걸음마다 크게 출렁여 머리가 20~29cm 오르내렸다 (실제 달리기 6~8cm).
      // 달릴 때는 늦게 따라오는 평균 높이 둘레로 출렁임을 BOB 배로 줄인다. 서 있거나 걸을 때는 그대로
      const lift = this.restFootY - lowY;
      const rk = 1 - Math.exp(-a.dt / 0.35);
      this.liftAvg += (lift - this.liftAvg) * (this.liftInit ? rk : 1);
      this.liftInit = true;
      const run = Math.min(1, Math.max(0, (a.speed - 2.5) / 2));
      const k = this.mx6 ? MX6_BOB : 1 - (1 - BOB) * run;
      _e.y += (this.liftAvg + (lift - this.liftAvg) * k) * this.legW;
      this.root.getWorldQuaternion(_q2);
      setWorld(this.root, _q2, _e);
      // 몸을 낮춰 디딘 발이 땅 아래로 내려가면 그 다리 무릎을 굽혀 발을 땅 높이에 둔다 (발 각도는 그대로)
      const floor = hy + this.restFootY;
      for (const L of this.legs) {
        this.tipPos(L, _f);
        if (k < 1 && _f.y < floor - 1e-3) {
          L.c.getWorldQuaternion(_q4);
          _f.y = floor;
          L.b.getWorldPosition(_g3);
          this.solve(L, _f, _g3);
          this.tipPos(L, _f);
          setWorld(L.c, _q4, _f);
          continue;
        }
        L.c.getWorldQuaternion(_q2);
        setWorld(L.c, _q2, _f);
      }
      if (this.mx6 && !FOOT_LOCK.off) this.footLock(a, floor);
    }
    // 메뉴 · 상점(서 있는 기본 자세): 동작 원본은 두 발을 붙이고 다리를 곧게 펴서 바지가 한 덩어리처럼 보였다.
    // 발을 엉덩이 폭보다 조금 넓게 벌리고, 골반을 한쪽 다리로 살짝 옮겨 짝다리(체중 한쪽)로 선 자세로 다듬는다. 모델 모양은 그대로
    const wantStance = a.plant === false && a.speed < 0.6 && !a.dead ? 1 : 0;
    this.stance += (wantStance - this.stance) * (1 - Math.exp(-6 * a.dt));
    if (this.stance > 0.01 && this.legW > 0.5) this.applyStance(this.stance);
    const kp = (1 - Math.max(this.upW, this.spW)) * this.legW;
    if (kp > 0.01) {
      this.torso.getWorldQuaternion(_q2).slerp(this.procTorsoW, kp);
      setWorld(this.torso, _q2, null);
    }
    if (this.upW < 1e-3) return;
    // 옆 · 대각선 달리기 동작(총 없는 달리기)의 큰 몸 흔들림이 상체로 옮겨지지 않게:
    // 옆으로 가는 비율만큼 가슴을 똑바로 세운다 (앞 · 뒤 달리기의 자연스러운 숙임은 그대로)
    if (a.speed > 0.6 && !this.mx6) {
      const kUp = 0.8 * Math.min(1, Math.abs(a.lateral) / a.speed) * this.upW * this.legW;
      if (kUp > 0.01) {
        this.torso.getWorldQuaternion(_q2);
        const cur = _g3.set(0, 1, 0).applyQuaternion(_q.copy(_q2).multiply(_pq.copy(this.restTorsoQ).invert()));
        const want = _f.copy(cur).lerp(_e.set(0, 1, 0), kUp).normalize();
        _q.setFromUnitVectors(cur, want).multiply(_q2);
        setWorld(this.torso, _q, null);
      }
    }
    // 상체 동작에서 총 방향: 오른손 손잡이 → 왼손 받침. 조준 방향(수평)에 맞춰 가슴을 돌린다
    const R = this.gripPoint(this.hands[1], _g1);
    const L = this.gripPoint(this.hands[0], _g2);
    const f = _t.subVectors(L, R);
    const aim = _e.set(0, 0, 1).applyQuaternion(p.gunQ);
    const yaw = Math.atan2(aim.x, aim.z) - Math.atan2(f.x, f.z);
    const dy = Math.atan2(Math.sin(yaw), Math.cos(yaw)) * this.upW;
    this.torso.getWorldQuaternion(_q2);
    _q.setFromAxisAngle(_f.set(0, 1, 0), dy).multiply(_q2);
    setWorld(this.torso, _q, null);
    this.gripPoint(this.hands[1], this.clipGrip);
    this.gripPoint(this.hands[0], _g2);
    f.subVectors(_g2, this.clipGrip).normalize();
    // 조준 중에는 총을 수평에 가깝게 (총알은 수평으로 나감),
    // 이동 중에도 반쯤 (옆 · 대각선 달리기의 몸 기울기가 총을 위로 들어 올리지 않게)
    // (이동 여부로 0 → 0.65 가 한 프레임에 바뀌면 걷기 시작 순간 총 · 왼손이 10cm 튀므로 부드럽게)
    this.moveFlat += ((a.speed > 0.6 ? 0.65 : 0) - this.moveFlat) * (1 - Math.exp(-8 * a.dt));
    const flat = Math.max(a.aim * 0.85, this.moveFlat);
    if (flat > 0) { const h = Math.hypot(f.x, f.z) || 1; _e.set(f.x / h, 0, f.z / h); f.lerp(_e, flat).normalize(); }
    // 총 위쪽 = 가슴 위쪽을 총 방향에 수직으로
    this.torso.getWorldQuaternion(_q2).multiply(_q.copy(this.restTorsoQ).invert());
    const up = _f.set(0, 1, 0).applyQuaternion(_q2);
    up.addScaledVector(f, -up.dot(f)).normalize();
    const x = _e.crossVectors(up, f);
    _m.makeBasis(x, up, f);
    this.clipGunQ.setFromRotationMatrix(_m);
    for (let i = 0; i < 2; i++) this.arms[i].b.getWorldPosition(this.clipElbow[i]);
    this.clipW = this.upW;
  }

  /**
   * 발 고정 (mx6 이동 중): 걸음 주기를 이동 속도에 맞춰도 동작 원본의 디딤 구간에 남는 발 밀림(수 cm)을 없앤다.
   * 발목이 땅에 닿는 순간 그 자리를 기억하고, 떨어질 때까지 다리 IK 로 발을 그 자리에 둔다 (가중치는 부드럽게 오르내림)
   */
  private footLock(a: AnimInput, floor: number): void {
    const active = a.speed > 0.6 && !a.dead && a.plant !== false;
    const k = 1 - Math.exp(-FOOT_LOCK.rate * a.dt);
    for (let i = 0; i < 2; i++) {
      const L = this.legs[i];
      const tip = this.tipPos(L, _f);
      const contact = active && tip.y < floor + FOOT_LOCK.contact;
      if (contact && !this.lockOn[i]) { this.lockOn[i] = true; this.lockP[i].set(tip.x, tip.y, tip.z); }
      if (!contact) this.lockOn[i] = false;
      if (this.lockOn[i] && Math.hypot(tip.x - this.lockP[i].x, tip.z - this.lockP[i].z) > FOOT_LOCK.release) this.lockOn[i] = false;
      this.lockW[i] += ((this.lockOn[i] ? 1 : 0) - this.lockW[i]) * k;
      if (this.lockW[i] < 0.01) continue;
      const tx = tip.x + (this.lockP[i].x - tip.x) * this.lockW[i], tz = tip.z + (this.lockP[i].z - tip.z) * this.lockW[i];
      L.c.getWorldQuaternion(_q4);
      const target = _t.set(tx, tip.y, tz);
      L.b.getWorldPosition(_g3);
      this.solve(L, target, _g3);
      this.tipPos(L, _f);
      setWorld(L.c, _q4, _f);
    }
  }

  /** 가속 기울기 (LEAN): 몸이 받는 가속 방향으로 몸 전체를 발밑 땅을 축으로 기울인다 */
  private applyLean(a: AnimInput): void {
    if (LEAN.off || a.dt <= 0) return;
    // 세계 속도 = 조준 기준 앞(+z) · 왼쪽(+x) 성분을 세계로
    this.holder.getWorldQuaternion(_q2);
    const v = _lv.set(a.lateral, 0, a.forward).applyQuaternion(_q2).setY(0);
    if (a.dead || a.plant === false) v.set(0, 0, 0);
    this.velLag.lerp(v, 1 - Math.exp(-a.dt / LEAN.lag));
    // 목표 기울기 (세계 수평 벡터, 크기 = rad)
    const t = _la.subVectors(v, this.velLag).multiplyScalar(LEAN.k);
    if (t.length() > LEAN.max) t.setLength(LEAN.max);
    // 임계 감쇠 스프링으로 부드럽게 (속도가 0.1초 만에 바뀌어도 툭 꺾이지 않게)
    const w = LEAN.w, dt = a.dt, e = Math.exp(-w * dt);
    const d = _g3.subVectors(this.leanW, t);
    const c = _f.copy(this.leanWV).addScaledVector(d, w).multiplyScalar(dt);
    this.leanW.copy(t).add(d.add(c).multiplyScalar(e));
    this.leanWV.addScaledVector(c, -w).multiplyScalar(e);
    const ang = this.leanW.length() * this.legW;
    if (ang < 1e-3) return;
    _la.crossVectors(_Y, _lv.copy(this.leanW).normalize()).normalize();
    _leanQ.setFromAxisAngle(_la, ang);
    // 축: 몸 바로 아래 땅
    const gy = this.holder.matrixWorld.elements[13];
    this.root.getWorldPosition(_e);
    _f.set(_e.x, gy, _e.z);
    _e.sub(_f).applyQuaternion(_leanQ).add(_f);
    this.root.getWorldQuaternion(_q2);
    setWorld(this.root, _q2.premultiply(_leanQ), _e);
  }

  /**
   * three.js AnimationMixer 는 섞은 값이 지난 프레임 결과와 똑같으면 뼈에 쓰지 않는다 (PropertyMixer.apply).
   * 그런데 매 프레임 뼈를 휴식 자세로 되돌린 뒤 직접 만든 자세를 먼저 넣으므로, 거의 멈춰 있는 트랙(대기 동작의 오른쪽 쇄골 등)이
   * 두 프레임 연속 같은 값이면 동작 값이 빠지고 휴식 자세가 남아 오른팔 · 총이 한 프레임씩 튀었다 (대기 2.9초 · 3초 지점 등).
   * 지난 결과 칸을 다른 값으로 바꿔 두어 이번 프레임에는 항상 쓰게 한다. 이 칸은 다음 프레임에 새로 채워진다
   * (동작이 없으면 원래 값과 가중치 1 로 섞이므로 넣어 둔 값은 남지 않음).
   */
  private forceMixerWrite(): void {
    const m = this.mixer as unknown as { _bindings: { buffer: { [i: number]: number }; valueSize: number }[]; _accuIndex: number };
    if (!m._bindings) return;
    const slot = m._accuIndex; // update 에서 accuIndex = slot ^ 1 로 쓰고 slot 칸(지난 결과)과 비교한다
    for (const b of m._bindings) {
      const n = b.valueSize, o = (slot + 1) * n;
      for (let i = 0; i < n; i++) b.buffer[o + i] = 1e6;
    }
  }

  /** 손바닥 가운데 (손목 → 손가락 뿌리 55%) */
  private gripPoint(H: Hand, out: THREE.Vector3): THREE.Vector3 {
    H.palm.getWorldPosition(out);
    return out.lerp(H.fingers.getWorldPosition(_d), 0.55);
  }

  /** 팔이 짧아 목표에 닿지 않으면 쇄골을 목표 쪽으로 최대 0.5 만큼 돌린다 */
  private reach(L: Limb, H: Hand, T: THREE.Vector3): void {
    const S = L.a.getWorldPosition(_a);
    const ratio = S.distanceTo(T) / (L.len1 + L.len2);
    const k = Math.min(1, Math.max(0, (ratio - 0.8) / 0.25)) * 0.5;
    if (k <= 0) return;
    const C = H.clav.getWorldPosition(_b);
    const cur = _c.subVectors(S, C).normalize();
    const want = _d.subVectors(T, C).normalize();
    H.clav.getWorldQuaternion(_q2);
    _q.setFromUnitVectors(cur, want);
    _q.slerp(_pq.identity(), 1 - k);
    setWorld(H.clav, _q.multiply(_q2), null);
  }

  /** 장비 외형 적용 (메뉴 · 상점 미리보기 · 장비 관리 · 전투 모두 이 모델 하나를 쓴다) */
  setOutfit(looks: OutfitLooks): void { this.outfit?.apply(looks); this.fitBackHolsters(); }
  get outfitParts(): number { return this.outfit?.partCount ?? -1; }

  dispose(): void {
    this.outfit?.dispose();
    this.holder.removeFromParent();
    for (const g of this.geometries) g.dispose();
    this.material.dispose();
    for (const m of this.gearMats) m.dispose();
  }

  // ── 내부

  /** 2관절 IK: 목표 T, 꺾이는 쪽 힌트 pole. 닿지 못한 거리를 돌려준다 */
  /** 서 있는 자세 다듬기 (0~1): 발 벌리기 · 짝다리 */
  private applyStance(k: number): void {
    const [L0, L1] = this.legs;
    const h0 = L0.a.getWorldPosition(_st0), h1 = L1.a.getWorldPosition(_st1);
    const side = _st2.subVectors(h1, h0).setY(0);
    const hipW = side.length();
    if (hipW < 1e-3) return;
    side.multiplyScalar(1 / hipW);
    // 지금 발목(발) 위치와 무릎 (무릎은 굽는 방향 기준으로 씀)
    const f0 = this.tipPos(L0, _st3).clone(), f1 = this.tipPos(L1, _st4).clone();
    const k0 = L0.b.getWorldPosition(_st5).clone(), k1 = L1.b.getWorldPosition(_st6).clone();
    // 짝다리: 골반을 1번 다리 쪽으로 옮기고(엉덩이 폭의 18%) 살짝 낮춤 → 디딘 다리는 곧게, 반대 다리 무릎은 굽음
    this.root.getWorldPosition(_st7);
    _st7.addScaledVector(side, hipW * 0.18 * k);
    _st7.y -= 0.012 * k;
    this.root.getWorldQuaternion(_q2);
    setWorld(this.root, _q2, _st7);
    this.model.updateMatrixWorld(true);
    // 발 간격: 엉덩이 폭의 1.35배가 되도록 바깥쪽으로 (이미 넓으면 그대로)
    const cur = Math.abs(_st2.subVectors(f1, f0).dot(side));
    const add = Math.max(0, hipW * 1.35 - cur) * 0.5 * k;
    f0.addScaledVector(side, -add);
    f1.addScaledVector(side, add);
    // 굽힌 다리(0번) 발은 조금 앞 · 뒤 대신 살짝 안쪽 무릎 방향으로: 무릎 쪽(앞)으로 4 cm
    const fwd0 = _st2.subVectors(k0, h0).setY(0);
    if (fwd0.lengthSq() > 1e-6) f0.addScaledVector(fwd0.normalize(), 0.04 * k);
    for (const [L, f, kn] of [[L0, f0, k0], [L1, f1, k1]] as const) {
      L.c.getWorldQuaternion(_st8);
      this.solve(L, f, kn.addScaledVector(side, 0));
      this.tipPos(L, _st7);
      setWorld(L.c, _st8, _st7);
    }
  }

  private solve(L: Limb, T: THREE.Vector3, pole: THREE.Vector3): number {
    const S = L.a.getWorldPosition(_a);
    const toT = _b.subVectors(T, S);
    const dist = toT.length();
    const reach = L.len1 + L.len2 - 1e-4;
    const gap = Math.max(0, dist - reach);
    const d = Math.min(Math.max(dist, Math.abs(L.len1 - L.len2) + 1e-3), reach);
    const u = toT.multiplyScalar(1 / (dist || 1));
    const cosA = Math.min(1, Math.max(-1, (L.len1 * L.len1 + d * d - L.len2 * L.len2) / (2 * L.len1 * d)));
    const sinA = Math.sqrt(1 - cosA * cosA);
    // 꺾이는 방향: 리그의 팔꿈치 · 무릎 쪽
    const bend = _c.subVectors(pole, S);
    bend.addScaledVector(u, -bend.dot(u));
    const perp = Math.sqrt(bend.lengthSq());
    if (bend.lengthSq() < 1e-8) bend.set(0, -1, 0).addScaledVector(u, -u.y);
    bend.normalize();
    if (L.hingeRest) this.limitBend(L, u, bend, perp);
    const elbow = _e.copy(S).addScaledVector(u, L.len1 * cosA).addScaledVector(bend, L.len1 * sinA);
    // 위 뼈 → 팔꿈치
    const dirA = _s.subVectors(elbow, S).normalize();
    if (L.hingeRest) {
      // 팔: 위팔 방향 + 팔꿈치 경첩 축(= 어깨 · 팔꿈치 · 손 평면의 법선)으로 위팔 자세를 정한다.
      // (최단 회전만 쓰면 위팔 비틀림이 정해지지 않아, 팔이 몸 앞을 가로지르거나 두 동작을 섞는 중에 한 프레임에 40° 넘게 돌았다)
      const n = _hn.crossVectors(bend, u).normalize();
      _hm1.makeBasis(L.restDirA, L.hingeRest, _hx.crossVectors(L.restDirA, L.hingeRest));
      _hm2.makeBasis(dirA, n, _hx.crossVectors(dirA, n));
      _q.setFromRotationMatrix(_hm2.multiply(_hm1.transpose()));
      setWorld(L.a, _q.multiply(L.restQA), null);
    } else {
      // 다리: 골반이 휴식 자세에서 돈 만큼 휴식 방향 · 자세를 같이 돌린 뒤 최단 회전.
      // (세계 기준 휴식 자세에서 바로 돌리면 캐릭터가 뒤로 돌아선 동안(메뉴 · 남쪽 이동) 허벅지 · 정강이가 180° 비틀려
      //  다리 앞면이 뒤를 보고 골반 · 사타구니가 꼬여 가늘고 어색해 보였다)
      this.root.getWorldQuaternion(_lgR).multiply(_lgI.copy(this.restRootQ).invert());
      const rd = _lgD.copy(L.restDirA).applyQuaternion(_lgR);
      setWorld(L.a, _q.setFromUnitVectors(rd, dirA).multiply(_lgR).multiply(L.restQA), null);
    }
    // 아래 뼈 → 손 (실제 팔꿈치 위치에서)
    const E = L.b.getWorldPosition(_a);
    const dirB = _s.subVectors(T, E);
    if (dirB.lengthSq() < 1e-10) return gap;
    dirB.normalize();
    // 아래 뼈는 "위 뼈를 따라 돈 펴진 자세"에서 굽힌 만큼만 돌린다.
    // (세계 기준 차렷 방향에서 바로 돌리면, 왼팔뚝이 몸 앞을 가로질러 소총을 받칠 때 방향이 차렷 방향과 거의 반대(≈180°)가 되어
    //  회전축이 정해지지 않고 한 프레임에 팔뚝이 180° 뒤집혔다)
    L.a.getWorldQuaternion(_swA).multiply(_swInv.copy(L.restQA).invert());
    const baseDir = _swD.copy(L.restDirB).applyQuaternion(_swA);
    _swB.copy(_swA).multiply(L.restQB);
    setWorld(L.b, _q.setFromUnitVectors(baseDir, dirB).multiply(_swB), null);
    return gap;
  }

  /**
   * 팔 굽힘 방향이 어깨→손 축 둘레로 도는 속도 제한.
   * 팔꿈치 목표(동작 두 개를 섞은 팔꿈치 등)가 어깨→손 선 가까이 지나가면 수직 성분이 거의 0 이라 굽힘 방향이
   * 한두 프레임에 반 바퀴 돌았다 (달리며 사격 시작 순간 왼팔꿈치가 아래 → 위로 튐, 36°/프레임).
   * 목표가 선에서 충분히 떨어져 있으면 빠르게(초당 약 20 rad), 선 가까이면 천천히(초당 약 3 rad) 따라간다.
   */
  private limitBend(L: Limb, u: THREE.Vector3, bend: THREE.Vector3, perp: number): void {
    const prev = this.bendPrev.get(L);
    if (!prev || this.armDt <= 0) { this.bendPrev.set(L, bend.clone()); return; }
    // 이전 굽힘 방향을 이번 축에 수직으로 (축이 움직인 만큼)
    prev.addScaledVector(u, -prev.dot(u));
    if (prev.lengthSq() < 1e-8) { prev.copy(bend); return; }
    prev.normalize();
    const ang = Math.atan2(_hx.crossVectors(prev, bend).dot(u), prev.dot(bend));
    const conf = Math.min(1, Math.max(0, (perp / L.len1 - 0.08) / 0.25));
    const maxStep = (3 + 17 * conf) * this.armDt;
    if (Math.abs(ang) > maxStep) bend.copy(prev).applyAxisAngle(u, Math.sign(ang) * maxStep);
    prev.copy(bend);
  }

  /** 끝 뼈(손바닥)의 아래 뼈 축 비틀림 중 k 만큼을 아래 뼈로 옮긴다 (끝 뼈 월드 방향은 그대로) */
  private shareTwist(L: Limb, tip: THREE.Object3D, k: number): void {
    const fw = L.b.getWorldQuaternion(new THREE.Quaternion());
    const tw = tip.getWorldQuaternion(new THREE.Quaternion());
    const df = fw.clone().multiply(_pq.copy(L.restQB).invert());
    const dp = tw.clone().multiply(_pq.copy(L.restQC).invert());
    // 아래 뼈 기준 끝 뼈의 상대 회전 → 아래 뼈 축(현재 월드) 둘레 비틀림만
    const rel = df.clone().invert().multiply(dp);
    const ax = _f.copy(L.restDirB);
    const d = rel.x * ax.x + rel.y * ax.y + rel.z * ax.z;
    if (d * d + rel.w * rel.w < 1e-10) return;
    // 비틀림 각을 이전 프레임과 이어지게 (±180° 를 넘을 때 최단 경로가 반대로 바뀌어
    // 팔뚝이 한 프레임에 180° 뒤집히던 문제: 50% 나눔이면 정확히 180° 튐)
    let ang = 2 * Math.atan2(d, rel.w);
    const prev = this.twistPrev.get(L) ?? ang;
    while (ang - prev > Math.PI) ang -= 2 * Math.PI;
    while (ang - prev < -Math.PI) ang += 2 * Math.PI;
    // 한쪽으로 반 바퀴 넘게 감기면(팔꿈치가 아래 → 위로 넘어갈 때 등) 같은 자세의 반대쪽 표현으로 천천히(약 0.3초) 풀어 준다.
    // (한 번에 다시 감으면 나눔 50% 때문에 팔뚝이 한 프레임에 180° 뒤집힌다) — wind 는 감긴 바퀴 수
    let wind = this.twistWind.get(L) ?? 0;
    if (this.armDt <= 0) {
      // 시간이 멈춘 화면(메뉴 · 상점 배경): 이어붙이지 않고 기본 각(±180°)으로 — 프레임 수에 따라 자세가 바뀌지 않게
      ang = 2 * Math.atan2(d, rel.w); ang = Math.atan2(Math.sin(ang), Math.cos(ang)); wind = 0;
    }
    const wantWind = Math.abs(ang) > Math.PI ? Math.round(ang / (2 * Math.PI)) : 0;
    const step = 3 * this.armDt;
    wind += Math.max(-step, Math.min(step, wantWind - wind));
    // 기록 값이 아주 커지면 각과 바퀴 수를 함께 옮겨 둔다 (보이는 자세는 그대로)
    if (Math.abs(ang) > 3 * Math.PI) { const w = Math.sign(ang); ang -= w * 2 * Math.PI; wind -= w; }
    this.twistPrev.set(L, ang);
    this.twistWind.set(L, wind);
    const part = new THREE.Quaternion().setFromAxisAngle(ax, (ang - wind * 2 * Math.PI) * k);
    setWorld(L.b, df.multiply(part).multiply(L.restQB), null);
    setWorld(tip, tw, null);
  }

  /** 아래 뼈 끝 (발목) 위치 */
  private tipPos(L: Limb, out: THREE.Vector3): THREE.Vector3 {
    L.b.getWorldPosition(out);
    L.b.getWorldQuaternion(_q);
    _q.multiply(_pq.copy(L.restQB).invert());
    return out.addScaledVector(_c.copy(L.restDirB).applyQuaternion(_q), L.len2);
  }

  // ── 근접 무기 거는 자리 (모델 몸에 붙어 같이 움직임)

  /** 칼: 오른 허벅지 바깥 · 마체테: 왼 허리 · 방망이 · 도끼: 등 (손잡이 끝 위치 · 방향, 휴식 자세 몸 기준) */
  private readonly holsters = new Map<string, THREE.Object3D>();

  holster(id: string): THREE.Object3D | null { return this.holsters.get(id) ?? null; }

  /** 등에 메는 무기(방망이 · 도끼) 자리: 몸통 뼈 기준 기본 위치 · 등 방향(몸통 지역) · 몸 등 표면까지 거리 */
  private backSpot: { low: THREE.Vector3; top: THREE.Vector3; back: THREE.Vector3; lowD: number; topD: number } | null = null;

  /**
   * 근접 무기 거는 자리. 모델 메시 표면(휴식 자세 정점)을 재서 몸에 붙인다 (떠 있거나 몸을 뚫지 않게).
   * 무기 원점 = 손잡이 끝, 무기 길이 방향 = 원점에서 +y.
   * - 칼: 오른 허벅지 바깥, 날은 아래 (허벅지 뼈에 붙어 다리와 같이 움직임)
   * - 마체테: 왼 허리 · 허벅지 바깥, 날은 아래 · 살짝 뒤
   * - 방망이 · 도끼: 등에 비스듬히, 손잡이는 오른 어깨 뒤 위. 배낭을 메면 배낭 바깥으로 (fitBackHolsters)
   */
  private addHolsters(): void {
    const get = (n: string) => this.model.getObjectByName(n)!;
    const R = this.rig;
    this.holder.updateMatrixWorld(true);
    let mesh!: THREE.SkinnedMesh;
    this.model.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh && !mesh) mesh = o as THREE.SkinnedMesh; });
    const g = mesh.geometry;
    const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    const names = mesh.skeleton.bones.map((b) => b.name);
    // 정점: 휴식 자세 월드 위치 · 가장 큰 가중치 뼈
    // 뼈 행렬을 먼저 갱신 (첫 그리기 전이면 뼈 행렬이 0이라 모든 정점이 몸 중심 한 점으로 모여, 칼집이 다리 사이에 달렸음)
    mesh.skeleton.update();
    const n = g.getAttribute('position').count;
    const P = new Float32Array(n * 3);
    const dom: string[] = new Array(n);
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
      let best = 0, bw = -1;
      for (let c = 0; c < 4; c++) { const w = sw.getComponent(i, c); if (w > bw) { bw = w; best = si.getComponent(i, c); } }
      dom[i] = names[best];
    }
    const hipL = get(R.leg[0][0]).getWorldPosition(new THREE.Vector3());
    const hipR = get(R.leg[1][0]).getWorldPosition(new THREE.Vector3());
    const kneeR = get(R.leg[1][1]).getWorldPosition(new THREE.Vector3());
    const thighLen = hipR.distanceTo(kneeR);
    // 높이 y0~y1 · 쪽(side: +1 왼쪽 +x, -1 오른쪽) 정점 중 가장 바깥 x 와 그 높이대 평균 z
    const outer = (y0: number, y1: number, side: number, ok: (b: string) => boolean) => {
      let x = 0, zs = 0, cnt = 0;
      for (let i = 0; i < n; i++) {
        const y = P[i * 3 + 1];
        if (y < y0 || y > y1 || P[i * 3] * side <= 0 || !ok(dom[i])) continue;
        x = Math.max(x, P[i * 3] * side); zs += P[i * 3 + 2]; cnt++;
      }
      return cnt ? { x: x * side, z: zs / cnt } : null;
    };
    const legR = (b: string) => b === R.leg[1][0] || b === R.leg[1][1] || b === R.root || /Hips|Abdomen/.test(b);
    const legL = (b: string) => b === R.leg[0][0] || b === R.leg[0][1] || b === R.root || /Hips|Abdomen/.test(b);
    const spots: [string, THREE.Object3D, THREE.Vector3, THREE.Euler][] = [];
    // 칼: 허벅지 위쪽 1/4 높이에 손잡이, 칼집 두께만큼 띄움
    const ky = hipR.y - thighLen * 0.18;
    const k = outer(ky - thighLen * 0.25, ky + 0.02, -1, legR);
    if (k) spots.push(['knife', get(R.leg[1][0]), new THREE.Vector3(k.x + 0.016, ky, k.z + 0.01), new THREE.Euler(Math.PI + 0.04, 0, 0.06)]);
    // 마체테: 허리띠 높이 왼쪽에 손잡이, 날은 허벅지 바깥을 따라 아래 · 살짝 뒤로
    const my = hipL.y + 0.02;
    const m = outer(my - thighLen * 0.45, my + 0.03, 1, legL);
    if (m) spots.push(['machete', get(R.leg[0][0]), new THREE.Vector3(m.x + 0.028, my, m.z - 0.01), new THREE.Euler(Math.PI + 0.16, 0, -0.05)]);
    // 등: 손잡이는 왼 엉덩이 뒤, 끝(방망이 굵은 쪽 · 도끼 머리)은 오른 어깨 뒤 위로 비스듬히
    for (const [id, bone, pos, rot] of spots) {
      const o = new THREE.Object3D();
      o.name = `holster-${id}`;
      _m.copy(bone.matrixWorld).invert().multiply(new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromEuler(rot), new THREE.Vector3(1, 1, 1)));
      _m.decompose(o.position, o.quaternion, o.scale);
      bone.add(o);
      this.holsters.set(id, o);
    }
    const neck = get('Neck').getWorldPosition(new THREE.Vector3());
    const hipY = (hipL.y + hipR.y) / 2;
    const inv = this.torso.matrixWorld.clone().invert();
    const back = new THREE.Vector3(0, 0, -1).transformDirection(inv);
    // 아래 끝: 왼 엉덩이 뒤 (엉덩이 표면), 위 끝: 오른 어깨 뒤 (등 표면)
    const lowW = new THREE.Vector3(0.1, hipY + 0.06, 0), topW = new THREE.Vector3(-0.17, neck.y + 0.03, 0);
    const surf = (c: THREE.Vector3, r: number, dy: number) => {
      let z = 0;
      for (let i = 0; i < n; i++) {
        if (Math.abs(P[i * 3 + 1] - c.y) > dy || Math.abs(P[i * 3] - c.x) > r || /Arm|Palm|Hand|Finger|Thumb|Shoulder/.test(dom[i])) continue;
        z = Math.min(z, P[i * 3 + 2]);
      }
      return z;
    };
    lowW.z = surf(lowW, 0.1, 0.06);
    topW.z = surf(topW, 0.12, 0.12);
    const low = lowW.applyMatrix4(inv), top = topW.applyMatrix4(inv);
    this.backSpot = { low, top, back, lowD: low.dot(back), topD: top.dot(back) };
    for (const id of ['bat', 'axe', 'katana', 'sledge']) {
      const o = new THREE.Object3D();
      o.name = `holster-${id}`;
      this.torso.add(o);
      this.holsters.set(id, o);
    }
    this.fitBackHolsters();
  }

  /**
   * 방망이 · 도끼 자리: 아래 끝은 엉덩이 표면 + 여유, 위 끝은 등 · 배낭 · 조끼 바깥면 + 여유.
   * 몸통 뼈 지역 좌표에서 재므로 자세와 무관 (배낭을 바꿀 때마다 다시 잼)
   */
  private fitBackHolsters(): void {
    const S = this.backSpot;
    if (!S) return;
    this.torso.updateMatrixWorld(true);
    const inv = this.torso.matrixWorld.clone().invert();
    let d = S.topD;
    const v = new THREE.Vector3();
    for (const part of this.outfit?.parts ?? []) {
      // 몸통 뼈에 붙은 부품(배낭 · 판)만: 다른 뼈 부품은 자세에 따라 위치가 바뀐다
      let up: THREE.Object3D | null = part.parent;
      while (up && up !== this.torso) up = up.parent;
      if (!up) continue;
      part.updateMatrixWorld(true);
      part.traverse((o) => {
        const me = o as THREE.Mesh;
        if (!me.isMesh || (me as THREE.SkinnedMesh).isSkinnedMesh) return;
        const pos = me.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(me.matrixWorld).applyMatrix4(inv);
          d = Math.max(d, v.dot(S.back));
        }
      });
    }
    const clear = 0.03 / this.scale;
    const a = S.low.clone().addScaledVector(S.back, clear);
    const b = S.top.clone().addScaledVector(S.back, d - S.topD + clear);
    const dir = b.sub(a).normalize();
    for (const id of ['bat', 'axe', 'katana', 'sledge']) {
      const o = this.holsters.get(id);
      if (!o) continue;
      o.position.copy(a);
      o.quaternion.setFromUnitVectors(_Y, dir);
    }
  }

  // ── 장비: 모자 · 배낭 (뼈에 붙임)

  private readonly gearMats: THREE.Material[] = [];

  private addGear(): void {
    const mat = (color: number) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true }); this.gearMats.push(m); return m; };
    const geo = <T extends THREE.BufferGeometry>(g: T) => { this.geometries.push(g); return g; };
    const cap = mat(0x7a2a1f), pack = mat(0x6d5c3c), strap = mat(0x1b1c1c);
    // 머리 위치 · 크기 (휴식 자세): 머리 뼈 위쪽 정점 범위로 추정
    const headPos = this.head.getWorldPosition(new THREE.Vector3());
    const box = new THREE.Box3().setFromObject(this.holder);
    const top = box.max.y;
    const headR = Math.max(0.09, (top - headPos.y) * 0.55);
    const attach = (o: THREE.Object3D, bone: THREE.Object3D, pos: THREE.Vector3) => {
      // 월드(휴식 자세)에서 원하는 위치 · 회전(없음) → 뼈 지역 좌표
      _m.copy(bone.matrixWorld).invert().multiply(new THREE.Matrix4().compose(pos, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)));
      _m.decompose(o.position, o.quaternion, o.scale);
      o.traverse((x) => { const mm = x as THREE.Mesh; if (mm.isMesh) { mm.castShadow = true; mm.receiveShadow = true; } });
      bone.add(o);
    };
    // 모자: 반구 + 챙 (앞 +z)
    const capG = new THREE.Group();
    const dome = new THREE.Mesh(geo(new THREE.SphereGeometry(headR * 1.08, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2)), cap);
    dome.scale.set(1, 0.8, 1.05);
    const brim = new THREE.Mesh(geo(new THREE.BoxGeometry(headR * 1.7, 0.018, headR * 1.1)), cap);
    brim.position.set(0, 0.005, headR * 1.15);
    capG.add(dome, brim);
    attach(capG, this.head, _a.set(headPos.x, top - headR * 0.62, headPos.z + headR * 0.08));
    // 배낭 + 침낭 (등 -z)
    const torsoPos = this.torso.getWorldPosition(new THREE.Vector3());
    const packG = new THREE.Group();
    const body = new THREE.Mesh(geo(new THREE.BoxGeometry(0.3, 0.36, 0.15)), pack);
    const roll = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 10)), strap);
    roll.rotation.z = Math.PI / 2;
    roll.position.set(0, 0.22, 0);
    packG.add(body, roll);
    attach(packG, this.torso, _a.set(torsoPos.x, torsoPos.y + 0.02, torsoPos.z - 0.2));
  }
}

/** 뼈의 월드 회전(· 위치)을 맞추도록 지역 값을 정하고 아래 뼈 행렬까지 갱신 */
function setWorld(bone: THREE.Object3D, worldQ: THREE.Quaternion, worldPos: THREE.Vector3 | null): void {
  const parent = bone.parent!;
  parent.matrixWorld.decompose(_s, _pq, _d);
  const q = _pq.invert().multiply(worldQ);
  if (worldPos) bone.position.copy(parent.worldToLocal(_s.copy(worldPos)));
  bone.quaternion.copy(q);
  bone.updateMatrixWorld(true);
}

function clampN(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }
