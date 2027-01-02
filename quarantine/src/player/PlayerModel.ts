const GAZE_OLD = typeof location !== 'undefined' && /[?&]gaze=old\b/.test(location.search);
const RECBODY_OLD = typeof location !== 'undefined' && /[?&]recbody=old\b/.test(location.search);
import { RLSYNC_OLD, magEvents, SG_SHELLS, SG_T0, SG_CYCLE, sgInsert, SG_PUMP, type MagEvents } from '../weapons/ReloadTiming';
import type { OutfitLooks } from './OutfitRenderer';
import * as THREE from 'three';
import { EFFECTS_CONFIG, PLAYER_CONFIG, WEAPON_CONFIG } from '../config/GameConfig';
import { clamp, damp, wrapAngle } from '../core/random';
import { GUNS, GunId, MELEE, MeleeId, MeleeStyle } from '../weapons/WeaponData';
import { AnimInput, PlayerSkin, RigPose, SkinRig } from './PlayerSkin';

/** 애니메이션에 필요한 상태 (게임 로직 → 시각 계층, 한 방향) */
export interface PlayerVisualState {
  position: THREE.Vector3;
  aimYaw: number;
  velocity: THREE.Vector3;
  /** 조준 자세 유지 여부 (사격 중 · 최근 사격) */
  aiming: boolean;
  reloading: boolean;
  reloadProgress: number;
  /** 이번 재장전 시간(초): 소리와 같은 시점표(ReloadTiming)로 손을 움직이려고 */
  reloadTime?: number;
  /** 마우스 커서(터치 조준) 지점 (월드). 고개 · 시선이 이쪽을 봄 (없으면 조준 방향 앞) */
  aimPoint?: THREE.Vector3;
  /** 들고 있는 총 · 교체 전 총 · 교체 진행도(0~1, 교체 중 아니면 -1) */
  gunId: GunId;
  switchFrom: GunId | null;
  switchProgress: number;
  /** 근접 무기 · 휘두르기 진행도(0~1, 아니면 -1) · 그 무기 · 타격 순간 비율 */
  meleeId: MeleeId;
  meleeProgress: number;
  swingId: MeleeId;
  swingHitFraction: number;
  /** 메뉴 · 상점 등 전투가 아닌 화면: 조준 · 재장전 · 근접 · 반동 · 피격 자세를 즉시 풀고 기본 대기 자세로 */
  rest?: boolean;
}

/** 총기 모델: 총구는 모두 같은 위치(GUN_TIP_Z), 손 위치 · 탄창 위치만 다르다 */
interface GunModel {
  group: THREE.Group;
  /** 직접 만든 총 부품 · 3D 모델 (둘 중 하나만 보임) */
  proc: THREE.Group;
  model: THREE.Object3D | null;
  mag: THREE.Mesh;
  /** 지금 쓰는 손 위치 (직접 만든 총 / 3D 모델 값 중 하나를 복사) */
  grip: THREE.Vector3;
  support: THREE.Vector3;
  magwell: THREE.Vector3;
  procPts: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  modelPts: [THREE.Vector3, THREE.Vector3, THREE.Vector3] | null;
  /** 3D 모델의 손잡이를 이전 손잡이 위치에 맞추는 앞뒤 이동 (총구 · 총구 불꽃도 같이 이동) */
  shift: number;
  modelShift: number;
}

/**
 * 3D 총 모델(Quaternius Ultimate Gun Pack)의 손 위치: [손잡이, 앞손(받침), 탄창 꽂는 곳], 모델 좌표 (원점 = 총구, +z 총구 방향).
 * 옆모습 렌더 + 5 cm 격자에서 직접 읽은 값.
 */
const GUN_MODEL_POINTS: Record<GunId, [number, number, number][]> = {
  ar12: [[0, -0.093, -0.603], [0, -0.045, -0.298], [0, -0.09, -0.463]],
  p9: [[0, -0.065, -0.173], [0.03, -0.075, -0.16], [0, -0.115, -0.18]],
  viper: [[0, -0.075, -0.3], [0, -0.07, -0.1], [0, -0.07, -0.18]], // 받침 손: 탄창 바로 앞이 아니라 총몸 앞쪽 (지향사격 때 왼팔이 접히지 않게)
  bulldog: [[0, -0.053, -0.749], [0, -0.05, -0.38], [0, -0.058, -0.644]],
  titan: [[0, -0.149, -0.583], [0, -0.074, -0.24], [0, -0.114, -0.769]],
  // 무기고 추가 3종 (옆모습 5 cm 격자에서 읽음)
  magnum: [[0, -0.07, -0.26], [0.03, -0.08, -0.245], [0, -0.02, -0.17]],
  hawk: [[0, -0.06, -0.9], [0, -0.045, -0.55], [0, -0.05, -0.72]],
  havoc: [[0, -0.06, -0.73], [0, -0.045, -0.2], [0, -0.05, -0.6]],
};

interface MeleeModel {
  group: THREE.Group;
  /** 들고 있지 않을 때 위치 (상체 좌표) · 회전 */
  holsterPos: THREE.Vector3;
  holsterRot: THREE.Euler;
}

// ── 치수 (단위: m). 발바닥 = y 0
const HIP_H = 0.92;
const THIGH = 0.44;
const SHIN = 0.42;
const UPPER_ARM = 0.335;
const FOREARM = 0.33;
/** 상체 기준 소총 위치: 총구 = muzzleOffset 이 되도록 맞춘다 */
const MUZ = WEAPON_CONFIG.muzzleOffset;
const GUN_TIP_Z = 0.72;
/**
 * 권총 조준 자세 (양손 앞으로 쭉): 조준할 때 권총을 이만큼 옮긴다 (상체 좌표, +x 캐릭터 왼쪽 = 몸 가운데 쪽, +y 위, +z 앞).
 * 총알 시작점도 같이 옮겨 총구에서 나가게 한다 (muzzleAdjust)
 */
// 참고(이등변 자세): 두 팔을 쭉 뻗어 권총을 눈 바로 앞 높이로. 예전 0.09 는 어깨 높이라 눈보다 15cm 아래였음 (?shoulder=old)
const PISTOL_AIM = new THREE.Vector3(0.1, /[?&]shoulder=old\b/.test(typeof location !== 'undefined' ? location.search : '') ? 0.09 : 0.2, 0.18);
/**
 * 재장전 자세 (총 위치 · 회전 더하기): 연속 프레임으로 보니 팔을 뻗은 채 조준 높이로 총을 들고 있어 어색했음
 * → 총을 몸 쪽으로 더 당기고, 총구를 더 내리고, 탄창 구멍이 왼손을 보게 더 눕힘. 권총은 가슴 앞까지 당김. ?rl=old 로 이전
 */
const STANCE_OLD = typeof location !== 'undefined' && /[?&]stance=old\b/.test(location.search);
const RL_OLD = typeof location !== 'undefined' && /[?&]rl=old\b/.test(location.search);
/**
 * 샷건 재장전 (튜브 탄창): 탄창을 빼고 끼우는 소총 동작 대신 왼손이 왼쪽 허리에서 탄을 한 발씩 꺼내
 * 총 아래 장전구에 밀어 넣기 4번 → 펌프 당겼다 밀기. 총은 장전구가 왼손 쪽을 보게 더 눕힘. ?sgrl=old 로 예전(탄창식)
 */
const SGRL_OLD = typeof location !== 'undefined' && /[?&]sgrl=old\b/.test(location.search);
const SHELL_FED: Partial<Record<GunId, boolean>> = SGRL_OLD ? {} : { bulldog: true };
const SG_POSE = { x: -0.02, y: -0.03, z: -0.02, rx: 0.12, rz: 0.35 };
const RELOAD_POSE = RL_OLD
  ? { x: 0.07, y: 0.06, z: 0.12, rx: 0.28, ry: 0.32, rz: 0.6, chest: 0.1, pz: 0, py: 0 }
  : { x: 0.05, y: 0.03, z: 0.22, rx: 0.42, ry: 0.36, rz: 0.72, chest: 0.16, pz: 0.1, py: 0.06 };
/**
 * 권총 대기(쏘지 않을 때 · 달릴 때): 예전엔 두 손을 배 앞 몸에 붙여 쥐어 팔꿈치가 양옆으로 크게 벌어졌다.
 * 명치 높이로 올리고 몸에서 앞으로 띄워 팔꿈치가 아래로 떨어지는 준비 자세 (총구는 앞 아래 45도쯤). ?pis=old 로 예전
 */
const PIS_OLD = typeof location !== 'undefined' && /[?&]pis=old\b/.test(location.search);
// 권총 대기: 압축 준비 자세(참고: compressed ready) — 두 손으로 명치 앞 가까이, 팔꿈치는 옆구리로. 예전(?ready=old)은 팔을 쭉 뻗어 사타구니 앞으로 내렸음
const PISTOL_REST = PIS_OLD ? { x: 0.05, y: 0.06, z: 0, rx: 0, down: 0, out: 0 }
  : /[?&]ready=old\b/.test(typeof location !== 'undefined' ? location.search : '') ? { x: 0, y: 0.2, z: 0.12, rx: 0.1, down: 0.22, out: 0.02 }
  : { x: 0, y: 0.36, z: 0.02, rx: 0.08, down: 0.3, out: 0.06 };
/**
 * 권총 달리기 (쏘지 않을 때): 두 손을 가슴 앞에 모아 쥔 채 달리면 폰을 든 것처럼 어색했다.
 * 오른손 한 손으로 오른쪽 허리 앞에 총구를 앞 아래로 들고, 왼팔은 걸음과 반대로 흔든다. ?parm=old 로 예전
 */
const PARM_OLD = typeof location !== 'undefined' && /[?&]parm=old\b/.test(location.search);
/** 재장전 중 몸 동작 (Mixamo Reloading 의 배 · 가슴). ?rlbody=old 로 끔 */
const RLBODY_OLD = typeof location !== 'undefined' && /[?&]rlbody=old\b/.test(location.search);
const PISTOL_CARRY = { x: -0.16, y: 0.02, z: -0.06, rx: 0.95 };
const LEFT_SWING = { x: 0.17, y: 0.13, z: 0.02, lift: 0.4, gain: 0.35, max: 0.16, back: 0.16 };
/** 근접 공격 중 소총 위치 이동 (상체 좌표): 왼손에 든 채 왼쪽 허리 옆, 총구는 앞 아래로 */
const MELEE_GUN = new THREE.Vector3(0.36, -0.42, 0.08);
const GUN_POS = new THREE.Vector3(MUZ.x, MUZ.y - HIP_H, MUZ.z - GUN_TIP_Z);
/** 상체 회전 (조준 자세에서 왼쪽 어깨가 앞으로) */
const CHEST_TWIST = -0.35;
/**
 * 소총 견착 (조준 중): 개머리판 끝이 오른쪽 어깨 관절에서 이만큼 떨어진 곳(어깨 앞 오목한 곳)에 닿게 총을 당긴다.
 * fwd = 조준 방향 앞, in = 몸 안쪽(왼쪽), down = 아래 (m)
 */
/** ?shoulder=old: 견착 다듬기 전 (총이 어깨 관절 높이 · 머리는 꼿꼿이 → 눈이 조준선보다 18cm 위, 가슴 앞에 든 듯 보임) */
const SHOULDER_OLD = typeof location !== 'undefined' && /[?&]shoulder=old\b/.test(location.search);
// 참고: 개머리판은 방아쇠 쪽 어깨 오목한 곳(어깨 관절 바로 안쪽), 총을 얼굴로 올림(얼굴을 총에 숙이지 않음)
const SHOULDER_POCKET = SHOULDER_OLD ? { fwd: 0.07, in: 0.05, down: 0.04 } : { fwd: 0.05, in: 0.02, down: -0.09 };
/** 상체 정면으로 돌리는 정도 (0 = 동작 그대로 왼쪽 어깨가 앞으로 틀어짐, 1 = 어깨선이 조준 방향과 직각) */
const SQUARE = SHOULDER_OLD ? 0 : 0.55;
/** 준비 자세(로우 레디): 총구 내림 각도(rad) · 개머리판 자리(어깨 기준 앞 · 안쪽 · 아래 m) */
const READY_OLD = typeof location !== 'undefined' && /[?&]ready=old\b/.test(location.search);
const ELBOW_READY = { down: [0.3, 0.22] as const, out: [0.04, 0.12] as const };
const MOVEGUN_OLD = typeof location !== 'undefined' && /[?&]movegun=old\b/.test(location.search);
const READY_LOW: Record<string, number> = { bulldog: 0.12, havoc: 0.12, hawk: 0.1 };
const READY = { down: 0.5, yaw: 0.05, fwd: 0.05, in: 0.0, dn: 0.02 };
/** 뺨 대기: 고개 숙임 · 개머리판 쪽 기울임 (rad) */
const CHEEK = SHOULDER_OLD ? { pitch: 0, roll: 0 } : { pitch: 0.12, roll: -0.07 };
/**
 * 기관단총(Viper): 어깨에 견착하지 않는 지향사격 — 총을 가슴 아래 · 명치 높이로 내려 앞으로 내밀어 든다
 * (개머리판은 오른쪽 옆구리 앞). 어깨 기준 앞 · 안쪽 · 아래 (m). 예전(가슴 앞 턱 높이): ?smg=old
 */
const SMG_OLD = typeof location !== 'undefined' && /[?&]smg=old\b/.test(location.search);
const POINT_POCKET: Partial<Record<GunId, { fwd: number; in: number; down: number }>> = {
  titan: SHOULDER_OLD ? undefined : { fwd: 0.05, in: 0.02, down: 0.04 },
  havoc: SHOULDER_OLD ? undefined : { fwd: 0.05, in: 0.02, down: 0.1 },
  viper: SMG_OLD ? { fwd: 0.3, in: 0.07, down: 0.12 } : SHOULDER_OLD ? { fwd: 0.3, in: 0.04, down: 0.3 } : { fwd: 0.42, in: 0.1, down: 0.16 },
};
/** 긴 총 팔꿈치 방향 목표: 어깨 · 손 가운데에서 아래 · 바깥으로 (m). [왼팔(받침), 오른팔(방아쇠)] */
// 방아쇠 팔꿈치: 조금 들어 바깥으로 (어깨 오목한 곳을 만듦, 약 45도 · 닭날개처럼 어깨 위로는 아님). ?shoulder=old 로 예전
const ELBOW_DOWN = SHOULDER_OLD ? { weight: 0.85, down: [0.3, 0.22] as const, out: [0.02, 0.12] as const } : { weight: 0.85, down: [0.3, 0.13] as const, out: [0.02, 0.2] as const };
const ZERO = new THREE.Vector3();

const COLORS = {
  jacket: 0x4b5437, vest: 0x2a2d2e, pants: 0x34404f, boots: 0x2b2118, skin: 0xc79878, glove: 0x1e1e1e,
  cap: 0x7a2a1f, pack: 0x6d5c3c, gunMetal: 0x1f2124, gunFurniture: 0x5e533f, strap: 0x1b1c1c,
};

/**
 * 절차적 사람형 캐릭터 + 절차적 애니메이션.
 * 게임 로직과 분리된 순수 시각 계층: update() 는 상태를 읽기만 하고 아무것도 바꾸지 않는다.
 * - 하체: 이동 방향으로 비틀고 걷기 주기에 맞춰 다리를 휘두름. 낮은 발이 항상 지면에 닿도록 높이 보정
 * - 상체: 조준 방향 고정. 소총은 상체에, 두 팔은 IK 로 총을 잡음
 * - 사격 반동 · 조준/대기 자세 전환 · 재장전 (탄창 교체) 동작
 */
export class PlayerModel {
  readonly root = new THREE.Group();
  private readonly pelvis = new THREE.Group();
  private readonly upper = new THREE.Group();
  private readonly chest = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly gun = new THREE.Group();
  private readonly gunModels = {} as Record<GunId, GunModel>;
  private readonly meleeModels = {} as Record<MeleeId, MeleeModel>;
  /** 이번 프레임 근접 무기를 허리 · 등에 걸었는지 (3D 모델이면 모델 몸에 맞춰 옮김) */
  private holstered = true;
  private readonly holsterM = new THREE.Matrix4();
  private shownGun: GunId = 'ar12';
  private shownMelee: MeleeId = 'knife';
  private gunMag!: THREE.Mesh;
  private readonly handMag: THREE.Mesh;
  private handShell!: THREE.Mesh;
  private rwMixNow = 0;
  private rpNow = 0;
  private meleeBlend = 0;
  private readonly legs: { thigh: THREE.Group; knee: THREE.Group; foot: THREE.Mesh }[] = [];
  private readonly arms: ArmRig[] = [];
  private readonly aimMarker: THREE.Mesh;
  /** 발밑 조준 원 표시 (메인 메뉴 배경에서는 숨김) */
  showMarker = true;
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** 3D 모델 (불러오기 전 · 꺼짐이면 null 또는 숨김 → 직접 만든 몸을 보임) */
  private skin: PlayerSkin | null = null;
  private skinOn = true;
  /** 소총 동작 입력 (매 프레임 갱신) */
  private readonly anim: AnimInput = { dt: 0, speed: 0, forward: 0, lateral: 0, yawRate: 0, aim: 0, override: 0, dead: false };
  private lastYaw = 0;
  private readonly gq = new THREE.Quaternion();
  private readonly gq2 = new THREE.Quaternion();
  private readonly readyM = new THREE.Matrix4();
  private readyRun = 1;
  private readonly gp = new THREE.Vector3();
  private readonly gp2 = new THREE.Vector3();
  /** 3D 모델을 쓸 때 숨기는 직접 만든 몸 부품 */
  private readonly bodyParts: THREE.Object3D[] = [];
  private readonly pose: RigPose = {
    base: new THREE.Vector3(), hipCenter: new THREE.Vector3(), pelvisQ: new THREE.Quaternion(), chestQ: new THREE.Quaternion(), headQ: new THREE.Quaternion(),
    elbow: [new THREE.Vector3(), new THREE.Vector3()], hand: [new THREE.Vector3(), new THREE.Vector3()],
    knee: [new THREE.Vector3(), new THREE.Vector3()], ankle: [new THREE.Vector3(), new THREE.Vector3()],
    footQ: [new THREE.Quaternion(), new THREE.Quaternion()],
    gunQ: new THREE.Quaternion(), gripW: [1, 1], pistol: false, meleeDir: new THREE.Vector3(0, 1, 0), meleeW: 0,
  };

  // 애니메이션 상태
  private phase = 0;
  private walkBlend = 0;
  private hipTwist = 0;
  private legDir = 1;
  private aimBlend = 0;
  private recoil = 0;
  private time = 0;
  private reloadBlend = 0;
  /** 이번 재장전 시점표 (탄창식) */
  private rlEv: MagEvents = magEvents(1.8);
  /** 재장전 중 왼손 쥠 정도 (0 = 폄, 1 = 쥠) */
  private leftHold = 1;
  /** 사격 반동의 몸 반응 (0 = 없음, 1 = 소총 한 발) */
  private bodyRec = 0;
  private readonly gazeT = new THREE.Vector3();
  private gazeAim: THREE.Vector3 | null = null;
  /** 뺨 대기 정도 · 조준 방향 (견착 중) */
  private cheekK = 0;
  private readonly cheekFwd = new THREE.Vector3(0, 0, 1);
  private lastReload = 0;
  /** 재장전 중 빈 탄창이 떨어지는 순간 1회 호출 */
  onMagazineDrop: ((worldPos: THREE.Vector3, yaw: number) => void) | null = null;

  // 재사용 임시 객체
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly v4 = new THREE.Vector3();
  private readonly v5 = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly m4 = new THREE.Matrix4();
  private readonly kHandguard = new THREE.Vector3();
  private readonly kMagwell = new THREE.Vector3();
  private readonly kMagLow = new THREE.Vector3();
  private readonly kPouch = new THREE.Vector3();
  private readonly kBolt = new THREE.Vector3();
  private readonly kHand = new THREE.Vector3();
  private readonly kElbow = new THREE.Vector3();
  private readonly kPole = new THREE.Vector3();
  private readonly kShoulder = new THREE.Vector3();
  /** 손이 손잡이에 닿지 못한 거리 (m) */
  readonly handGap = { left: 0, right: 0 };
  private readonly kMeleeHand = new THREE.Vector3();
  private readonly kMeleeDir = new THREE.Vector3();
  private readonly reloadKeys: [number, THREE.Vector3][] = [0, 0.16, 0.3, 0.48, 0.66, 0.78, 0.9, 1].map((t) => [t, this.kHandguard]);

  constructor() {
    this.root.name = 'player';
    const mat = (color: number, rough = 0.85, metal = 0) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
      this.materials.push(m);
      return m;
    };
    const M = {
      jacket: mat(COLORS.jacket), vest: mat(COLORS.vest, 0.7), pants: mat(COLORS.pants), boots: mat(COLORS.boots, 0.6),
      skin: mat(COLORS.skin, 0.7), glove: mat(COLORS.glove, 0.6), cap: mat(COLORS.cap, 0.9), pack: mat(COLORS.pack, 0.95),
      gunMetal: mat(COLORS.gunMetal, 0.45, 0.7), gunFurniture: mat(COLORS.gunFurniture, 0.8), strap: mat(COLORS.strap, 0.9),
    };
    const geo = <T extends THREE.BufferGeometry>(g: T): T => { this.geometries.push(g); return g; };
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z);
      o.castShadow = true;
      o.receiveShadow = true;
      parent.add(o);
      return o;
    };
    const box = (w: number, h: number, d: number) => geo(new THREE.BoxGeometry(w, h, d));
    const capsule = (r: number, len: number) => geo(new THREE.CapsuleGeometry(r, len, 4, 10));

    this.root.add(this.pelvis, this.upper);
    this.pelvis.position.y = HIP_H;
    this.upper.position.y = HIP_H;

    // ── 하체: 골반 + 다리 2개
    mesh(box(0.34, 0.16, 0.2), M.pants, this.pelvis, 0, 0.0, 0);
    mesh(box(0.36, 0.05, 0.22), M.strap, this.pelvis, 0, 0.08, 0); // 벨트
    mesh(box(0.1, 0.12, 0.08), M.pack, this.pelvis, 0.15, 0.02, 0.06); // 탄창 파우치 (왼쪽 허리)
    for (const side of [1, -1]) {
      const thigh = new THREE.Group();
      thigh.position.set(side * 0.1, -0.04, 0);
      this.pelvis.add(thigh);
      mesh(capsule(0.075, THIGH - 0.1), M.pants, thigh, 0, -THIGH / 2, 0);
      const knee = new THREE.Group();
      knee.position.y = -THIGH;
      thigh.add(knee);
      mesh(capsule(0.065, SHIN - 0.16), M.pants, knee, 0, -SHIN / 2 + 0.03, 0);
      mesh(box(0.11, 0.08, 0.06), M.vest, knee, 0, -0.02, 0.05); // 무릎 보호대
      const foot = mesh(box(0.12, 0.1, 0.27), M.boots, knee, 0, -SHIN - (HIP_H - 0.04 - THIGH - SHIN) + 0.05, 0.055);
      this.legs.push({ thigh, knee, foot });
    }

    // ── 상체: 가슴(비틀림) · 머리 · 배낭
    this.upper.add(this.chest);
    this.chest.rotation.y = CHEST_TWIST;
    mesh(box(0.38, 0.5, 0.22), M.jacket, this.chest, 0, 0.3, 0);
    this.basicGear.vest.push(mesh(box(0.4, 0.34, 0.26), M.vest, this.chest, 0, 0.34, 0.005)); // 방탄조끼
    for (const x of [-0.11, 0, 0.11]) this.basicGear.vest.push(mesh(box(0.09, 0.12, 0.05), M.pack, this.chest, x, 0.26, 0.15)); // 조끼 파우치
    this.basicGear.pack.push(mesh(box(0.32, 0.38, 0.16), M.pack, this.chest, 0, 0.36, -0.19)); // 배낭
    mesh(box(0.3, 0.1, 0.14), M.strap, this.chest, 0, 0.58, -0.19); // 침낭
    mesh(geo(new THREE.CylinderGeometry(0.055, 0.06, 0.08, 10)), M.skin, this.chest, 0, 0.58, 0); // 목
    this.head.position.set(0, 0.7, 0);
    this.chest.add(this.head);
    // 머리는 가슴 비틀림을 되돌려 정면(조준 방향)을 본다
    this.head.rotation.y = -CHEST_TWIST * 0.8;
    mesh(geo(new THREE.SphereGeometry(0.115, 16, 12)), M.skin, this.head, 0, 0, 0).scale.set(1, 1.1, 1.05);
    const cap = mesh(geo(new THREE.SphereGeometry(0.122, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), M.cap, this.head, 0, 0.02, -0.005);
    cap.scale.set(1, 0.85, 1.05);
    this.basicGear.cap.push(cap, mesh(box(0.2, 0.02, 0.12), M.cap, this.head, 0, 0.035, 0.12)); // 모자 챙: 바라보는 방향 표시
    mesh(box(0.2, 0.05, 0.03), M.strap, this.head, 0, -0.005, 0.105); // 고글 밴드
    mesh(box(0.08, 0.035, 0.02), M.gunMetal, this.head, 0.045, -0.005, 0.12); // 고글 렌즈
    mesh(box(0.08, 0.035, 0.02), M.gunMetal, this.head, -0.045, -0.005, 0.12);

    // ── 총기 5종 (상체 기준, 비틀림 없음 → 항상 조준 방향). 보이는 것만 visible
    this.gun.position.copy(GUN_POS);
    this.upper.add(this.gun);
    const M2 = {
      ...M,
      wood: mat(0x6e4a2c, 0.75), olive: mat(0x3f4a2c, 0.8), polymer: mat(0x2b2d2f, 0.6), shell: mat(0x9b2a20, 0.6),
      steel: mat(0xb9bec4, 0.3, 0.85), red: mat(0x9e1c17, 0.55), handle: mat(0x3a2a1c, 0.8), tape: mat(0x22252a, 0.95),
    };
    const cyl = (r: number, len: number) => geo(new THREE.CylinderGeometry(r, r, len, 10).rotateX(Math.PI / 2));
    const gunModel = (id: GunId, build: (g: THREE.Group) => THREE.Mesh, grip: number[], support: number[], magwell: number[]) => {
      const g = new THREE.Group();
      g.visible = false;
      this.gun.add(g);
      const proc = new THREE.Group();
      g.add(proc);
      const mag = build(proc);
      const pts: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(...grip), new THREE.Vector3(...support), new THREE.Vector3(...magwell)];
      this.gunModels[id] = {
        group: g, proc, model: null, mag, grip: pts[0].clone(), support: pts[1].clone(), magwell: pts[2].clone(),
        procPts: pts, modelPts: null, shift: 0, modelShift: 0,
      };
    };
    // AR-12: 기존 자동소총
    gunModel('ar12', (g) => {
      mesh(box(0.065, 0.11, 0.42), M.gunMetal, g, 0, 0, 0.1);
      mesh(box(0.07, 0.085, 0.27), M.gunFurniture, g, 0, -0.005, 0.44);
      mesh(cyl(0.016, 0.18), M.gunMetal, g, 0, 0.012, GUN_TIP_Z - 0.09).castShadow = false;
      mesh(box(0.035, 0.035, 0.05), M.gunMetal, g, 0, 0.012, GUN_TIP_Z - 0.02);
      mesh(box(0.055, 0.12, 0.26), M.gunFurniture, g, 0, -0.03, -0.22);
      mesh(box(0.04, 0.11, 0.05), M.gunFurniture, g, 0, -0.1, -0.02).rotation.x = -0.35;
      mesh(box(0.05, 0.05, 0.11), M.gunMetal, g, 0, 0.085, 0.06);
      mesh(box(0.012, 0.05, 0.01), M.gunMetal, g, 0, 0.065, GUN_TIP_Z - 0.18);
      mesh(box(0.02, 0.02, 0.5), M.strap, g, 0.04, -0.06, 0.05);
      const mag = mesh(box(0.045, 0.17, 0.08), M.gunMetal, g, 0, -0.12, 0.13);
      mag.rotation.x = 0.22;
      return mag;
    }, [0, -0.075, 0.03], [0, -0.05, 0.3], [0.02, -0.14, 0.13]);
    // P9 권총: 짧은 총, 두 손으로 앞으로 뻗어 잡음
    gunModel('p9', (g) => {
      mesh(box(0.042, 0.055, 0.21), M2.polymer, g, 0, 0.012, 0.615); // 슬라이드
      mesh(box(0.038, 0.035, 0.17), M.gunMetal, g, 0, -0.028, 0.605); // 프레임
      mesh(box(0.038, 0.11, 0.05), M2.polymer, g, 0, -0.085, 0.545).rotation.x = -0.22; // 손잡이
      mesh(box(0.008, 0.016, 0.008), M.gunMetal, g, 0, 0.046, GUN_TIP_Z - 0.02); // 가늠쇠
      mesh(box(0.02, 0.012, 0.012), M.gunMetal, g, 0, 0.046, 0.53);
      const mag = mesh(box(0.032, 0.035, 0.04), M.gunMetal, g, 0, -0.15, 0.53);
      return mag;
    }, [0, -0.085, 0.545], [0.035, -0.095, 0.56], [0, -0.16, 0.53]);
    // Viper SMG: 짧고 각진 몸통, 긴 탄창, 앞손잡이
    gunModel('viper', (g) => {
      mesh(box(0.06, 0.09, 0.32), M2.polymer, g, 0, 0, 0.38);
      mesh(box(0.055, 0.065, 0.1), M.gunMetal, g, 0, 0.005, 0.6);
      mesh(cyl(0.014, 0.1), M.gunMetal, g, 0, 0.01, GUN_TIP_Z - 0.05);
      mesh(box(0.035, 0.09, 0.04), M2.polymer, g, 0, -0.085, 0.27).rotation.x = -0.3; // 손잡이
      mesh(box(0.03, 0.08, 0.035), M2.polymer, g, 0, -0.08, 0.47); // 앞손잡이
      mesh(box(0.012, 0.012, 0.22), M.gunMetal, g, 0.022, 0.015, 0.11); // 접이식 개머리
      mesh(box(0.012, 0.012, 0.22), M.gunMetal, g, -0.022, 0.015, 0.11);
      mesh(box(0.05, 0.07, 0.012), M.gunMetal, g, 0, -0.01, 0.0);
      mesh(box(0.04, 0.04, 0.08), M.gunMetal, g, 0, 0.065, 0.36); // 조준기
      const mag = mesh(box(0.032, 0.22, 0.045), M.gunMetal, g, 0, -0.15, 0.44);
      mag.rotation.x = 0.08;
      return mag;
    }, [0, -0.09, 0.27], [0, -0.115, 0.47], [0, -0.06, 0.44]);
    // Bulldog 샷건: 긴 총열 + 튜브 탄창 + 나무 펌프 · 개머리
    gunModel('bulldog', (g) => {
      mesh(box(0.07, 0.1, 0.26), M.gunMetal, g, 0, 0, 0.07);
      mesh(cyl(0.024, 0.5), M.gunMetal, g, 0, 0.022, 0.47);
      mesh(cyl(0.02, 0.44), M.gunMetal, g, 0, -0.03, 0.42);
      mesh(box(0.068, 0.06, 0.17), M2.wood, g, 0, -0.03, 0.31); // 펌프
      mesh(box(0.058, 0.13, 0.3), M2.wood, g, 0, -0.035, -0.2);
      mesh(box(0.04, 0.1, 0.05), M2.wood, g, 0, -0.09, -0.02).rotation.x = -0.4;
      mesh(box(0.01, 0.015, 0.01), M.gunMetal, g, 0, 0.05, GUN_TIP_Z - 0.02); // 비드
      const mag = mesh(box(0.024, 0.024, 0.065), M2.shell, g, 0.0, -0.07, 0.11); // 장전 중인 산탄
      return mag;
    }, [0, -0.08, -0.02], [0, -0.065, 0.31], [0, -0.08, 0.11]);
    // Titan LMG: 두꺼운 몸통, 옆 탄통, 손잡이, 접은 양각대
    gunModel('titan', (g) => {
      mesh(box(0.09, 0.13, 0.46), M2.olive, g, 0, 0, 0.1);
      mesh(box(0.075, 0.075, 0.24), M.gunMetal, g, 0, 0.01, 0.46); // 총열 덮개
      mesh(cyl(0.02, 0.14), M.gunMetal, g, 0, 0.012, GUN_TIP_Z - 0.07);
      mesh(box(0.045, 0.04, 0.05), M.gunMetal, g, 0, 0.012, GUN_TIP_Z - 0.02);
      mesh(box(0.02, 0.06, 0.16), M.gunMetal, g, 0, 0.11, 0.15); // 손잡이 기둥
      mesh(box(0.03, 0.02, 0.18), M.gunMetal, g, 0, 0.14, 0.15);
      mesh(box(0.07, 0.13, 0.25), M2.olive, g, 0, -0.03, -0.22);
      mesh(box(0.045, 0.1, 0.05), M2.polymer, g, 0, -0.1, -0.03).rotation.x = -0.35;
      mesh(box(0.012, 0.012, 0.26), M.gunMetal, g, 0.02, -0.04, 0.48); // 양각대
      mesh(box(0.012, 0.012, 0.26), M.gunMetal, g, -0.02, -0.04, 0.48);
      mesh(box(0.012, 0.12, 0.012), M.strap, g, 0.0, -0.02, 0.32).rotation.x = 0.4; // 탄띠
      const mag = mesh(box(0.11, 0.13, 0.14), M2.olive, g, 0.07, -0.1, 0.12); // 탄통
      return mag;
    }, [0, -0.09, -0.03], [0, -0.07, 0.3], [0.07, -0.08, 0.12]);
    // Magnum 리볼버: 총열 + 실린더 + 손잡이 (권총 자세)
    gunModel('magnum', (g) => {
      mesh(box(0.034, 0.04, 0.17), M.gunMetal, g, 0, 0.004, 0.635);
      mesh(cyl(0.03, 0.07), M.gunMetal, g, 0, -0.01, 0.55); // 실린더
      mesh(box(0.034, 0.04, 0.06), M.gunMetal, g, 0, -0.01, 0.5);
      mesh(box(0.036, 0.1, 0.045), M2.wood, g, 0, -0.07, 0.465).rotation.x = -0.35;
      mesh(box(0.008, 0.016, 0.008), M.gunMetal, g, 0, 0.03, GUN_TIP_Z - 0.01);
      return mesh(box(0.02, 0.02, 0.02), M2.shell, g, 0, -0.02, 0.55); // 장전 중인 탄
    }, [0, -0.07, 0.46], [0.03, -0.08, 0.475], [0, -0.02, 0.55]);
    // Hawk 지정사수 소총: 긴 총열 + 조준경 + 개머리
    gunModel('hawk', (g) => {
      mesh(cyl(0.016, 0.42), M.gunMetal, g, 0, 0.005, GUN_TIP_Z - 0.21);
      mesh(box(0.06, 0.07, 0.5), M2.polymer, g, 0, -0.015, 0.06);
      mesh(cyl(0.024, 0.32), M.gunMetal, g, 0, 0.075, 0.02); // 조준경
      mesh(box(0.05, 0.12, 0.28), M2.polymer, g, 0, -0.06, -0.33);
      mesh(box(0.035, 0.09, 0.04), M2.polymer, g, 0, -0.07, -0.17).rotation.x = -0.4;
      return mesh(box(0.04, 0.07, 0.07), M.gunMetal, g, 0, -0.07, 0.0);
    }, [0, -0.06, -0.18], [0, -0.045, 0.17], [0, -0.05, 0.0]);
    // Havoc 자동 샷건: 짧은 개머리 손잡이 + 두 줄 총열 + 펌프
    gunModel('havoc', (g) => {
      mesh(box(0.06, 0.09, 0.27), M.gunMetal, g, 0, 0, 0.12);
      mesh(cyl(0.022, 0.42), M.gunMetal, g, 0, 0.02, 0.51);
      mesh(cyl(0.018, 0.36), M.gunMetal, g, 0, -0.03, 0.48);
      mesh(box(0.06, 0.05, 0.17), M2.wood, g, 0, -0.035, 0.52); // 펌프
      mesh(box(0.045, 0.11, 0.06), M2.wood, g, 0, -0.07, -0.03).rotation.x = -0.6;
      return mesh(box(0.024, 0.024, 0.065), M2.shell, g, 0, -0.06, 0.12);
    }, [0, -0.06, -0.01], [0, -0.045, 0.52], [0, -0.05, 0.12]);
    this.setGunModel('ar12');
    this.handMag = mesh(box(0.045, 0.17, 0.08), M.gunMetal, this.upper);
    this.handMag.visible = false;
    this.handShell = mesh(box(0.026, 0.026, 0.07), M2.shell, this.upper);
    this.handShell.visible = false;

    // ── 근접 무기 4종 (길이 방향 +Y, 손잡이 끝이 원점). 들고 있지 않을 때는 허리 · 등에
    const meleeModel = (id: MeleeId, holster: number[], rot: number[], build: (g: THREE.Group) => void) => {
      const g = new THREE.Group();
      g.visible = false;
      build(g);
      this.upper.add(g);
      this.meleeModels[id] = { group: g, holsterPos: new THREE.Vector3(...holster), holsterRot: new THREE.Euler(...rot) };
    };
    meleeModel('knife', [0.21, 0.02, 0.08], [Math.PI + 0.2, 0, 0.1], (g) => {
      mesh(box(0.03, 0.1, 0.03), M2.handle, g, 0, 0.05, 0);
      mesh(box(0.07, 0.014, 0.034), M.gunMetal, g, 0, 0.105, 0);
      const blade = mesh(box(0.01, 0.17, 0.034), M2.steel, g, 0, 0.195, 0);
      blade.scale.set(1, 1, 1);
      mesh(box(0.009, 0.04, 0.02), M2.steel, g, 0, 0.29, -0.006); // 끝
    });
    meleeModel('machete', [0.21, -0.02, -0.04], [Math.PI + 0.1, 0, 0.12], (g) => {
      mesh(box(0.032, 0.13, 0.034), M2.handle, g, 0, 0.065, 0);
      mesh(box(0.012, 0.44, 0.065), M2.steel, g, 0, 0.35, 0.006);
      mesh(box(0.012, 0.1, 0.08), M2.steel, g, 0, 0.53, 0.014); // 넓은 끝
    });
    meleeModel('bat', [0.08, 0.25, -0.27], [0.1, 0, 2.5], (g) => {
      mesh(geo(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 10)), M2.handle, g, 0, 0.012, 0); // 손잡이 끝
      mesh(geo(new THREE.CylinderGeometry(0.02, 0.018, 0.2, 10)), M2.tape, g, 0, 0.11, 0); // 그립 테이프
      mesh(geo(new THREE.CylinderGeometry(0.045, 0.021, 0.58, 12)), M2.wood, g, 0, 0.5, 0);
      mesh(geo(new THREE.SphereGeometry(0.045, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2)), M2.wood, g, 0, 0.79, 0); // 둥근 타격부
    });
    meleeModel('axe', [0.06, 0.25, -0.27], [0.1, 0, -2.5], (g) => {
      mesh(geo(new THREE.CylinderGeometry(0.019, 0.021, 0.72, 10)), M2.wood, g, 0, 0.36, 0);
      mesh(box(0.03, 0.1, 0.06), M2.red, g, 0, 0.67, 0);
      const blade = mesh(box(0.012, 0.16, 0.13), M2.steel, g, 0, 0.66, 0.085); // 도끼날
      blade.rotation.x = 0.08;
      mesh(box(0.014, 0.05, 0.1), M2.red, g, 0, 0.67, -0.07); // 반대쪽 곡괭이
    });
    meleeModel('katana', [0.08, 0.25, -0.27], [0.1, 0, 2.5], (g) => {
      mesh(box(0.03, 0.22, 0.032), M2.tape, g, 0, 0.11, 0); // 손잡이 (감은 끈)
      mesh(geo(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 12)), M.gunMetal, g, 0, 0.225, 0); // 코등이
      const blade = mesh(box(0.008, 0.62, 0.032), M2.steel, g, 0, 0.54, 0.004);
      blade.rotation.x = -0.03;
      mesh(box(0.007, 0.06, 0.022), M2.steel, g, 0, 0.87, 0.012); // 끝
    });
    meleeModel('sledge', [0.06, 0.25, -0.27], [0.1, 0, -2.5], (g) => {
      mesh(geo(new THREE.CylinderGeometry(0.02, 0.022, 0.78, 10)), M2.wood, g, 0, 0.39, 0);
      mesh(geo(new THREE.CylinderGeometry(0.06, 0.06, 0.2, 12).rotateX(Math.PI / 2)), M.gunMetal, g, 0, 0.76, 0); // 망치 머리
      mesh(box(0.035, 0.12, 0.035), M2.tape, g, 0, 0.08, 0);
    });
    this.setMeleeModel('knife');

    // ── 팔 (IK 로 매 프레임 배치)
    const upperG = geo(new THREE.CylinderGeometry(0.058, 0.05, 1, 10));
    const foreG = geo(new THREE.CylinderGeometry(0.05, 0.042, 1, 10));
    const jointG = geo(new THREE.SphereGeometry(0.055, 10, 8));
    const handG = geo(new THREE.BoxGeometry(0.075, 0.085, 0.1));
    const shoulderG = geo(new THREE.SphereGeometry(0.075, 10, 8));
    for (const side of [1, -1]) {
      mesh(shoulderG, M.jacket, this.chest, side * 0.2, 0.5, 0);
      this.arms.push({
        upper: mesh(upperG, M.jacket, this.upper),
        fore: mesh(foreG, M.jacket, this.upper),
        elbow: mesh(jointG, M.jacket, this.upper),
        hand: mesh(handG, M.glove, this.upper),
        side,
      });
    }

    // 3D 모델로 바꿀 때 숨길 몸 부품: 골반 · 다리 · 가슴 · 머리 · 팔 (총 · 근접 무기 · 탄창 · 방향 표시는 그대로)
    this.pelvis.traverse((o) => { if ((o as THREE.Mesh).isMesh) this.bodyParts.push(o); });
    this.chest.traverse((o) => { if ((o as THREE.Mesh).isMesh) this.bodyParts.push(o); });
    for (const a of this.arms) this.bodyParts.push(a.upper, a.fore, a.elbow, a.hand);

    // ── 바닥 방향 표시 (조준 방향을 가리키는 원 + 화살표)
    const ringGeo = geo(aimMarkerGeometry());
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false });
    this.materials.push(ringMat);
    this.aimMarker = new THREE.Mesh(ringGeo, ringMat);
    this.aimMarker.position.y = 0.02;
    this.aimMarker.renderOrder = 2;
    this.root.add(this.aimMarker);

    this.update(0, {
      position: new THREE.Vector3(), aimYaw: 0, velocity: new THREE.Vector3(), aiming: false, reloading: false, reloadProgress: 0,
      gunId: 'ar12', switchFrom: null, switchProgress: -1, meleeId: 'knife', meleeProgress: -1, swingId: 'knife', swingHitFraction: 0.3,
    });
  }

  private hurt = 0;
  private deathT = -1;
  private readonly hurtColor = new THREE.Color(0xff2a1a);

  /** 피격: 몸이 붉게 번쩍임 */
  flashHurt(): void {
    this.hurt = 1;
    this.flinch = 1;
    this.flinchSide = Math.random() * Math.PI * 2;
  }

  /** 피격 움찔 (0~1, 빠르게 감쇠) */
  private flinch = 0;
  private flinchSide = 0;

  // ── 사망 래그돌 (3D 모델일 때)
  /** 마지막으로 맞은 방향(밀려나는 쪽) · 세기 0~1 */
  private readonly hitDir = new THREE.Vector2(0, 0);
  private hitForce = 0;
  private ragStarted = false;
  private readonly deathVel = new THREE.Vector3();
  private readonly gunInHand = new THREE.Matrix4();
  private readonly ragM = new THREE.Matrix4();
  /** 래그돌이 벽 · 장애물에 막히게 (Game 이 연결) */
  ragCollide: ((p: { x: number; z: number }, r: number, y: number) => void) | null = null;

  /** 피격 방향 기록 (사망 시 그쪽으로 넘어짐) */
  noteHit(dir: THREE.Vector3, damage: number): void {
    const l = Math.hypot(dir.x, dir.z);
    if (l > 1e-3) this.hitDir.set(dir.x / l, dir.z / l); else this.hitDir.set(0, 0);
    this.hitForce = Math.min(1, damage / 40);
  }

  /** 래그돌로 쓰러지는 중인지 (테스트 · 디버그) */
  get ragdolling(): boolean { return !!this.skin?.ragdolling; }

  /** 사망 시작 / 해제 */
  /**
   * 메뉴로 돌아올 때: 판에서 쌓인 동작 상태(걷기 비율 · 걸음 위치 · 골반 돌림 · 조준 · 반동 · 재장전 · 근접 ·
   * 피격 · 동작 클립 시간과 가중치)를 처음 켰을 때와 똑같이 되돌린다. 메뉴는 시간을 진행하지 않으므로
   * 이걸 하지 않으면 판 마지막 순간의 자세(옆걸음 중 · 몸이 돌아간 채)가 그대로 굳는다.
   */
  resetPose(): void {
    this.setDead(false);
    this.phase = 0; this.walkBlend = 0; this.hipTwist = 0; this.legDir = 1; this.time = 0;
    this.aimBlend = 0; this.recoil = 0; this.bodyRec = 0; this.reloadBlend = 0; this.lastReload = 0; this.meleeBlend = 0; this.pistolAim = 0; this.cheekK = 0; this.pRun = 0; this.swing = 0; this.pistolRunW = 0;
    this.flinch = 0; this.flinchSide = 0; this.hitForce = 0; this.hitDir.set(0, 0); this.deathVel.set(0, 0, 0);
    this.lastYaw = 0;
    Object.assign(this.anim, { dt: 0, speed: 0, forward: 0, lateral: 0, yawRate: 0, aim: 0, override: 0, dead: false });
    this.root.rotation.set(0, 0, 0); this.root.position.y = 0;
    this.skin?.resetAnim();
  }

  setDead(dead: boolean): void {
    this.deathT = dead ? 0 : -1;
    if (!dead) {
      this.skin?.resetRagdoll();
      this.ragStarted = false;
      if (this.meleeModels[this.shownMelee]) this.meleeModels[this.shownMelee].group.visible = true;
    }
    // 부활: 쓰러질 때 기울인 회전(x · z)과 높이를 모두 되돌린다
    if (!dead) { this.root.rotation.set(0, this.root.rotation.y, 0); this.root.position.y = 0; this.hurt = 0; this.applyHurt(); }
  }

  /** 3D 모델 붙이기 (모델 파일을 불러온 뒤 호출). null 이면 떼어냄 */
  setSkin(tpl: ConstructorParameters<typeof PlayerSkin>[0] | null, rig?: SkinRig): void {
    this.skin?.dispose();
    this.skin = null;
    if (tpl) {
      this.skin = new PlayerSkin(tpl, tpl.colors ?? { skin: COLORS.skin, shirt: COLORS.jacket, pants: COLORS.pants }, 1.8, HIP_H - 0.04, HIP_H - 0.04 - THIGH - SHIN, rig);
      this.root.add(this.skin.holder);
      this.skin.setOutfit(this.looks);
    }
    this.setSkinEnabled(this.skinOn);
  }

  /** 지금 장비 외형 (3D 모델 · 간이 모델 공통) */
  private looks: OutfitLooks = {};
  /** 간이 모델(3D 모델 끔)의 장비 부품: 모자 · 배낭 · 조끼 (보이기만 전환) */
  private readonly basicGear: { cap: THREE.Object3D[]; pack: THREE.Object3D[]; vest: THREE.Object3D[] } = { cap: [], pack: [], vest: [] };

  /** 장비 외형 적용. 메뉴 · 상점 미리보기 · 장비 관리 · 전투가 모두 이 모델 하나를 쓴다 */
  setOutfit(looks: OutfitLooks): void {
    this.looks = looks;
    this.skin?.setOutfit(looks);
    this.syncBasicGear();
  }

  /** 간이 모델 장비 부품: 간이 모델이 보일 때만, 그 부위 장비가 있을 때만 */
  private syncBasicGear(): void {
    const basic = !(this.skinOn && this.skin !== null);
    for (const o of this.basicGear.cap) o.visible = basic && !!this.looks.head;
    for (const o of this.basicGear.pack) o.visible = basic && !!this.looks.back;
    for (const o of this.basicGear.vest) o.visible = basic && !!this.looks.armor;
  }
  /** 3D 모델에 붙은 장비 부품 수 (테스트). 3D 모델이 없으면 -1 */
  get outfitParts(): number { return this.skin?.outfitParts ?? -1; }

  /** 3D 모델 체형에 따른 총구 보정 (모델을 끄면 0) */
  muzzleAdjust(out: THREE.Vector3): THREE.Vector3 {
    const r = this.skin && this.skinOn ? this.skin.rig.muzzleAdjust : null;
    if (r) out.set(r[0], r[1], r[2]); else out.set(0, 0, 0);
    // 권총 조준 자세로 앞 · 위 · 가운데로 옮긴 만큼 (총구 좌표와 같은 축: GUN_POS = MUZ 기준)
    return out.addScaledVector(PISTOL_AIM, this.pistolAim);
  }
  /** 권총 조준 자세 정도 0~1 */
  private pistolAim = 0;
  private pRun = 0;
  private pistolRunW = 0;
  private swing = 0;

  /** 3D 총 모델 붙이기 (모델 파일을 불러온 뒤 호출) */
  setGunModels(get: (id: GunId) => THREE.Mesh | null): void {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.55, metalness: 0.25 });
    this.materials.push(mat);
    for (const id of Object.keys(this.gunModels) as GunId[]) {
      const src = get(id);
      const gm = this.gunModels[id];
      if (!src || gm.model) continue;
      const m = new THREE.Mesh(src.geometry, mat);
      m.name = `gun-model-${id}`;
      m.castShadow = true;
      m.receiveShadow = true;
      // 모델 원점 = 총구 → 직접 만든 총의 총구 위치에
      m.position.set(0, 0.012, GUN_TIP_Z);
      gm.group.add(m);
      gm.model = m;
      gm.modelPts = GUN_MODEL_POINTS[id].map(([x, y, z]) => new THREE.Vector3(x, y + 0.012, z + GUN_TIP_Z)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      // 손잡이를 이전 손잡이 앞뒤 위치에 (팔 길이 · 자세 유지)
      gm.modelShift = gm.procPts[0].z - gm.modelPts[0].z;
    }
    this.setSkinEnabled(this.skinOn);
  }

  /** 총 모델 앞뒤 이동 (총구 불꽃 위치를 맞추는 데 씀) */
  gunShift(id: GunId): number { return this.gunModels[id]?.shift ?? 0; }

  /** 3D 모델 켜기 / 끄기 (끄면 이전의 직접 만든 몸 · 총) */
  /** Mixamo 소총 동작 연결 (모델을 붙인 뒤) */
  setSkinClips(clips: THREE.AnimationClip[]): void { this.skin?.setClips(clips); }

  /** 지금 재생 중인 동작 이름 (테스트 · 디버그) */
  get skinPlaying(): { legs: string; upper: string } | null { return this.skin?.hasClips && this.skinOn ? this.skin.playing : null; }

  /** 보이는 총의 총구 위치 (월드). 3D 모델 동작이 총을 움직이므로 총구 불꽃은 여기에 */
  muzzleWorld(out: THREE.Vector3): boolean {
    if (!this.skin || !this.skinOn) return false;
    this.gun.localToWorld(out.set(0, 0.012, GUN_TIP_Z));
    return true;
  }

  setSkinEnabled(on: boolean): void {
    this.skinOn = on;
    for (const gm of Object.values(this.gunModels)) {
      const use = on && gm.model !== null;
      gm.proc.visible = !use;
      if (gm.model) gm.model.visible = use;
      const pts = use ? gm.modelPts! : gm.procPts;
      gm.grip.copy(pts[0]); gm.support.copy(pts[1]); gm.magwell.copy(pts[2]);
      gm.shift = use ? gm.modelShift : 0;
    }
    const use = on && this.skin !== null;
    if (this.skin) this.skin.holder.visible = use;
    for (const o of this.bodyParts) o.visible = !use;
    this.syncBasicGear();
  }

  /** 3D 모델을 쓰는 중인지 */
  get skinned(): boolean { return this.skinOn && this.skin !== null; }

  /** 3D 모델 손이 손잡이에 닿지 못한 거리 [왼, 오른] (테스트용) */
  get skinHandGap(): readonly number[] { return this.skin?.handGap ?? [0, 0]; }

  private applyHurt(): void {
    if (this.skin) { const sm = this.skin.material; sm.emissive.copy(this.hurtColor); sm.emissiveIntensity = this.hurt * this.hurt * 0.45; }
    for (const m of this.materials) {
      const sm = m as THREE.MeshStandardMaterial;
      if (sm.isMeshStandardMaterial) { sm.emissive.copy(this.hurtColor); sm.emissiveIntensity = this.hurt * this.hurt * 0.45; }
    }
  }

  /** 사격 1회: 반동 충격 (총기별 세기) */
  kick(gun: GunId): void {
    const k = GUNS[gun]?.recoil ?? EFFECTS_CONFIG.recoilKick;
    this.recoil = Math.min(this.recoil + k, k * 1.6);
    // (예전에는 여기서 조준 정도를 0.85 로 바로 올려, 첫 발에 견착 · 총 수평 · 왼팔이 한 프레임에 75~90° 튀었다.
    //  조준 정도는 update 에서 빠르게(약 0.1초) 부드럽게 오른다)
  }

  private setGunModel(id: GunId): void {
    if (this.gunModels[this.shownGun]) this.gunModels[this.shownGun].group.visible = false;
    this.shownGun = id;
    this.gunModels[id].group.visible = true;
    this.gunMag = this.gunModels[id].mag;
  }

  private setMeleeModel(id: MeleeId): void {
    if (this.meleeModels[this.shownMelee]) this.meleeModels[this.shownMelee].group.visible = false;
    this.shownMelee = id;
    this.meleeModels[id].group.visible = true;
  }

  update(dt: number, s: PlayerVisualState): void {
    this.time += dt;
    this.anim.dt = dt;
    this.gazeAim = s.aimPoint ?? null;
    this.root.position.set(s.position.x, 0, s.position.z);
    this.root.rotation.y = s.aimYaw;
    if (this.hurt > 0) { this.hurt = Math.max(0, this.hurt - dt * 7); this.applyHurt(); }
    const ragdoll = this.deathT >= 0 && !!this.skin && this.skinOn && this.skin.hasRagdoll;
    if (ragdoll) {
      // 3D 모델: 래그돌로 쓰러짐 (몸 기준은 똑바로 두고 뼈만 넘어진다)
      if (this.deathT === 0) this.deathVel.set(s.velocity.x, 0, s.velocity.z);
      this.deathT += dt;
      this.root.rotation.set(0, s.aimYaw, 0);
      this.root.position.y = 0;
      this.aimMarker.visible = false;
      s = { ...s, velocity: ZERO, aiming: false, reloading: false };
    } else if (this.deathT >= 0) {
      // 사망: 무릎이 꺾이며 옆으로 쓰러짐 (이동 애니메이션 정지)
      this.deathT += dt;
      const k = Math.min(1, this.deathT / 0.7);
      const e = 1 - Math.pow(1 - k, 3);
      this.root.rotation.set(0, s.aimYaw, 0);
      this.root.rotateZ(e * 1.45);
      this.root.position.y = e * 0.15;
      this.aimMarker.visible = false;
      s = { ...s, velocity: ZERO, aiming: false, reloading: false };
    } else {
      // 살아 있는 동안은 항상 똑바로 선 자세 (사망 연출의 기울기가 남지 않게)
      this.root.rotation.set(0, s.aimYaw, 0);
      this.root.position.y = 0;
      this.aimMarker.visible = this.showMarker;
    }

    // ── 이동 방향 → 하체 비틀림 · 걷기 주기
    const speed = Math.hypot(s.velocity.x, s.velocity.z);
    const sinY = Math.sin(s.aimYaw);
    const cosY = Math.cos(s.aimYaw);
    // 조준 기준 로컬 속도 (z 앞, x 왼쪽)
    const lz = s.velocity.x * sinY + s.velocity.z * cosY;
    const lx = s.velocity.x * cosY - s.velocity.z * sinY;
    const moveTarget = clamp(speed / PLAYER_CONFIG.moveSpeed, 0, 1);
    this.walkBlend += (moveTarget - this.walkBlend) * damp(10, dt);
    let twistTarget = 0;
    if (speed > 0.3) {
      const rel = Math.atan2(lx, lz);
      // 옆걸음은 앞을 향해, 뒤로 걸을 때는 뒷걸음질
      if (Math.abs(rel) <= 1.75) { this.legDir = 1; twistTarget = clamp(rel, -1.1, 1.1); }
      else { this.legDir = -1; twistTarget = clamp(wrapAngle(rel - Math.PI), -1.1, 1.1); }
    }
    this.hipTwist += (twistTarget - this.hipTwist) * damp(12, dt);
    this.pelvis.rotation.y = this.hipTwist;
    this.phase += (speed * dt / 0.78) * Math.PI * this.legDir;

    const amp = 0.55 * this.walkBlend;
    const kneeAmp = 0.95 * this.walkBlend;
    const sole: number[] = [];
    this.legs.forEach((leg, i) => {
      const ph = this.phase + i * Math.PI;
      // 정지 시 짝다리 대기 자세
      const idle = (1 - this.walkBlend) * (i === 0 ? 0.05 : -0.04);
      const a = -Math.sin(ph) * amp + idle; // 엉덩이 (음수 = 앞으로)
      const lift = Math.max(0, Math.cos(ph) * this.legDir); // 다리를 앞으로 옮기는 구간에서 무릎을 굽힘
      const k = lift * kneeAmp + 0.05 + (1 - this.walkBlend) * 0.03;
      leg.thigh.rotation.x = a;
      leg.knee.rotation.x = k;
      // 발목: 발바닥이 지면과 거의 평행하도록
      leg.foot.rotation.x = -(a + k) * 0.85;
      // 발바닥 높이 계산 (엉덩이 관절 기준 2D)
      const ankleY = -THIGH * Math.cos(a) - SHIN * Math.cos(a + k);
      sole.push(HIP_H - 0.04 + ankleY - (HIP_H - 0.04 - THIGH - SHIN));
    });
    // 낮은 발이 항상 지면(y=0)에 닿도록 몸 전체 높이를 보정
    const drop = Math.min(sole[0], sole[1]);
    const bob = -drop;
    this.pelvis.position.y = HIP_H + bob;
    const breathe = Math.sin(this.time * 2.1) * 0.006 * (1 - this.walkBlend);
    this.upper.position.y = HIP_H + bob + breathe;
    // 상체: 이동 시 진행 방향으로 살짝 기울고 걸음에 따라 흔들림
    this.upper.rotation.x = (lz / PLAYER_CONFIG.moveSpeed) * 0.08;
    this.upper.rotation.z = -(lx / PLAYER_CONFIG.moveSpeed) * 0.06 + Math.sin(this.phase) * 0.02 * this.walkBlend;

    // ── 근접 · 교체 상태
    const melee = s.meleeProgress >= 0;
    this.meleeBlend += ((melee ? 1 : 0) - this.meleeBlend) * damp(melee ? 30 : 10, dt);
    // 메뉴에서는 시간이 거의 흐르지 않아 판 마지막 자세(조준 · 근접 · 재장전)가 그대로 굳을 수 있으므로 바로 초기화
    if (s.rest) { this.bodyRec = 0; this.cheekK = 0; this.meleeBlend = 0; this.aimBlend = 0; this.reloadBlend = 0; this.lastReload = 0; this.recoil = 0; this.flinch = 0; this.hitForce = 0; }
    if (s.meleeId !== this.shownMelee && !melee) this.setMeleeModel(s.meleeId);
    if (melee && this.shownMelee !== s.swingId) this.setMeleeModel(s.swingId);
    // 교체: 앞 절반은 이전 총을 내리고, 뒤 절반은 새 총을 올림
    let dip = 0;
    if (s.switchProgress >= 0) {
      const want = s.switchProgress < 0.5 && s.switchFrom ? s.switchFrom : s.gunId;
      if (want !== this.shownGun) this.setGunModel(want);
      dip = Math.sin(s.switchProgress * Math.PI);
    } else if (s.gunId !== this.shownGun) {
      this.setGunModel(s.gunId);
    }

    // ── 조준 / 대기 자세 전환
    const wantAim = s.aiming && !s.reloading && !melee && s.switchProgress < 0 ? 1 : 0;
    // 조준 올리기: 22 는 첫 프레임에 상체가 툭 돌아감 → 12 (90% 약 0.19초) · ?stance=old 로 예전
    this.aimBlend += (wantAim - this.aimBlend) * damp(wantAim > this.aimBlend ? (STANCE_OLD ? 22 : 12) : 4, dt);
    if (s.rest) this.aimBlend = 0;

    // ── 반동: 사격 순간 뒤로 밀렸다가 총기별 속도로 복귀 (샷건은 묵직하게 천천히, SMG 는 빠르게).
    //    재장전 중에는 반동을 바로 없앤다. 반동은 모델만 움직이고 총알 방향(조준)에는 영향 없음
    const rec = s.reloading ? 30 : (GUNS[this.shownGun]?.fx.recoilRecover ?? EFFECTS_CONFIG.recoilRecovery);
    this.recoil *= Math.exp(-rec * dt);
    // 몸 반동: 총 반동(0.09 = 소총 한 발)을 기준으로, 약 2 프레임 늦게 따라감
    this.bodyRec += (Math.min(2, this.recoil / 0.09) - this.bodyRec) * damp(35, dt);
    this.flinch *= Math.exp(-9 * dt);

    // ── 재장전 동작 진행도
    const rp = s.reloading ? s.reloadProgress : 0;
    this.reloadBlend += ((s.reloading ? 1 : 0) - this.reloadBlend) * damp(14, dt);
    if (s.rest) this.reloadBlend = 0;
    const shellFed = !!SHELL_FED[this.shownGun as GunId];
    if (s.reloading) this.rlEv = magEvents(s.reloadTime ?? 1.8);
    const ev = this.rlEv;
    const tOut = RLSYNC_OLD ? 0.32 : ev.out, tIn = RLSYNC_OLD ? 0.74 : ev.insert;
    if (s.reloading && !shellFed && this.lastReload < tOut && rp >= tOut) this.dropMagazine();
    this.lastReload = rp;

    // 총: 대기 자세는 총구를 아래로, 재장전 중에는 옆으로 기울여 탄창 쪽을 보여 줌,
    // 교체 중에는 아래로 내렸다 올리고, 근접 공격 중에는 오른쪽 아래로 비켜 든다
    // 재장전 중에는 총을 내리지 않고 가슴 앞에 든 채로 (아래 rw 자세)
    // 재장전 중 총은 처음부터 끝까지 재장전 자세(가슴 앞). 3D 모델은 rw 만큼 Mixamo 대기 자세와 섞어
    // 시작 · 끝에서 두 자세가 바로 이어진다 (A.override)
    const rw = this.reloadBlend;
    const rwMix = this.reloadBlend * envelope(rp, 0.1, 0.9);
    // 재장전 시작 · 끝: 준비 자세 ↔ 재장전 자세로 바로 이어지게 (예전엔 그 사이에 동작 원본의 '가슴 앞 가로 들기'가 끼어 총이 휙 돌았음)
    this.rwMixNow = rwMix;
    this.rpNow = rp;
    const low = (1 - this.aimBlend) * (1 - rw) * (1 - this.meleeBlend);
    // 탄창을 밀어 넣는 순간 총이 살짝 튀어 오름
    let seat = this.reloadBlend * Math.max(0, 1 - Math.abs(rp - tIn) / 0.05);
    // 노리쇠 · 슬라이드 놓기: 총이 한 번 더 작게 튐
    if (!RLSYNC_OLD && !shellFed) seat = Math.max(seat, this.reloadBlend * 0.5 * Math.max(0, 1 - Math.abs(rp - ev.bolt) / 0.035));
    // 샷건: 탄을 밀어 넣을 때마다 · 펌프를 밀 때 총이 살짝 튐
    let sgOn = 0;
    if (shellFed) {
      seat = 0;
      for (let k = 0; k < SG_SHELLS; k++) seat = Math.max(seat, 1 - Math.abs(rp - sgInsert(k)) / 0.03);
      seat = this.reloadBlend * Math.max(seat, 1 - Math.abs(rp - (RLSYNC_OLD ? 0.93 : SG_PUMP.fwd)) / 0.03) * 0.6;
      sgOn = this.reloadBlend;
    }
    const mb = this.meleeBlend;
    // 권총 조준: 몸 가운데 · 어깨 높이로 앞으로 쭉 (두 팔을 뻗어 감싸 쥠)
    this.pistolAim = GUNS[this.shownGun].pistol ? this.aimBlend * (1 - mb) * (1 - dip) * (1 - rw) : 0;
    const pa = this.pistolAim;
    // 권총 대기: 두 손으로 쥔 채 배 앞 가운데, 총구는 앞 아래로 (허벅지 앞까지 내리지 않음)
    const pl = GUNS[this.shownGun].pistol ? low : 0;
    const runK = GUNS[this.shownGun].pistol && !PARM_OLD && !s.rest && speed > 0.8 ? 1 : 0;
    this.pRun += (runK - this.pRun) * (1 - Math.exp(-8 * dt));
    const pr = pl * this.pRun;
    if (this.skin && pr > 0.01) {
      const f = this.v1.set(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(this.gq2)).setY(0).normalize();
      const want = Math.max(-LEFT_SWING.max, Math.min(LEFT_SWING.max, -this.skin.footLead(f) * LEFT_SWING.gain));
      this.swing += (want - this.swing) * (1 - Math.exp(-20 * dt));
    } else this.swing *= Math.exp(-8 * dt);
    this.pistolRunW = pr;
    this.gun.position.set(
      GUN_POS.x + low * 0.04 + pl * PISTOL_REST.x + pr * (PISTOL_CARRY.x - PISTOL_REST.x) + rw * RELOAD_POSE.x + sgOn * SG_POSE.x + mb * MELEE_GUN.x + pa * PISTOL_AIM.x,
      GUN_POS.y - low * 0.1 + pl * PISTOL_REST.y + pr * (PISTOL_CARRY.y - PISTOL_REST.y) + rw * (RELOAD_POSE.y + (GUNS[this.shownGun].pistol ? RELOAD_POSE.py : 0)) + sgOn * SG_POSE.y + seat * 0.025 - dip * 0.14 + mb * MELEE_GUN.y + pa * PISTOL_AIM.y,
      GUN_POS.z + GUNS[this.shownGun].holdZ + this.gunModels[this.shownGun].shift - this.recoil - low * 0.05 + pl * PISTOL_REST.z + pr * (PISTOL_CARRY.z - PISTOL_REST.z + this.swing * 0.12) - rw * (RELOAD_POSE.z + (GUNS[this.shownGun].pistol ? RELOAD_POSE.pz : 0)) + sgOn * SG_POSE.z - dip * 0.06 + mb * MELEE_GUN.z + pa * PISTOL_AIM.z,
    );
    // 재장전: 총구를 조금 내리고 몸 가운데로 돌리며, 탄창 구멍이 왼손 쪽을 보게 눕힘
    this.gun.rotation.set(low * 0.55 + pl * PISTOL_REST.rx + pr * (PISTOL_CARRY.rx - PISTOL_REST.rx) - this.recoil * 1.1 + rw * RELOAD_POSE.rx + sgOn * SG_POSE.rx - seat * 0.08 + dip * 0.6 + mb * 1.15, (low - (PIS_OLD ? 0 : pl)) * 0.25 + rw * RELOAD_POSE.ry - mb * 0.15, rw * RELOAD_POSE.rz + sgOn * SG_POSE.rz + dip * 0.4 - mb * 0.25);
    let chestYaw = CHEST_TWIST * (0.55 + 0.45 * this.aimBlend);
    // 피격 시 상체가 뒤로 움찔 (조준 방향 유지)
    // 재장전 중에는 총을 내려다보듯 상체를 살짝 숙임
    this.chest.rotation.x = -this.recoil * 0.4 - this.flinch * 0.22 + rw * RELOAD_POSE.chest;
    this.chest.rotation.z = this.flinch * 0.12 * Math.sin(this.flinchSide);

    // ── 근접 휘두르기 경로 (상체 좌표): 손 위치 · 무기 방향
    const meleePose = melee ? meleePath(MELEE[s.swingId].style, s.meleeProgress, s.swingHitFraction, this.kMeleeHand, this.kMeleeDir) : null;
    if (meleePose !== null) {
      // 오른손으로 휘두름: 왼손 기준 경로를 좌우로 뒤집음 (오른손 바깥에서 몸 앞을 가로질러 왼쪽으로)
      this.kMeleeHand.x *= -1;
      this.kMeleeDir.x *= -1;
      chestYaw -= meleePose * 0.45;
    }
    this.chest.rotation.y = chestYaw;
    this.gun.updateMatrix();
    this.chest.updateMatrix();

    // ── 탄창 표시
    // 탄창: 빠진 뒤(out)부터 꽂힐 때(insert)까지 총에서 사라지고, 주머니에서 꺼낸 뒤(pouch)부터 손에
    const magOut = s.reloading && !shellFed && rp > tOut && rp < (RLSYNC_OLD ? 0.8 : tIn);
    const magInHand = s.reloading && !shellFed && rp > (RLSYNC_OLD ? 0.48 : ev.pouch) && rp < (RLSYNC_OLD ? 0.8 : tIn);
    // 샷건: 허리에서 꺼낸 탄이 장전구에 들어갈 때까지 왼손에
    let shellInHand = false;
    if (shellFed && s.reloading) for (let k = 0; k < SG_SHELLS; k++) { const a = SG_T0 + SG_CYCLE * k; if (rp > a + 0.01 && rp < a + 0.105) shellInHand = true; }
    this.handShell.visible = shellInHand;
    if (s.reloading) {
      let hw: number;
      if (shellFed) {
        const pumping = rp > SG_PUMP.back - 0.04 && rp < SG_PUMP.fwd + 0.01;
        hw = shellInHand ? 0.85 : pumping || rp < SG_T0 * 0.5 || rp > SG_T0 + SG_CYCLE * SG_SHELLS ? 1 : 0.3;
      } else hw = keyLerp(rp, [[0, 1], [ev.release - 0.03, 0.4], [ev.release, 0.8], [ev.out, 0.2], [ev.pouch - 0.03, 0.2], [ev.pouch, 1], [ev.insert + 0.03, 1], [ev.insert + 0.05, 0.4], [ev.bolt - 0.01, 0.5], [ev.bolt, 0.9], [ev.bolt + 0.06, 1], [1, 1]]);
      this.leftHold += (hw - this.leftHold) * damp(25, dt);
    } else this.leftHold = 1;
    this.gunMag.visible = !magOut;
    this.handMag.visible = magInHand;

    // ── 팔 IK
    const right = this.arms[1];
    const left = this.arms[0];
    const gm = this.gunModels[this.shownGun];
    const mm = this.meleeModels[this.shownMelee];
    this.holstered = false;
    if (meleePose !== null) {
      // 오른손이 근접 무기를 쥐고 경로를 따라 휘두르고, 왼손은 총열 덮개를 잡아 소총을 왼쪽 옆에 늘어뜨림.
      // 무기는 실제 손 위치에 붙인다
      const handPos = this.solveArm(right, this.shoulder(-1, this.kShoulder), this.kMeleeHand, -1);
      mm.group.position.copy(handPos);
      mm.group.quaternion.setFromUnitVectors(this.up, this.kMeleeDir);
      this.solveArm(left, this.shoulder(1, this.kShoulder), this.leftHandTarget(-1, this.v2), 1);
    } else {
      const grip = this.gunPoint(gm.grip.x, gm.grip.y, gm.grip.z, this.v1);
      this.solveArm(right, this.shoulder(-1, this.kShoulder), grip, -1);
      const leftTarget = this.leftHandTarget(s.reloading ? rp : -1, this.v2);
      if (pr > 0.01) {
        // 왼팔 흔들기: 왼발이 뒤에 있을 때 앞으로 (걸음과 반대), 앞으로 갈수록 살짝 올라감. 팔꿈치는 굽힌 채
        const sw = this.swing;
        const sp = this.v4.set(LEFT_SWING.x, LEFT_SWING.y + LEFT_SWING.lift * Math.max(0, sw), LEFT_SWING.z + sw);
        leftTarget.lerp(sp, pr);
      }
      this.solveArm(left, this.shoulder(1, this.kShoulder), leftTarget, 1);
      if (shellInHand) {
        this.handShell.position.copy(leftTarget).add(this.v4.set(0, 0.045, 0));
        this.handShell.rotation.copy(this.gun.rotation);
      }
      if (magInHand) {
        this.handMag.position.copy(leftTarget).add(this.v4.set(0, 0.06, 0));
        this.handMag.rotation.copy(this.gun.rotation);
      }
      mm.group.position.copy(mm.holsterPos);
      mm.group.rotation.copy(mm.holsterRot);
      this.holstered = true;
    }
    if (ragdoll) { this.driveRagdoll(dt, s.aimYaw); return; }
    if (this.skin && this.skinOn) {
      const A = this.anim;
      A.speed = speed;
      A.forward = lz;
      A.lateral = lx;
      A.yawRate = dt > 0 ? wrapAngle(s.aimYaw - this.lastYaw) / dt : 0;
      this.lastYaw = s.aimYaw;
      A.aim = this.aimBlend;
      A.dead = this.deathT >= 0;
      A.plant = !s.rest;
      // 재장전 · 근접 · 교체 · 권총은 직접 만든 팔 동작. 재장전은 rwMix 로 섞어
      // 시작 · 끝에서 Mixamo 대기 자세와 재장전 자세가 바로 이어지게 한다
      A.override = Math.min(1, Math.max(rwMix * 1.3, this.meleeBlend, dip, GUNS[this.shownGun].pistol ? 1 : 0));
      A.spine = GUNS[this.shownGun].pistol && !s.rest ? 0.85 * (1 - 0.6 * this.aimBlend) * (1 - Math.min(1, rwMix * 1.3)) * (1 - this.meleeBlend) * (1 - dip) : 0;
      this.driveSkin();
      // 근접 무기 거는 자리: 모델 몸(허벅지 · 허리 · 등)에 붙은 자리로
      const spot = this.holstered ? this.skin.holster(this.shownMelee) : null;
      if (spot) {
        const g = this.meleeModels[this.shownMelee].group;
        spot.updateMatrixWorld(true);
        this.upper.updateMatrixWorld(true);
        this.holsterM.copy(this.upper.matrixWorld).invert().multiply(spot.matrixWorld);
        this.holsterM.decompose(g.position, g.quaternion, g.scale);
      }
    }
  }

  /** 사망 래그돌: 맞은 방향으로 넘어지고, 총은 오른손에 붙어 같이 떨어진다 */
  private driveRagdoll(dt: number, yaw: number): void {
    const skin = this.skin!;
    const palm = skin.rightPalm;
    if (!this.ragStarted) {
      // 마지막 자세의 손 → 총 관계를 기억
      this.gun.updateMatrixWorld(true);
      palm.updateMatrixWorld(true);
      this.gunInHand.copy(palm.matrixWorld).invert().multiply(this.gun.matrixWorld);
      let dx = this.hitDir.x, dz = this.hitDir.y;
      if (dx === 0 && dz === 0) { dx = -Math.sin(yaw); dz = -Math.cos(yaw); }
      skin.ragdoll(dt, dx, dz, this.hitForce, this.deathVel, this.ragCollide ?? undefined);
      this.ragStarted = true;
      this.handMag.visible = false;
      if (this.meleeModels[this.shownMelee]) this.meleeModels[this.shownMelee].group.visible = false;
    } else {
      skin.ragdoll(dt, 0, 0, 0, this.deathVel, this.ragCollide ?? undefined);
    }
    palm.updateMatrixWorld(true);
    this.upper.updateMatrixWorld(true);
    this.ragM.copy(this.upper.matrixWorld).invert().multiply(palm.matrixWorld).multiply(this.gunInHand);
    this.ragM.decompose(this.gun.position, this.gun.quaternion, this.gun.scale);
    this.gun.updateMatrix();
    this.gun.updateMatrixWorld(true);
  }

  /** 절차적 리그의 관절을 3D 모델 뼈로 옮긴다 */
  private driveSkin(): void {
    const P = this.pose;
    this.root.updateMatrixWorld(true);
    this.root.localToWorld(P.base.set(0, 0, 0));
    this.pelvis.localToWorld(P.hipCenter.set(0, -0.04, 0));
    this.pelvis.getWorldQuaternion(P.pelvisQ);
    this.chest.getWorldQuaternion(P.chestQ);
    this.head.getWorldQuaternion(P.headQ);
    for (let i = 0; i < 2; i++) {
      const arm = this.arms[i]; // 0 = 왼쪽 (side 1)
      this.upper.localToWorld(P.elbow[i].copy(arm.elbow.position));
      this.upper.localToWorld(P.hand[i].copy(arm.hand.position));
      const leg = this.legs[i];
      leg.knee.getWorldPosition(P.knee[i]);
      leg.knee.localToWorld(P.ankle[i].set(0, -SHIN, 0));
      leg.foot.getWorldQuaternion(P.footQ[i]);
    }
    this.gun.getWorldQuaternion(P.gunQ);
    // 왼손은 재장전 · 근접 공격 중에는 총을 놓는다 (권총은 오른손을 감쌈)
    // 재장전 중 왼손: 무언가(손잡이 · 탄창 · 탄 · 펌프 · 노리쇠)를 쥐고 있을 때는 손가락을 감고, 옮겨 갈 때만 편다
    // (예전: 재장전 내내 손을 펴서, 펌프 · 노리쇠를 잡는 순간에도 손바닥만 대고 허공에 떠 보였음)
    P.gripW[0] = RLSYNC_OLD ? Math.max(0, 1 - this.reloadBlend * 1.4) : 1 - this.reloadBlend * (1 - this.leftHold);
    P.gripW[0] *= 1 - 0.15 * this.pistolRunW;
    P.gripW[1] = this.deathT >= 0 ? 0 : 1;
    P.pistol = !!GUNS[this.shownGun].pistol;
    // 근접 무기: 왼손이 손잡이를 감아쥔다 (무기 길이 방향, 월드)
    P.meleeW = this.holstered ? 0 : this.meleeBlend;
    if (P.meleeW > 0) P.meleeDir.copy(this.kMeleeDir).applyQuaternion(this.upper.getWorldQuaternion(this.gq2)).normalize();
    const skin = this.skin!;
    // 권총 대기: 팔꿈치를 옆구리 쪽 아래로 (어깨 → 손 가운데에서 아래 · 살짝 바깥)
    const pe = P.pistol && !PIS_OLD ? (1 - this.aimBlend) * (1 - this.reloadBlend) * (1 - P.meleeW) : 0;
    if (pe > 0.01 && PISTOL_REST.down > 0) {
      const fwd = this.v1.set(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(this.gq2)).setY(0).normalize();
      const left = this.v2.crossVectors(this.up, fwd);
      for (let i = 0; i < 2; i++) {
        const S = skin.shoulderPos(i as 0 | 1, this.v3);
        const pole = this.v4.addVectors(S, P.hand[i]).multiplyScalar(0.5)
          .addScaledVector(this.up, -PISTOL_REST.down).addScaledVector(left, (i === 0 ? 1 : -1) * PISTOL_REST.out);
        // 권총 달리기: 흔드는 왼팔 팔꿈치는 뒤로 · 몸 쪽으로 (옆으로 벌어지지 않게)
        if (i === 0 && this.pistolRunW > 0.01) pole.addScaledVector(fwd, -LEFT_SWING.back * this.pistolRunW).addScaledVector(left, -PISTOL_REST.out * this.pistolRunW);
        P.elbow[i].lerp(pole, pe);
      }
    }
    skin.apply(P, this.anim);
    if (!RLBODY_OLD && this.rwMixNow > 0.01) skin.reloadBody(this.rpNow, this.rwMixNow * (GUNS[this.shownGun].pistol ? 0.6 : 1) * (1 - P.meleeW));
    // 근접 공격 중에는 오른손이 무기를 쥐고 총은 왼손에 있으므로 동작 속 총 · 손 위치를 쓰지 않음
    const w = P.meleeW > 0.999 ? 0 : skin.clipW * (1 - P.meleeW);
    if (w > 0) {
      // 총: 동작 속 두 손이 정한 위치 · 방향으로 (직접 만든 위치와 가중치로 섞음)
      const gm = this.gunModels[this.shownGun];
      this.gun.updateMatrixWorld(true);
      // 손잡이 위치를 기준으로 섞는다 (총구 위치를 섞으면 회전하는 동안 총이 앞으로 튀어나가 팔이 쭉 뻗음)
      this.gun.localToWorld(this.gp.copy(gm.grip));
      this.gun.getWorldQuaternion(this.gq);
      this.gq.slerp(skin.clipGunQ, w);
      this.gp.lerp(skin.clipGrip, w);
      this.gp.sub(this.gp2.copy(gm.grip).applyQuaternion(this.gq));
      this.upper.worldToLocal(this.gun.position.copy(this.gp));
      this.upper.getWorldQuaternion(this.gq2);
      this.gun.quaternion.copy(this.gq2.invert().multiply(this.gq));
      this.gun.updateMatrix();
      this.gun.updateMatrixWorld(true);
      // 견착: 조준 중에는 개머리판을 오른쪽 어깨에 붙인다 (동작 원본은 총을 몸 앞으로 멀리 내밀어 팔이 뻗고,
      // 옆걸음 중에는 머리 위까지 들림). 권총 · 재장전 · 근접 중에는 하지 않음
      // 사격 반동이 몸까지: 발사 순간(kick) 총이 뒤로 밀린 만큼 가슴 · 오른어깨가 한두 프레임 늦게 뒤로 밀렸다가 총기별 속도로 돌아옴.
      // 어깨 · 견착 자리 계산 전에 적용해 개머리판 · 손이 같이 따라간다. ?recbody=old 면 예전 (총과 손만 움직임)
      if (!RECBODY_OLD && this.bodyRec > 0.005) {
        const fwd = this.v1.set(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(this.gq2)).setY(0).normalize();
        skin.recoilBody(this.bodyRec * (1 - P.meleeW) * (1 - this.reloadBlend), fwd, GUNS[this.shownGun].pistol ? 0.6 : 1);
      }
      const sk = GUNS[this.shownGun].pistol ? 0 : Math.min(1, this.aimBlend) * (1 - this.reloadBlend) * (1 - P.meleeW) * w;
      if (sk > 0.01) {
        if (this.shownGun !== 'viper') {
          const f0 = this.v1.set(0, 0, 1).applyQuaternion(this.gun.getWorldQuaternion(this.gq2)).setY(0).normalize();
          skin.squareTorso(SQUARE * sk, f0);
        }
        const stock = this.gun.localToWorld(this.stockLocal(gm, this.v4));
        const fwd = this.v1.set(0, 0, 1).applyQuaternion(this.gun.getWorldQuaternion(this.gq2)).setY(0).normalize();
        const inward = this.v2.crossVectors(this.up, fwd);
        const pk = POINT_POCKET[this.shownGun as GunId] ?? SHOULDER_POCKET;
        const pocket = skin.shoulderPos(1, this.v5)
          .addScaledVector(fwd, pk.fwd).addScaledVector(inward, pk.in).addScaledVector(this.up, -pk.down);
        // 반동: 견착 자리 맞춤이 총의 뒤로 밀림(this.recoil)을 매 프레임 지워 사격해도 총이 거의 안 움직였음 →
        // 어깨가 받아 주는 만큼(60%)만 남겨 개머리판이 어깨와 함께 뒤로 밀리게. ?recbody=old 면 예전
        if (!RECBODY_OLD) pocket.addScaledVector(fwd, -this.recoil * 0.6);
        const delta = pocket.sub(stock).multiplyScalar(sk);
        this.gun.getWorldPosition(this.gp).add(delta);
        this.upper.worldToLocal(this.gun.position.copy(this.gp));
        this.gun.updateMatrix();
        this.gun.updateMatrixWorld(true);
        this.shoulderGap = delta.length() / sk;
        this.cheekK = this.shownGun === 'viper' ? 0 : sk;
        this.cheekFwd.copy(fwd);
      } else { this.shoulderGap = 0; this.cheekK = 0; }
      // 준비 자세 (쏘지 않을 때, 참고: 로우 레디): 개머리판은 오른쪽 어깨 · 겨드랑이에 붙이고 총구는 앞 아래 약 40도.
      // 동작 원본은 총을 몸 앞을 가로질러(총구가 왼쪽 아래) 들어 어색했음. 빨리 달릴 때는 원본(가슴 앞 비껴 들기) 그대로. ?ready=old 로 예전
      // 달리기 ↔ 준비 자세 전환은 0.3초쯤에 걸쳐 (속도로 바로 바꾸면 출발 · 정지 때 왼팔이 한 프레임에 40° 넘게 튐)
      // 이동 중에도 준비 자세 (참고: 이동 · 순찰 땐 로우 레디). 예전엔 달리면 동작 원본대로 총을 눈높이에 견착한 채 달려 조준하는 것처럼 보였음. ?movegun=old 로 예전
      const rt = MOVEGUN_OLD ? 1 - clamp((this.anim.speed - 2.5) / 2, 0, 1) : 1;
      this.readyRun += (rt - this.readyRun) * damp(7, this.anim.dt || 1 / 60);
      const isP = !!GUNS[this.shownGun].pistol;
      const lr = READY_OLD || isP ? 0
        : (1 - Math.min(1, this.aimBlend)) * (SGRL_OLD ? 1 - this.reloadBlend : 1 - Math.min(1, this.rwMixNow * 1.3)) * (1 - P.meleeW) * w * this.readyRun;
      if (lr > 0.01) {
        const fwd = this.v1.set(Math.sin(this.lastYaw), 0, Math.cos(this.lastYaw));
        // 몸을 총 뒤로 돌려 세움 (어깨선을 정면으로): 비틀린 채면 오른팔이 몸 뒤로 숨어 손이 안 보였음
        if (this.shownGun !== 'viper') skin.squareTorso(SQUARE * lr, fwd);
        // 총구는 앞 아래 + 몸 가운데 쪽으로 조금 (받침 손이 총열 덮개에 닿게)
        const inw = this.v3.crossVectors(this.up, fwd);
        const vp = this.shownGun === 'viper';
        const yaw = vp ? 0 : READY.yaw;
        const hz = this.v2.copy(fwd).multiplyScalar(Math.cos(yaw)).addScaledVector(inw, Math.sin(yaw));
        const dn = vp ? 0.45 : READY.down;
        const dir = hz.multiplyScalar(Math.cos(dn)).addScaledVector(this.up, -Math.sin(dn));
        const xa = this.v3.crossVectors(this.up, dir).normalize();
        const ya = this.v4.crossVectors(dir, xa);
        this.readyM.makeBasis(xa, ya, dir);
        this.gq.setFromRotationMatrix(this.readyM);
        this.gun.getWorldQuaternion(this.gq2).slerp(this.gq, lr);
        this.upper.getWorldQuaternion(this.gq);
        this.gun.quaternion.copy(this.gq.invert().multiply(this.gq2));
        this.gun.updateMatrix(); this.gun.updateMatrixWorld(true);
        if (vp) {
          // SMG(개머리판 없음): 권총 압축 준비 자세처럼 두 손으로 명치 앞, 총구는 앞 아래 (몸을 가로질러 들던 것 대신)
          const grip = this.gun.localToWorld(this.v4.copy(gm.grip));
          const chest = skin.shoulderPos(0, this.v5).add(skin.shoulderPos(1, this.v3)).multiplyScalar(0.5)
            .addScaledVector(fwd, 0.24).addScaledVector(this.up, -0.3);
          const delta = chest.sub(grip).multiplyScalar(lr);
          this.gun.getWorldPosition(this.gp).add(delta);
          this.upper.worldToLocal(this.gun.position.copy(this.gp));
          this.gun.updateMatrix(); this.gun.updateMatrixWorld(true);
        } else {
          const stock = this.gun.localToWorld(this.stockLocal(gm, this.v4));
          const inward = this.v3.crossVectors(this.up, fwd);
          // 손잡이가 개머리판 바로 앞인 총(샷건 · 저격소총)은 개머리판을 겨드랑이 아래로 (어깨에 두면 오른손이 어깨 높이로 올라가 어색)
          const lowStock = READY_LOW[this.shownGun] ?? 0;
          const pocket = skin.shoulderPos(1, this.v5).addScaledVector(fwd, READY.fwd).addScaledVector(inward, READY.in).addScaledVector(this.up, -READY.dn - lowStock);
          const delta = pocket.sub(stock).multiplyScalar(lr);
          this.gun.getWorldPosition(this.gp).add(delta);
          this.upper.worldToLocal(this.gun.position.copy(this.gp));
          this.gun.updateMatrix(); this.gun.updateMatrixWorld(true);
        }
      }
      // 오른손은 총 손잡이로 (근접 공격으로 넘어가는 중에는 무기를 쥔 손 쪽으로 섞음)
      this.upper.localToWorld(this.gunPoint(gm.grip.x, gm.grip.y, gm.grip.z, this.v5));
      P.hand[1].lerp(this.v5, 1 - P.meleeW);
      // 왼손: 동작 가중치만큼만 총 받침으로 (근접 · 재장전으로 넘어가는 중에는 직접 만든 손 위치 쪽)
      P.hand[0].lerp(this.upper.localToWorld(this.gunPoint(gm.support.x, gm.support.y, gm.support.z, this.v4)), w);
      this.gun.getWorldQuaternion(P.gunQ);
      for (let i = 0; i < 2; i++) P.elbow[i].lerp(skin.clipElbow[i], w);
      // 긴 총(소총 · 기관단총 · 샷건 · 기관총): 팔꿈치 방향을 "어깨 → 손 선의 아래, 살짝 바깥"으로.
      // 동작 두 개를 섞거나 옆걸음 · 견착 중에는 동작 속 팔꿈치가 어깨보다 높이 들려 닭날개처럼 보였다
      // (옆걸음 사격 때 왼팔꿈치가 머리 위까지). 받침 팔은 총 아래로, 방아쇠 팔은 조금 바깥으로 벌린다
      // 준비 자세(쏘지 않을 때)는 방아쇠 팔꿈치를 몸 옆으로 내림 (드는 건 견착 조준 때만)
      const er = READY_OLD ? 0 : 1 - Math.min(1, this.aimBlend);
      const ew = gm && !GUNS[this.shownGun].pistol ? ELBOW_DOWN.weight * w * (1 - P.meleeW) : 0;
      if (ew > 0.01) {
        const fwd = this.v1.set(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(this.gq2)).setY(0).normalize();
        const left = this.v2.crossVectors(this.up, fwd);
        for (let i = 0; i < 2; i++) {
          const S = skin.shoulderPos(i as 0 | 1, this.v3), H = P.hand[i];
          const pole = this.v4.addVectors(S, H).multiplyScalar(0.5)
            .addScaledVector(this.up, -(ELBOW_DOWN.down[i] + (ELBOW_READY.down[i] - ELBOW_DOWN.down[i]) * er)).addScaledVector(left, (i === 0 ? 1 : -1) * (ELBOW_DOWN.out[i] + (ELBOW_READY.out[i] - ELBOW_DOWN.out[i]) * er));
          P.elbow[i].lerp(pole, ew);
        }
      }
    }
    skin.applyArms(P);
    // 기관단총: 지향사격이라 동작 원본의 '고개를 왼쪽으로 기울여 조준선에 대는' 동작을 빼고 머리를 똑바로
    if (this.shownGun === 'viper') skin.levelHead(skin.clipW * (1 - P.meleeW) * (1 - this.reloadBlend), 0.85);
    else skin.cheekWeld(this.cheekK, this.cheekFwd, CHEEK.pitch, CHEEK.roll);
    // 시선: 고개가 마우스 커서(조준 지점)를 본다. 견착 중엔 뺨을 개머리판에 댄 채라 약하게, 근접 · 재장전 중에도 약하게.
    // 커서가 발밑에 가까우면 바로 아래를 보지 않게 조준 방향 앞 1.6 m 로 밀어냄. 키는 가슴 ~ 머리 높이 사이로
    if (!GAZE_OLD && this.gazeAim && this.deathT < 0) {
      const P0 = this.root.position, a = this.gazeAim, t = this.gazeT.set(a.x - P0.x, 0, a.z - P0.z);
      const d = t.length();
      if (d < 1.6) { if (d > 1e-3) t.multiplyScalar(1.6 / d); else t.set(Math.sin(this.root.rotation.y) * 1.6, 0, Math.cos(this.root.rotation.y) * 1.6); }
      t.add(P0).setY(clamp(a.y, 0.6, 1.5));
      const gw = (1 - 0.6 * this.cheekK) * (1 - 0.6 * P.meleeW) * (1 - 0.5 * this.reloadBlend);
      skin.lookAt(t, gw, this.anim.dt);
    } else skin.lookAt(null, 0, this.anim.dt);
  }

  dispose(): void {
    this.skin?.dispose();
    this.root.removeFromParent();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  /** 견착 전 개머리판 끝과 어깨 사이 거리 (m, 테스트 · 디버그) */
  shoulderGap = 0;
  private readonly stockCache = new Map<string, THREE.Vector3>();
  /** 개머리판 끝 (총 그룹 좌표): 보이는 총 모양에서 가장 뒤쪽 점들의 가운데 */
  private stockLocal(gm: GunModel, out: THREE.Vector3): THREE.Vector3 {
    const src = gm.model && gm.model.visible ? gm.model : gm.proc;
    const key = `${src.uuid}:${gm.shift}`;
    let c = this.stockCache.get(key);
    if (!c) {
      gm.group.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(gm.group.matrixWorld).invert();
      const pts: THREE.Vector3[] = [];
      const m = new THREE.Matrix4();
      src.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
        m.multiplyMatrices(inv, mesh.matrixWorld);
        const pos = mesh.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m));
      });
      const minZ = pts.reduce((a, p) => Math.min(a, p.z), Infinity);
      const rear = pts.filter((p) => p.z < minZ + 0.03);
      c = rear.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, rear.length));
      if (!Number.isFinite(c.z)) c.set(0, gm.grip.y + 0.04, gm.grip.z - 0.2);
      this.stockCache.set(key, c);
    }
    return out.copy(c);
  }

  /** 소총 로컬 좌표 → 상체(upper) 좌표 */
  private gunPoint(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(x, y, z).applyMatrix4(this.gun.matrix);
  }

  /** 어깨 관절 위치 (상체 좌표). side 1 = 왼쪽 */
  private shoulder(side: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(side * 0.2, 0.5, 0).applyMatrix4(this.chest.matrix);
  }

  /** 왼손 목표: 평소엔 총열 덮개, 재장전 중에는 탄창 → 허리 파우치 → 탄창 삽입 */
  private leftHandTarget(p: number, out: THREE.Vector3): THREE.Vector3 {
    const gm = this.gunModels[this.shownGun];
    const handguard = this.gunPoint(gm.support.x, gm.support.y, gm.support.z, this.kHandguard);
    if (p < 0) return out.copy(handguard);
    const magwell = this.gunPoint(gm.magwell.x, gm.magwell.y, gm.magwell.z, this.kMagwell);
    const magLow = this.gunPoint(gm.magwell.x, gm.magwell.y - 0.16, gm.magwell.z, this.kMagLow);
    // 배 앞 탄창 주머니 (왼쪽 배 앞, 상체 좌표): 팔꿈치를 굽혀 짧게 오감
    if (SHELL_FED[this.shownGun as GunId]) return this.shellHandTarget(p, handguard, out);
    const pouch = this.kPouch.set(0.08, 0.17, 0.24);
    if (!RLSYNC_OLD) {
      // 시점표대로: 손잡이 → 걸쇠(release) → 빠진 탄창 아래(out) → 주머니(pouch) → 탄창 구멍 아래 → 꽂기(insert) → 노리쇠(bolt) → 손잡이
      const e = this.rlEv;
      const pistol = !!GUNS[this.shownGun].pistol;
      const bolt = pistol ? this.gunPoint(0, gm.grip.y + 0.085, gm.grip.z + 0.03, this.kBolt) : this.gunPoint(gm.magwell.x + 0.03, gm.magwell.y + 0.055, gm.magwell.z + 0.05, this.kBolt);
      const k6: [number, THREE.Vector3][] = [
        [0, handguard], [e.release, magwell], [e.out, magLow], [e.pouch - 0.03, pouch], [e.pouch + 0.02, pouch],
        [e.insert - 0.07, magLow], [e.insert, magwell], [e.insert + 0.03, magwell], [e.bolt, bolt], [e.bolt + 0.06, handguard], [1, handguard],
      ];
      for (let i = 0; i < k6.length - 1; i++) {
        const [t0, a] = k6[i], [t1, b] = k6[i + 1];
        if (p <= t1) return out.lerpVectors(a, b, t1 > t0 ? smooth((p - t0) / (t1 - t0)) : 1);
      }
      return out.copy(handguard);
    }
    const keys = this.reloadKeys;
    keys[0][1] = handguard; keys[1][1] = magwell; keys[2][1] = magLow; keys[3][1] = pouch;
    keys[4][1] = magLow; keys[5][1] = magwell; keys[6][1] = handguard; keys[7][1] = handguard;
    for (let i = 0; i < keys.length - 1; i++) {
      const [t0, a] = keys[i];
      const [t1, b] = keys[i + 1];
      if (p <= t1) {
        const t = smooth((p - t0) / (t1 - t0));
        return out.lerpVectors(a, b, t);
      }
    }
    return out.copy(handguard);
  }

  /** 샷건 왼손: 펌프 → (허리 탄 주머니 → 장전구 아래 → 밀어 넣기) × 4 → 펌프 당겼다 밀기 */
  private shellHandTarget(p: number, handguard: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const gm = this.gunModels[this.shownGun];
    const port = this.gunPoint(gm.magwell.x, gm.magwell.y - 0.02, gm.magwell.z + 0.02, this.kMagwell);
    const portLow = this.gunPoint(gm.magwell.x, gm.magwell.y - 0.1, gm.magwell.z - 0.04, this.kMagLow);
    // 왼쪽 허리 앞 탄 띠 (상체 좌표, 팔꿈치 굽혀 짧게)
    const belt = this.kPouch.set(0.13, 0.1, 0.17);
    const pumpBack = this.gunPoint(gm.support.x, gm.support.y, gm.support.z - 0.1, this.v5);
    const seg = (t: number, t0: number, t1: number, a: THREE.Vector3, b: THREE.Vector3) => out.lerpVectors(a, b, smooth((t - t0) / (t1 - t0)));
    if (p < SG_T0) return seg(p, 0, SG_T0, handguard, belt);
    const end = SG_T0 + SG_CYCLE * SG_SHELLS;
    if (p < end) {
      const k = Math.floor((p - SG_T0) / SG_CYCLE), a = SG_T0 + SG_CYCLE * k, t = p - a;
      if (t < 0.07) return seg(t, 0, 0.07, belt, portLow);
      if (t < 0.11) return seg(t, 0.07, 0.11, portLow, port);
      if (t < 0.12) return out.copy(port);
      if (k === SG_SHELLS - 1) return seg(t, 0.12, SG_CYCLE, port, handguard);
      return seg(t, 0.12, SG_CYCLE, port, belt);
    }
    // 펌프: 당김(back) · 밀기(fwd) 시점은 소리와 같은 표 (ReloadTiming.SG_PUMP)
    const pb = RLSYNC_OLD ? 0.92 : SG_PUMP.back, pf = RLSYNC_OLD ? 0.96 : SG_PUMP.fwd;
    if (p < pb - 0.04) return out.copy(handguard);
    if (p < pb) return seg(p, pb - 0.04, pb, handguard, pumpBack);
    if (p < pf) return seg(p, pb, pf, pumpBack, handguard);
    return out.copy(handguard);
  }

  /** 2관절 IK: 어깨 S → 손 T, 팔꿈치는 아래 · 바깥쪽 */
  private solveArm(arm: ArmRig, S: THREE.Vector3, T: THREE.Vector3, side: number): THREE.Vector3 {
    const a = UPPER_ARM;
    const b = FOREARM;
    const toT = this.v4.subVectors(T, S);
    let d = toT.length();
    // 손이 목표(손잡이)에 닿지 못한 거리 (0 이면 정확히 잡음) — 테스트 · 디버그용
    this.handGap[side > 0 ? 'left' : 'right'] = Math.max(0, d - (a + b - 0.002));
    const u = toT.multiplyScalar(1 / (d || 1));
    d = clamp(d, 0.05, a + b - 0.002);
    const hand = this.kHand.copy(S).addScaledVector(u, d);
    const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    // 팔꿈치 방향 힌트: 아래 + 바깥
    const pole = this.kPole.set(side * 0.7, -1, -0.2);
    pole.addScaledVector(u, -pole.dot(u)).normalize();
    const elbow = this.kElbow.copy(S).addScaledVector(u, a * cosA).addScaledVector(pole, a * sinA);
    placeLimb(arm.upper, S, elbow, this.up);
    placeLimb(arm.fore, elbow, hand, this.up);
    arm.elbow.position.copy(elbow);
    arm.hand.position.copy(hand);
    arm.hand.quaternion.setFromRotationMatrix(this.m4.extractRotation(this.gun.matrix));
    return hand;
  }

  private dropMagazine(): void {
    if (!this.onMagazineDrop) return;
    const gm = this.gunModels[this.shownGun];
    const p = this.gunPoint(gm.magwell.x, gm.magwell.y - 0.06, gm.magwell.z, new THREE.Vector3());
    this.root.updateMatrixWorld();
    this.upper.localToWorld(p);
    this.onMagazineDrop(p, this.root.rotation.y);
  }
}

interface ArmRig {
  upper: THREE.Mesh;
  fore: THREE.Mesh;
  elbow: THREE.Mesh;
  hand: THREE.Mesh;
  side: number;
}

const limbDir = new THREE.Vector3();
/** 원통 메시를 두 점 사이에 배치 (Y축 = 길이 방향) */
function placeLimb(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, up: THREE.Vector3): void {
  const dir = limbDir.subVectors(b, a);
  const len = dir.length();
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(up, dir.multiplyScalar(1 / (len || 1)));
  mesh.scale.set(1, len, 1);
}

function smooth(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** 0 → 1 (a 까지 올라감) → 유지 → 0 (b 이후 내려감) */
/** [시점, 값] 표를 선형으로 잇기 (시점 오름차순) */
function keyLerp(p: number, k: [number, number][]): number {
  if (p <= k[0][0]) return k[0][1];
  for (let i = 0; i < k.length - 1; i++) if (p <= k[i + 1][0]) { const [a, x] = k[i], [b, y] = k[i + 1]; return b > a ? x + (y - x) * ((p - a) / (b - a)) : y; }
  return k[k.length - 1][1];
}

function envelope(p: number, a: number, b: number): number {
  if (p <= 0) return 0;
  if (p < a) return smooth(p / a);
  if (p > b) return smooth((1 - p) / (1 - b));
  return 1;
}

/** 캐릭터 발밑 원 + 정면 화살표 (조준 방향 표시) */
function aimMarkerGeometry(): THREE.BufferGeometry {
  const ring = new THREE.RingGeometry(0.62, 0.68, 40);
  ring.rotateX(-Math.PI / 2);
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.16, 0, 0.74, 0.16, 0, 0.74, 0, 0, 1.0], 3));
  tri.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
  tri.setIndex([0, 2, 1]);
  const r = ring.toNonIndexed();
  const t = tri.toNonIndexed();
  const pos = new Float32Array(r.getAttribute('position').array.length + t.getAttribute('position').array.length);
  pos.set(r.getAttribute('position').array as Float32Array, 0);
  pos.set(t.getAttribute('position').array as Float32Array, r.getAttribute('position').array.length);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  ring.dispose(); tri.dispose(); r.dispose(); t.dispose();
  return g;
}

/**
 * 근접 무기 휘두르기 경로 (상체 좌표, 정면 +z, 캐릭터 왼쪽 +x).
 * p: 진행도 0~1, h: 타격 판정 순간 비율. 타격 순간에 무기가 정확히 정면을 지나도록 맞춘다.
 * outHand: 왼손 목표 위치, outDir: 무기 길이 방향(정규화). 반환값: 가슴 비틀기 각도 (수평 휘두르기)
 */
function meleePath(style: MeleeStyle, p: number, h: number, outHand: THREE.Vector3, outDir: THREE.Vector3): number {
  // 0 → 준비(w) → 타격(h) → 끝(e) → 복귀
  const w = Math.max(0.06, h - 0.2);
  const e = Math.min(0.94, h + 0.22);
  const seg = (a: number, b: number, c: number, d: number): number => {
    // 시작 a(=휴식) → b(준비 끝) → 0(타격) → c(휘두름 끝) → d(휴식)
    if (p < w) return a + (b - a) * smooth(p / w);
    if (p < h) return b + (0 - b) * ((p - w) / (h - w));
    if (p < e) return 0 + (c - 0) * ((p - h) / (e - h));
    return c + (d - c) * smooth((p - e) / (1 - e));
  };
  switch (style) {
    case 'stab': {
      // 찌르기: 뒤로 당겼다가 정면으로 쭉
      const k = seg(0.35, 0.9, -0.15, 0.4); // 1 = 뒤로, 0 = 최대로 뻗음
      outHand.set(0.12 * k + 0.02, 0.38 + 0.04 * k, 0.6 - 0.62 * k);
      outDir.set(0, -0.05, 1).normalize();
      return 0;
    }
    case 'chop': {
      // 내려치기: 머리 위에서 정면 아래로. phi 0 = 수평 정면, 음수 = 위, 양수 = 아래
      const phi = seg(-0.6, -2.0, 0.9, -0.4);
      outHand.set(0.06, 0.48 - Math.sin(phi) * 0.4, 0.12 + Math.cos(phi) * 0.4);
      outDir.set(0, -Math.sin(phi), Math.cos(phi)).normalize();
      return 0;
    }
    case 'swing':
    case 'slash':
    default: {
      // 수평 베기 · 휘두르기: 왼쪽 뒤에서 오른쪽 앞으로 (theta 0 = 정면)
      const wide = style === 'swing';
      const th = seg(0.7, wide ? 1.9 : 1.6, wide ? -1.7 : -1.4, -0.3);
      const r = wide ? 0.42 : 0.44;
      const y = wide ? 0.36 : 0.44;
      outHand.set(Math.sin(th) * r, y, Math.cos(th) * r + 0.05);
      outDir.set(Math.sin(th), wide ? 0.05 : -0.08, Math.cos(th)).normalize();
      return th;
    }
  }
}
