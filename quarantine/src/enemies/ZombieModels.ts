/**
 * 리깅 · 애니메이션된 3D 모델로 좀비를 그린다 (Quaternius, CC0).
 * - 워커 · 스피터 · 폭발 좀비 · 탱커: "Zombie" 모델 (달리기 · 걷기 · 물기 · 대기 동작)
 * - 러너: "Animated Men" 모델 3종을 감염자 색으로 (달리기 · 주먹 · 쓰러짐 동작)
 * - 보스: BlindHunter 모델(텍스처) + Mixamo 좀비 동작. 사망 시 래그돌. 엘리트 빛 고리 · 체력 바는 ZombieRenderer 가 그린다.
 * - Polyart 좀비 10종(텍스처)을 읽으면 일반 좀비(워커 · 러너 · 스피터 · 폭발 · 탱커)는 모두 이 모델로.
 *   동작은 파일을 더 싣지 않고 보스 동작을 불러올 때 각 뼈대로 옮겨 쓴다 (Retarget.ts).
 *
 * 모든 좀비가 재질 하나를 같이 쓰고(정점 색 + 각진 음영), 옷 · 피부색 · 피격 섬광은 좀비마다 정점 색으로 바꾼다.
 * 모델 파일은 scripts/convert-models.mjs 로 원본 FBX 에서 줄인 GLB.
 */
import * as THREE from 'three';
import { FX3_OLD } from '../effects/Effects';
const HIT_WARM = new THREE.Color(1, 0.82, 0.72);
import { applyCharacterDetail, smoothNormals, type DetailOptions } from '../render/CharacterDetail';
import { bossHitTime } from './EnemyBehaviors';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import zombieUrl from '../assets/models/zombie.glb?url';
import menUrl from '../assets/models/men.glb?url';
import gunsUrl from '../assets/models/guns.glb?url';
import playerAnimsUrl from '../assets/models/player-anims.glb?url';
import bossUrl from '../assets/models/boss.glb?url';
import { loadGearModels } from '../player/GearModels';
import heroOldUrl from '../assets/models/hero.glb?url';
import heroHfUrl from '../assets/models/hero-hf.glb?url';
/** 주인공 모델: Higgsfield 새 모델 (기존 뼈대로 옮김). ?hero=old 면 예전 모델 */
const heroUrl = /[?&]hero=old\b/.test(typeof location === 'undefined' ? '' : location.search) ? heroOldUrl : heroHfUrl;
import heroAnimsUrl from '../assets/models/hero-anims.glb?url';
// Higgsfield 리깅 동작을 주인공 뼈대로 옮긴 것 (scripts/convert-hero-anim-hf.mjs). 기본으로 같은 이름 동작의 다리를 대신함 (?anim=old 면 예전 동작)
import heroAnimsHfNewUrl from '../assets/models/hero-anims-hf.glb?url';
import heroAnimsHfChargeUrl from '../assets/models/hero-anims-hf-charge.glb?url';
// 애니메이션 전면 개선: Mixamo Pro Rifle Pack 8 방향 걷기 · 달리기 · 질주 + 대기 · 90° 돌기 (scripts/convert-anims.mjs … casual mx6). ?anim6=old 면 예전
import heroAnimsMx6Url from '../assets/models/hero-anims-mx6.glb?url';
export const ANIM6 = typeof location === 'undefined' || !/[?&]anim6=old\b/.test(location.search);
/** 앞 · 옆 달리기: Higgsfield Run_02 (?run=old 면 예전 Rifle_Charge) */
const RUN_OLD = /[?&]run=old\b/.test(typeof location === 'undefined' ? '' : location.search);
const heroAnimsHfUrl = RUN_OLD ? heroAnimsHfChargeUrl : heroAnimsHfNewUrl;
/** Higgsfield 동작별 원본 이동 속도 (m/s, 변환 보고값) */
// 달리기는 모든 방향을 같은 달리기(Run_02, 예전 Rifle_Charge)로 (다리만 진행 방향으로 돌림 · 뒤는 거꾸로) → 방향이 바뀌어도 한 가지 달리기
const HF_CLIP_SPEED: Record<string, number> = {
  ...(RUN_OLD ? { run2: 6.08, runFire: 6.08, fl: 6.08, fr: 6.08, l: 6.08, r: 6.08 } : { run2: 3.8, runFire: 3.8, fl: 3.8, fr: 3.8, l: 3.8, r: 3.8 }), b: 2.95, bRun: 2.95, bl: 2.95, br: 2.95, walkFire2: 1.05, walkBack: 1.21,
};
const HF_ANIM = typeof location === 'undefined' || new URLSearchParams(location.search).get('anim') !== 'old';
import bossAnimsUrl from '../assets/models/boss-anims.glb?url';
import bossSwipeHfUrl from '../assets/models/boss-swipe-hf.glb?url';
import polyUrl from '../assets/models/polyart-zombies.glb?url';
import { retargetClips } from './Retarget';
import { BossType, EnemyKind } from '../config/GameConfig';
import { clamp, wrapAngle } from '../core/random';
import { BOSS_TYPES, ELITE_CONFIG } from './EnemyData';
import { Zombie, ZombieState } from './Zombie';
import { J, MEN_RAG, Ragdoll, ZOMBIE_RAG } from './Ragdoll';
/** 렉돌 개선 이전: ?rag=old */
const RAG_OLD = typeof location !== 'undefined' && /[?&]rag=old\b/.test(location.search);

/** Polyart 좀비 10종 사용 (false 면 예전 Quaternius · Animated Men 좀비) */
const POLY_ZOMBIES = true;
/** 모델로 그리는 종류 */
const MODELED: ReadonlySet<EnemyKind> = new Set<EnemyKind>(['walker', 'runner', 'spitter', 'exploder', 'tank', 'boss']);
/** 보스 모델 크기 (예전 절차적 보스 키에 맞춤: HEIGHT × scale × 이 값) */
const BOSS_SIZE = 0.85;
/** 보스 한 번 동작: 타격(손이 닿는) 순간의 동작 시각 (초) */
const BOSS_HIT: Record<string, number> = { BossSwipe: 1.0, BossScream: 1.1, BossGrab: 0.9, BossSwipeHF: 1.3 };
/**
 * 4차 보스 에셋 끼워넣기 칸: src/assets/models/boss4/ 에 파일이 있으면 자동으로 쓰고, 없으면 임시(기존 보스 동작 · 색 · 체형)로.
 * - anims.glb : 보스 뼈대로 옮긴 새 동작 (scripts/convert-boss4-anims.mjs 로 만듦). 동작 이름은 BOSS4_CLIPS, 타격 시각은 파일 안 hits
 * - brute.glb · reaper.glb · plague.glb : 유형별 모델 (Mixamo 뼈 이름 스킨 메시). 기존 보스 동작을 이 뼈대로 옮겨 씀
 */
const BOSS4 = import.meta.glob('../assets/models/boss4/*.glb', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const boss4Url = (name: string): string | undefined => Object.entries(BOSS4).find(([k]) => k.endsWith(`/${name}.glb`))?.[1];
/** 새 동작 이름 (anims.glb 안) — 있으면 임시 동작 대신 씀 */
export const BOSS4_CLIPS = ['BossSlam', 'BossChargePrep', 'BossChargeRecover', 'BossRoar', 'ReaperSlash1', 'ReaperSlash2', 'ReaperSlash3', 'ReaperLeapPrep', 'ReaperLeap', 'ReaperLand', 'PlagueSpit', 'PlaguePool'] as const;
/**
 * 보스 할퀴기(근접 패턴)에 새 동작(Mixamo 'Mutant Swiping', 왼팔 크게 할퀴기)을 쓸지. 시험 단계.
 * 주소 뒤에 ?bossswipe=old 를 붙이면 예전 동작. 일반 좀비 10종은 언제나 예전 동작 그대로
 */
const BOSS_SWIPE_HF = typeof location === 'undefined' || !/[?&]bossswipe=old\b/.test(location.search);

/** 정점 영역 (색을 바꾸는 단위) */
const enum R { Skin = 0, Shirt = 1, Pants = 2, Fixed = 3, Inner = 4 }

/** 사람 키 (모델은 키 1 로 저장) */
const HEIGHT = 1.75;
/** 키 1 일 때 동작 1배속의 이동 속도 (m/s, 발 궤적으로 잰 값) */
const NATURAL: Record<string, number> = { ZombieWalk: 0.272, ZombieRun: 1.526, Man_Walk: 0.856, Man_Run: 1.311, BossWalk: 0.117, BossRun: 1.06 };

interface Template {
  root: THREE.Object3D;
  clips: Map<string, THREE.AnimationClip>;
  /** 정점별 영역 */
  regions: Uint8Array;
  /** 고정 영역 정점의 원래 색 (rgb) */
  fixed: Float32Array;
  /** 모델 원래 옷 색 (피부 · 상의 · 바지, sRGB hex) */
  colors?: { skin: number; shirt: number; pants: number };
  /** 셰이더 디테일 (때 · 피 · 가장자리 빛, 그래픽 개편) */
  detail?: DetailOptions;
  /** 정점별 명암 (텍스처에서 구운 정점 색 ÷ 영역 평균, 피부 · 옷 · 바지 색에 곱함). 있으면 매끈한 음영 · 굵기 조정 안 함 */
  shade?: Float32Array;
}

interface Inst {
  zid: number;
  men: boolean;
  boss: boolean;
  /** Polyart 좀비 (텍스처, 보스 동작을 옮긴 것) */
  poly: boolean;
  /** 동작 속도 비 (보스 동작 기준 걸음 폭) */
  speedK: number;
  /** 텍스처 재질 색 (엘리트는 금빛) */
  tint: THREE.Color;
  /** 보스: 텍스처 재질 (피격 섬광 · 사망 어둡게는 재질 색으로) */
  mat: THREE.MeshStandardMaterial | null;
  /** 한 번 동작이 시작된 특수 행동 시각 (같은 행동이 다시 시작되면 처음부터) */
  onceT: number;
  holder: THREE.Group;
  pivot: THREE.Group;
  mesh: THREE.SkinnedMesh;
  mixer: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  cur: THREE.AnimationAction | null;
  curName: string;
  tpl: Template;
  colors: THREE.BufferAttribute;
  /** 지금 칠해진 상태 (같으면 색 버퍼를 다시 쓰지 않음) */
  paintKey: string;
  skin: THREE.Color;
  shirt: THREE.Color;
  pants: THREE.Color;
  hit: number;
  spine: THREE.Object3D | null;
  neck: THREE.Object3D | null;
  extras: THREE.Mesh[];
  /** 사망 시 래그돌 (뼈를 못 찾으면 null → 기존 넘어짐) · 지금 래그돌 중인지 */
  rag: Ragdoll | null;
  ragOn: boolean;
  /** 래그돌이 바꾼 뼈를 재사용 전에 되돌릴 원래 자세 */
  rest: { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion }[];
  extraMat: THREE.MeshBasicMaterial | null;
  bellyMat: THREE.MeshStandardMaterial | null;
}

export class ZombieModels {
  ready = false;
  failed = false;
  /** 래그돌 점을 장애물 밖으로 밀어냄 (y: 점 높이) */
  collide: ((p: { x: number; z: number }, r: number, y: number) => void) | null = null;
  /** 끄면 모든 좀비를 이전(절차적) 모델로 그린다 */
  enabled = true;
  private zombie: Template | null = null;
  private bossTpl: Template | null = null;
  /** 셰이더 디테일 (때 · 피 · 가장자리 빛). 끄면 이후 새로 만드는 개체부터 적용 */
  detailOn = true;
  /** 유형별 보스 모델 (boss4/<유형>.glb 가 있을 때만) */
  private bossTypeTpl: Partial<Record<BossType, Template>> = {};
  private bossTypePool: Partial<Record<BossType, Inst[]>> = {};
  /** 불러온 4차 보스 에셋 (테스트 · 디버그) */
  boss4Loaded: { clips: string[]; models: BossType[] } = { clips: [], models: [] };
  /** Polyart 좀비 10종 · 각 뼈대의 걸음 폭 비 */
  private polyTpls: Template[] = [];
  private polyK: number[] = [];
  /** 주인공 (캐주얼 남자 모델, Animated Men 과 같은 뼈 이름) · 그 뼈대로 옮긴 소총 동작 */
  heroTpl: Template | null = null;
  heroClips: THREE.AnimationClip[] = [];
  private men: Template[] = [];
  /** 총 5종 모델 (gun_<id> 메시) */
  private guns: THREE.Object3D | null = null;
  /** 주인공 소총 동작 (Mixamo → 주인공 뼈대로 옮긴 것) */
  playerClips: THREE.AnimationClip[] = [];
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 });
  private readonly sphere = new THREE.SphereGeometry(1, 12, 9);
  readonly live = new Map<number, Inst>();
  private readonly pool: { zombie: Inst[]; men: Inst[][]; boss: Inst[]; poly: Inst[][] } = { zombie: [], men: [[], [], []], boss: [], poly: [] };
  private readonly frustum = new THREE.Frustum();
  private readonly projScreen = new THREE.Matrix4();
  private readonly bound = new THREE.Sphere();
  private readonly v = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly white = new THREE.Color(1, 1, 1);
  private readonly gold = new THREE.Color(ELITE_CONFIG.color);
  private readonly tmp = new THREE.Color();
  private clock = 0;
  /** 이번 프레임에 화면 밖이라 건너뛴 수 (디버그) */
  culled = 0;

  constructor(private readonly scene: THREE.Scene) {}

  /** 모델 파일 읽기. 실패하면 기존 절차적 좀비로 계속 (failed = true) */
  async load(): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const [zg, mg, gg, pa] = await Promise.all([zombieUrl, menUrl, gunsUrl, playerAnimsUrl].map(async (u) => loader.parseAsync(await readBinary(u), '')));
      this.guns = gg.scene;
      this.playerClips = pa.animations;
      this.zombie = buildZombieTemplate(zg);
      this.men = buildMenTemplates(mg);
      // 5차 장비 3D 모델 (없거나 실패하면 예전 부품)
      await loadGearModels(loader, readBinary);
      // 주인공 모델: 못 읽으면 예전 주인공(Animated Men)으로
      try {
        const [hg, ha] = await Promise.all([heroUrl, heroAnimsUrl].map(async (u) => loader.parseAsync(await readBinary(u), '')));
        this.heroTpl = mergeTemplate(hg.scene, new Map());
        this.heroClips = ha.animations;
        if (HF_ANIM) {
          try {
            const hf = await loader.parseAsync(await readBinary(heroAnimsHfUrl), '');
            for (const c of hf.animations) (c as THREE.AnimationClip & { speed?: number }).speed = HF_CLIP_SPEED[c.name];
            // 같은 이름 동작: Higgsfield 동작이 가진 뼈(다리 · 골반)만 바꾸고 나머지(상체)는 기존 동작 그대로
            const hfBones = new Map(hf.animations.map((c) => [c.name, new Set(c.tracks.map((t) => t.name.slice(0, t.name.lastIndexOf('.'))))]));
            const strip = (c: THREE.AnimationClip): THREE.AnimationClip | null => {
              const bones = hfBones.get(c.name);
              if (!bones) return c;
              const rest = c.tracks.filter((t) => !bones.has(t.name.slice(0, t.name.lastIndexOf('.'))));
              return rest.length ? new THREE.AnimationClip(c.name, c.duration, rest) : null;
            };
            this.heroClips = [...this.heroClips.map(strip).filter((c): c is THREE.AnimationClip => !!c), ...hf.animations];
          } catch (err) { console.warn('Higgsfield 동작을 불러오지 못해 기존 동작을 씁니다:', err); }
        }
        if (ANIM6) {
          try {
            const mx = await loader.parseAsync(await readBinary(heroAnimsMx6Url), '');
            this.heroClips = [...this.heroClips, ...mx.animations];
          } catch (err) { console.warn('8 방향 동작을 불러오지 못해 기존 동작을 씁니다:', err); }
        }
      } catch (err) {
        console.warn('주인공 모델을 불러오지 못해 예전 모델로 표시합니다:', err);
      }
      // 보스는 따로: 못 읽으면 보스만 기존 절차적 모델
      try {
        const [bg, ba] = await Promise.all([bossUrl, bossAnimsUrl].map(async (u) => loader.parseAsync(await readBinary(u), '')));
        this.bossTpl = buildBossTemplate(bg, ba.animations);
      } catch (err) {
        console.warn('보스 모델을 불러오지 못해 기본 모델로 표시합니다:', err);
      }
      // 일반 좀비 새 모델: 못 읽으면 예전 모델(Quaternius · Animated Men)로
      if (POLY_ZOMBIES && this.bossTpl) {
        try {
          const pg = await loader.parseAsync(await readBinary(polyUrl), '');
          const src = cloneSkinned(this.bossTpl.root);
          for (const tpl of buildPolyTemplates(pg)) {
            const r = retargetClips(src, [...this.bossTpl.clips.values()], tpl.root);
            tpl.clips = new Map(r.clips.map((c) => [c.name, c]));
            this.polyTpls.push(tpl);
            this.polyK.push(r.hipRatio);
          }
          this.pool.poly = this.polyTpls.map(() => []);
        } catch (err) {
          console.warn('새 좀비 모델을 불러오지 못해 예전 모델로 표시합니다:', err);
          this.polyTpls = [];
        }
      }
      // 보스 전용 새 할퀴기 (일반 좀비에 동작을 나눠 준 뒤에 붙임 → 일반 좀비는 영향 없음). 못 읽으면 예전 할퀴기
      if (this.bossTpl && BOSS_SWIPE_HF) {
        try {
          const hf = await loader.parseAsync(await readBinary(bossSwipeHfUrl), '');
          const clip = hf.animations.find((c) => c.name === 'BossSwipeHF');
          if (clip) this.bossTpl.clips.set('BossSwipeHF', clip);
        } catch (err) {
          console.warn('보스 새 할퀴기 동작을 불러오지 못해 예전 동작을 씁니다:', err);
        }
      }
      if (this.bossTpl) await this.loadBoss4(loader, readBinary);
      this.ready = true;
    } catch (err) {
      console.warn('좀비 모델을 불러오지 못해 기본 모델로 표시합니다:', err);
      this.failed = true;
    }
  }

  /** 4차 보스 에셋 (있을 때만). 하나가 실패해도 나머지 · 임시 구현은 그대로 */
  private async loadBoss4(loader: GLTFLoader, read: (u: string) => Promise<ArrayBuffer>): Promise<void> {
    const tpl = this.bossTpl!;
    const au = boss4Url('anims');
    if (au) {
      try {
        const g = await loader.parseAsync(await read(au), '');
        const hits = (g.scene.userData?.hits ?? {}) as Record<string, number>;
        for (const c of g.animations) {
          if (!(BOSS4_CLIPS as readonly string[]).includes(c.name)) continue;
          tpl.clips.set(c.name, c);
          if (typeof hits[c.name] === 'number') BOSS_HIT[c.name] = hits[c.name];
          this.boss4Loaded.clips.push(c.name);
        }
      } catch (err) { console.warn('4차 보스 동작을 불러오지 못해 임시 동작을 씁니다:', err); }
    }
    for (const type of ['brute', 'reaper', 'plague'] as BossType[]) {
      const u = boss4Url(type);
      if (!u) continue;
      try {
        const g = await loader.parseAsync(await read(u), '');
        const t = buildBossTemplate(g, []);
        const r = retargetClips(cloneSkinned(tpl.root), [...tpl.clips.values()], t.root);
        t.clips = new Map(r.clips.map((c) => [c.name, c]));
        this.bossTypeTpl[type] = t;
        this.bossTypePool[type] = [];
        this.boss4Loaded.models.push(type);
      } catch (err) { console.warn(`4차 보스 모델(${type})을 불러오지 못해 임시 모델을 씁니다:`, err); }
    }
  }

  /** 이 좀비를 모델로 그리는지 (아니면 ZombieRenderer 가 몸을 그린다) */
  handles(z: Zombie): boolean {
    return this.enabled && this.ready && MODELED.has(z.stats.kind) && (z.stats.kind !== 'boss' || this.bossTpl !== null);
  }

  update(dt: number, zombies: readonly Zombie[], alpha: number, camera: THREE.Camera): void {
    if (!this.ready) return;
    if (!this.enabled) { if (this.live.size) { for (const inst of this.live.values()) this.release(inst); this.live.clear(); } return; }
    this.clock += dt;
    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    this.culled = 0;
    const seen = new Set<number>();
    for (const z of zombies) {
      if (!this.handles(z) || z.exploded) continue;
      seen.add(z.id);
      let inst = this.live.get(z.id);
      if (!inst) { inst = this.acquire(z); this.live.set(z.id, inst); }
      const sc = z.stats.appearance.scale * (z.stats.kind === 'boss' ? 1.4 : 1);
      this.bound.center.set(z.position.x, 0.9 * sc, z.position.z);
      this.bound.radius = 1.6 * sc + 1.2;
      const visible = this.frustum.intersectsSphere(this.bound);
      inst.holder.visible = visible;
      for (const e of inst.extras) e.visible = visible;
      if (!visible) { this.culled++; continue; }
      this.animate(inst, z, dt, alpha);
    }
    for (const [id, inst] of this.live) if (!seen.has(id)) { this.release(inst); this.live.delete(id); }
  }

  get count(): number { return this.live.size; }

  /** 총 모델 (gun_ar12 등 이름의 메시) — 주인공 총용 */
  gunMesh(id: string): THREE.Mesh | null { return (this.guns?.getObjectByName(`gun_${id}`) as THREE.Mesh | undefined) ?? null; }

  /** 사람 모델 템플릿 (0 캐주얼 · 1 긴소매 · 2 정장) — 주인공 모델용 */
  menTemplate(i: number): Template | null { return this.ready ? this.men[i] ?? null : null; }

  dispose(): void {
    for (const inst of this.live.values()) this.release(inst);
    this.live.clear();
    for (const list of [this.pool.zombie, ...this.pool.men, this.pool.boss, ...Object.values(this.bossTypePool)]) for (const i of list ?? []) disposeInst(this.scene, i);
    this.material.dispose();
    this.sphere.dispose();
  }

  // ── 인스턴스 (좀비가 사라지면 풀로 돌려 다시 씀)

  private acquire(z: Zombie): Inst {
    const boss = z.stats.kind === 'boss';
    const poly = !boss && this.polyTpls.length > 0;
    const men = !poly && z.stats.kind === 'runner';
    const outfit = Math.floor(z.variant * 97) % 3;
    const pi = Math.floor(z.variant * 997) % Math.max(1, this.polyTpls.length);
    const btype = boss ? z.stats.boss?.type : undefined;
    const bTpl = (btype && this.bossTypeTpl[btype]) || this.bossTpl!;
    const list = boss ? (btype && this.bossTypePool[btype]) || this.pool.boss : poly ? this.pool.poly[pi] : men ? this.pool.men[outfit] : this.pool.zombie;
    const inst = list.pop() ?? (boss ? this.createBoss(bTpl) : poly ? this.createTextured(this.polyTpls[pi], false, this.polyK[pi]) : this.create(men ? this.men[outfit] : this.zombie!, men));
    inst.onceT = -1;
    inst.zid = z.id;
    inst.holder.visible = true;
    inst.paintKey = '';
    inst.hit = 0;
    inst.cur = null;
    inst.curName = '';
    inst.mixer.stopAllAction();
    if (inst.ragOn) {
      for (const b of inst.rest) { b.o.position.copy(b.p); b.o.quaternion.copy(b.q); }
      inst.ragOn = false;
    }
    inst.pivot.rotation.set(0, 0, 0);
    inst.pivot.position.set(0, 0, 0);
    // 옷 · 피부색 (종류별 팔레트에서 좀비마다 고정 선택)
    const ap = z.stats.appearance;
    const pick = (list: number[], salt: number) => list[Math.floor(((z.variant * 9973 + salt) % 1) * list.length) % list.length];
    inst.skin.set(pick(ap.skin, 0.13));
    inst.shirt.set(pick(ap.shirts, 0.41));
    inst.pants.set(pick(ap.pants, 0.77));
    if (men) {
      // 감염자: 사람 모델 피부를 창백한 녹회색으로, 옷은 때 묻은 색으로
      inst.skin.lerp(this.tmp.set(0x8a9a80), 0.55);
    }
    if (z.stats.elite) inst.shirt.lerp(this.gold, 0.45);
    inst.tint.set(1, 1, 1);
    // 보스 유형 구분 (임시: 같은 보스 모델에 색만 다르게 — BRUTE 원색 · REAPER 보랏빛 · PLAGUE 녹색)
    if (boss && z.stats.boss && inst.tpl === this.bossTpl) inst.tint.set(BOSS_TYPES[z.stats.boss.type].tint);
    if (z.stats.elite) inst.tint.lerp(this.gold, 0.4);
    this.setupExtras(inst, z);
    this.scene.add(inst.holder);
    return inst;
  }

  private release(inst: Inst): void {
    inst.mixer.stopAllAction();
    this.scene.remove(inst.holder);
    for (const e of inst.extras) this.scene.remove(e);
    inst.extras.length = 0;
    const bt = inst.boss ? (Object.keys(this.bossTypeTpl) as BossType[]).find((k) => this.bossTypeTpl[k] === inst.tpl) : undefined;
    const list = inst.boss ? (bt ? this.bossTypePool[bt]! : this.pool.boss) : inst.poly ? this.pool.poly[this.polyTpls.indexOf(inst.tpl)] : inst.men ? this.pool.men[this.men.indexOf(inst.tpl)] : this.pool.zombie;
    list.push(inst);
  }

  private create(tpl: Template, men: boolean): Inst {
    const root = cloneSkinned(tpl.root);
    let mesh!: THREE.SkinnedMesh;
    root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
    // 위치 · 뼈 등 공통 속성은 공유하고, 색만 좀비마다 따로
    const g = new THREE.BufferGeometry();
    const src = mesh.geometry;
    for (const [name, attr] of Object.entries(src.attributes)) g.setAttribute(name, attr);
    if (src.index) g.setIndex(src.index);
    const colors = new THREE.BufferAttribute(new Float32Array(src.attributes.position.count * 3), 3);
    colors.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('color', colors);
    g.boundingSphere = src.boundingSphere?.clone() ?? null;
    mesh.geometry = g;
    mesh.material = this.material;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // 화면 밖 판정은 좀비 위치로 직접 한다
    const pivot = new THREE.Group();
    pivot.add(root);
    const holder = new THREE.Group();
    holder.name = men ? 'zombie-model-men' : 'zombie-model';
    holder.add(pivot);
    const mixer = new THREE.AnimationMixer(root);
    const actions = new Map<string, THREE.AnimationAction>();
    for (const [name, clip] of tpl.clips) actions.set(name, mixer.clipAction(clip));
    const rest: Inst['rest'] = [];
    root.traverse((o) => { if ((o as THREE.Bone).isBone) rest.push({ o, p: o.position.clone(), q: o.quaternion.clone() }); });
    return {
      rag: Ragdoll.create(root, men ? MEN_RAG : ZOMBIE_RAG), ragOn: false, rest,
      zid: -1, men, boss: false, poly: false, speedK: 1, tint: new THREE.Color(1, 1, 1), mat: null, onceT: -1, holder, pivot, mesh, mixer, actions, cur: null, curName: '', tpl, colors, paintKey: '',
      skin: new THREE.Color(), shirt: new THREE.Color(), pants: new THREE.Color(), hit: 0,
      spine: root.getObjectByName(men ? 'Abdomen' : 'Spine1') ?? null,
      neck: root.getObjectByName('Neck') ?? null,
      extras: [], extraMat: null, bellyMat: null,
    };
  }

  /** 보스: 텍스처 모델 하나 (재질은 인스턴스마다 복제해 섬광 · 어둡게) */
  private createBoss(tpl: Template): Inst {
    return this.createTextured(tpl, true, 1);
  }

  /** 텍스처 모델 (보스 · Polyart 좀비): 재질은 인스턴스마다 복제해 섬광 · 어둡게 */
  private createTextured(tpl: Template, boss: boolean, speedK: number): Inst {
    const root = cloneSkinned(tpl.root);
    // 몸 + 머리카락 · 모자 조각 (모두 같은 재질 하나)
    const meshes: THREE.SkinnedMesh[] = [];
    root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh); });
    const mesh = meshes[0];
    const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
    if (tpl.detail && this.detailOn) applyCharacterDetail(mat, { ...tpl.detail, seed: Math.random() });
    for (const m of meshes) {
      m.material = mat;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
    }
    const pivot = new THREE.Group();
    pivot.add(root);
    const holder = new THREE.Group();
    holder.name = boss ? 'zombie-model-boss' : 'zombie-model-poly';
    holder.add(pivot);
    const mixer = new THREE.AnimationMixer(root);
    const actions = new Map<string, THREE.AnimationAction>();
    for (const [name, clip] of tpl.clips) actions.set(name, mixer.clipAction(clip));
    const rest: Inst['rest'] = [];
    root.traverse((o) => { if ((o as THREE.Bone).isBone) rest.push({ o, p: o.position.clone(), q: o.quaternion.clone() }); });
    return {
      rag: Ragdoll.create(root, ZOMBIE_RAG), ragOn: false, rest,
      zid: -1, men: false, boss, poly: !boss, speedK, tint: new THREE.Color(1, 1, 1), mat, onceT: -1, holder, pivot, mesh, mixer, actions, cur: null, curName: '', tpl,
      colors: new THREE.BufferAttribute(new Float32Array(0), 3), paintKey: '',
      skin: new THREE.Color(), shirt: new THREE.Color(), pants: new THREE.Color(), hit: 0,
      spine: root.getObjectByName('Spine1') ?? root.getObjectByName('Spine2') ?? null, neck: root.getObjectByName('Neck') ?? null,
      extras: [], extraMat: null, bellyMat: null,
    };
  }

  /** 특수 좀비 표시: 스피터 독 주머니 · 폭발 좀비 부푼 배와 고름 · 탱커 배 */
  private setupExtras(inst: Inst, z: Zombie): void {
    const ap = z.stats.appearance;
    const kind = z.stats.kind;
    if (kind !== 'spitter' && kind !== 'exploder' && kind !== 'tank') return;
    if (ap.glow !== undefined) {
      inst.extraMat ??= new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
      const n = kind === 'spitter' ? 2 : kind === 'exploder' ? 3 : 0;
      for (let i = 0; i < n; i++) { const m = new THREE.Mesh(this.sphere, inst.extraMat); m.name = 'zombie-glow'; inst.extras.push(m); }
    }
    if (kind === 'exploder' || kind === 'tank') {
      inst.bellyMat ??= new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
      const b = new THREE.Mesh(this.sphere, inst.bellyMat);
      b.name = 'zombie-belly';
      b.castShadow = true;
      inst.extras.unshift(b);
    }
    for (const e of inst.extras) this.scene.add(e);
  }

  // ── 매 프레임

  private animate(inst: Inst, z: Zombie, dt: number, alpha: number): void {
    const s = z.stats;
    const ap = s.appearance;
    const H = HEIGHT * ap.scale * (inst.boss ? BOSS_SIZE : 1);
    if (!z.alive && inst.rag) { this.ragdoll(inst, inst.rag, z, dt, H); return; }
    const pos = this.v.lerpVectors(z.prevPosition, z.position, alpha);
    const yaw = z.prevYaw + wrapAngle(z.yaw - z.prevYaw) * alpha;
    // 도약 중 공중 높이 (REAPER)
    inst.holder.position.set(pos.x, z.airY, pos.z);
    inst.holder.rotation.set(0, yaw, 0);
    const wide = s.kind === 'tank' ? 1.3 : s.kind === 'exploder' ? 1.12 : s.kind === 'runner' ? 0.94 : 1;
    // 보스 유형 체형 (임시 구분: REAPER 마르고 큼 · PLAGUE 넓고 낮음)
    const shape = inst.boss && s.boss && inst.tpl === this.bossTpl ? BOSS_TYPES[s.boss.type].shape : null;
    if (shape) inst.holder.scale.set(H * shape[0], H * shape[1], H * shape[0]);
    else inst.holder.scale.set(H * wide, H, H * wide);

    // 동작 고르기
    const special = z.state === ZombieState.Special;
    let name: string; let ts = 1; let fade = 0.22;
    const moving = z.state === ZombieState.Chase || (special && z.moveSpeed > 0.3) || z.state === ZombieState.Hit;
    const speed = Math.max(0.01, z.moveSpeed);
    if (inst.boss) {
      [name, ts, fade] = this.bossClip(inst, z, H, moving, speed);
    } else if (inst.poly) {
      [name, ts, fade] = this.polyClip(inst, z, H, moving, speed);
    } else if (!z.alive) {
      name = inst.men ? 'Man_Death' : inst.curName || 'ZombieIdle';
      ts = 1.5;
      fade = 0.12;
    } else if (z.state === ZombieState.Spawn) {
      name = inst.men ? 'Man_Idle' : 'ZombieBite';
      ts = 1.6;
    } else if (z.state === ZombieState.Attack) {
      if (inst.men) { name = 'Man_Punch'; ts = 0.92 / Math.max(0.3, s.attackDuration); }
      else { name = 'ZombieBite'; ts = 2.4 / Math.max(0.5, s.attackDuration); }
      fade = 0.12;
    } else if (special && z.special === 'dashPrep') {
      name = 'Man_Idle'; ts = 2;
    } else if (special && z.special === 'spit') {
      name = 'ZombieBite'; ts = 2.2;
    } else if (special && z.special === 'prime') {
      name = 'ZombieIdle'; ts = 3;
    } else if (moving && speed > 0.25) {
      // 지금 속도에 가장 자연스러운 걸음 (재생 배속이 1 에 가까운 쪽)
      const walk = inst.men ? 'Man_Walk' : 'ZombieWalk';
      const run = inst.men ? 'Man_Run' : 'ZombieRun';
      const tw = speed / (NATURAL[walk] * H);
      const tr = speed / (NATURAL[run] * H);
      if (Math.abs(Math.log(tw)) < Math.abs(Math.log(tr))) { name = walk; ts = tw; } else { name = run; ts = tr; }
      ts = clamp(ts, 0.35, 2.6);
    } else {
      name = inst.men ? 'Man_Idle' : 'ZombieIdle';
    }
    this.play(inst, name, ts, fade, z);

    // 피격 · 생성 · 사망 자세
    inst.hit = Math.max(inst.hit * Math.exp(-10 * dt), z.hitKick > 0 ? Math.min(1, z.hitKick) : 0);
    let rise = 0;
    if (z.state === ZombieState.Spawn) rise = (1 - easeOut(clamp(z.stateTime / s.spawnTime, 0, 1))) * 1.7 * ap.scale;
    let fall = 0; let sink = 0;
    if (!z.alive) {
      if (!inst.men) fall = easeOutBounce(clamp(z.deadTime / 0.7, 0, 1));
      if (z.sinking) sink = clamp((z.deadTime - s.corpseTime) / 1.2, 0, 1) * 0.6;
    }
    let jitter = 0;
    if (special && z.special === 'prime') jitter = Math.sin(this.clock * 60 + z.variant * 9) * 0.03 * clamp(z.specialTime / (s.explode?.primeTime ?? 1), 0, 1);
    inst.pivot.rotation.set(-fall * (Math.PI / 2 - 0.12) - inst.hit * 0.22, 0, jitter * 4);
    inst.pivot.position.set(0, (-rise - sink) / H + fall * 0.05, 0);

    inst.mixer.update(dt);
    inst.holder.updateMatrixWorld(true);
    this.paint(inst, z);
    this.placeExtras(inst, z, H);
  }

  /** 사망: 마지막 자세에서 래그돌로 넘어진다 (맞은 방향으로 밀리고 바닥에서 멈춤) */
  private ragdoll(inst: Inst, rag: Ragdoll, z: Zombie, dt: number, H: number): void {
    if (!inst.ragOn) {
      inst.holder.updateMatrixWorld(true);
      const yaw = inst.holder.rotation.y;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      let dx = z.lastHit.x, dz = z.lastHit.z;
      const dl = Math.hypot(dx, dz);
      if (dl < 1e-3) { dx = -fx; dz = -fz; } else { dx /= dl; dz /= dl; }
      const speed = 2 + Math.min(z.lastHit.force, 10) * 0.32;
      // 총으로 처치: 마지막 탄(산탄은 합침) 피해만큼 윗몸이 맞은 방향으로 더 밀림 — 소총 ≈ +1.7, 샷건 · 저격 최대 +2.6 m/s.
      // 무거운 적(넉백 저항 · 보스)은 덜 밀림
      const resist = Math.min(1, Math.max(0, z.stats.knockbackResistance ?? 0));
      const shove = z.lastHit.gun > 0 ? Math.min(2.6, 0.6 + z.lastHit.gun * 0.042) * (1 - resist * 0.75) * (z.stats.boss ? 0.3 : 1) : 0;
      const seed = z.variant * 78.233;
      rag.start((j, out) => {
        const w = j === J.Top ? 1.2 : j <= J.RHa ? (j === J.Hips ? 0.5 : 1) : j === J.LHip || j === J.RHip ? 0.4 : j === J.LKn || j === J.RKn ? 0.15 : 0;
        const rnd = (k: number) => ((Math.sin(j * 12.9898 + k * 4.1 + seed) * 43758.5453) % 1);
        out.set(dx * speed * w + rnd(1) * 0.6 * w, (j <= J.RHa && j !== J.Hips ? 0.7 : 0.2) * w, dz * speed * w + rnd(2) * 0.6 * w);
        // 총알 무게감: 가슴 · 머리 쪽이 가장 세게, 엉덩이는 절반, 다리는 끌려감 + 살짝 들림
        const sw = j === J.Top || j === J.Neck || j === J.Chest ? 1 : j <= J.RHa ? (j === J.Hips ? 0.55 : 0.8) : j === J.LHip || j === J.RHip ? 0.45 : 0.1;
        out.x += dx * shove * sw; out.z += dz * shove * sw; out.y += shove * 0.18 * sw;
        // 달리던 힘: 앞으로 쏠림
        const run = Math.min(z.moveSpeed, 5) * 0.3 * (w > 0 ? 1 : 0);
        out.set(out.x + fx * run, out.y, out.z + fz * run);
        if (RAG_OLD) return out;
        // 렉돌 개선: 맞은 순간 무릎이 꺾이며 주저앉고(무릎은 맞은 반대쪽 · 아래로, 엉덩이는 아래로),
        // 가슴 · 머리는 더 세게 젖혀지고(머리 채찍), 손은 몸보다 늦게 따라와 팔이 앞으로 휘날림. 어깨는 반대로 밀려 몸이 돌아감
        const hard = Math.min(1, (speed - 2) / 3 + shove / 2.6);
        if (j === J.LKn || j === J.RKn) { out.x -= dx * (0.7 + hard * 0.5); out.z -= dz * (0.7 + hard * 0.5); out.y -= 0.9; }
        else if (j === J.Hips || j === J.LHip || j === J.RHip) out.y -= 0.9 + hard * 0.4;
        else if (j === J.Top) { out.x += dx * (0.6 + hard); out.z += dz * (0.6 + hard); out.y -= 0.2; }
        else if (j === J.Neck) { out.x += dx * (0.3 + hard * 0.5); out.z += dz * (0.3 + hard * 0.5); }
        else if (j === J.LHa || j === J.RHa) { out.x *= 0.55; out.z *= 0.55; out.y += 0.4; }
        else if (j === J.LEl || j === J.REl) { out.x *= 0.75; out.z *= 0.75; out.y += 0.2; }
        if (j === J.LSh || j === J.RSh || j === J.LEl || j === J.REl) {
          // 몸 돌아감: 어깨를 좌우 반대로 (좀비마다 방향 · 세기 다름)
          const tw = (0.6 + hard * 1.1) * (Math.sin(seed * 1.7) > 0 ? 1 : -1) * (j === J.LSh || j === J.LEl ? 1 : -1);
          out.x += -dz * tw; out.z += dx * tw;
        }
        return out;
      }, H);
      inst.ragOn = true;
    }
    rag.step(dt, this.collide ?? undefined);
    const sink = z.sinking ? clamp((z.deadTime - z.stats.corpseTime) / 1.2, 0, 1) * 0.6 : 0;
    rag.apply(sink);
    this.paint(inst, z);
    this.placeExtras(inst, z, H);
  }

  /** 보스 동작 고르기 → [동작, 배속, 섞는 시간] */
  private bossClip(inst: Inst, z: Zombie, H: number, moving: boolean, speed: number): [string, number, number] {
    const b = z.stats.boss;
    // 한 번 동작은 타격 순간이 공격 판정 시각(준비 시간, 2페이즈 단축 포함)에 맞게 배속
    const hitAt = (clip: string, windup: number): number => clamp((BOSS_HIT[clip] ?? 1) / Math.max(0.2, windup), 0.5, 2.5);
    // 새 동작(4차 에셋)이 있으면 그것, 없으면 임시 동작
    const has = (n: string) => inst.actions.has(n);
    const once = (n: string, tmp: string, w: number, fade: number): [string, number, number] => has(n) ? [n, hitAt(n, w), fade] : [tmp, hitAt(tmp, w), fade];
    if (z.state === ZombieState.Spawn) return ['BossScream', clamp(2.8 / Math.max(0.5, z.stats.spawnTime), 0.8, 2), 0.2];
    if (z.state === ZombieState.Special && b) {
      const w = bossHitTime(z);
      const hf = inst.actions.has('BossSwipeHF');
      switch (z.special) {
        case 'melee': return hf ? ['BossSwipeHF', hitAt('BossSwipeHF', w), 0.15] : ['BossSwipe', hitAt('BossSwipe', w), 0.15];
        case 'slam': return once('BossSlam', 'BossScream', w, 0.15);
        case 'chargePrep': return once('BossChargePrep', 'BossGrab', w, 0.2);
        case 'roar': return has('BossRoar') ? ['BossRoar', clamp((this.clipLen(inst, 'BossRoar') || 2.8) / b.phase2.roarTime, 0.6, 2.2), 0.15] : ['BossScream', clamp(2.8 / b.phase2.roarTime, 1, 2.2), 0.15];
        case 'charge': return ['BossRun', clamp(b.chargeSpeed / (NATURAL.BossRun * H), 0.5, 2.8), 0.12];
        // REAPER: 왼쪽 할퀴기 → 반대쪽 할퀴기 → 앞으로 덮치는 강타 (임시: 기존 보스 동작 재사용)
        case 'slash1': return once('ReaperSlash1', 'BossSwipe', w, 0.12);
        case 'slash2': return has('ReaperSlash2') ? once('ReaperSlash2', 'BossSwipe', w, 0.12) : hf ? ['BossSwipeHF', hitAt('BossSwipeHF', w), 0.12] : ['BossSwipe', hitAt('BossSwipe', w), 0.12];
        case 'slash3': return once('ReaperSlash3', 'BossGrab', w, 0.12);
        case 'leapPrep': return has('ReaperLeapPrep') ? once('ReaperLeapPrep', 'BossGrab', w, 0.2) : ['BossGrab', clamp(0.55 / Math.max(0.3, w), 0.4, 1.2), 0.2];
        case 'leap': return has('ReaperLeap') ? ['ReaperLeap', clamp((this.clipLen(inst, 'ReaperLeap') || 0.75) / Math.max(0.3, b.reaper?.leapAir ?? 0.75), 0.5, 2.5), 0.1] : ['BossRun', 1.6, 0.1];
        // PLAGUE: 독 뱉기 · 장판 = 포효 동작 (임시)
        case 'spitPrep': return once('PlagueSpit', 'BossScream', w, 0.15);
        case 'poolPrep': return once('PlaguePool', 'BossScream', w, 0.15);
        case 'land': return has('ReaperLand') ? ['ReaperLand', 1, 0.1] : ['BossIdle', 0.6, 0.3];
        case 'recover': return z.special === 'recover' && b.type === 'brute' && has('BossChargeRecover') ? ['BossChargeRecover', 1, 0.2] : ['BossIdle', 0.6, 0.3];
      }
    }
    if (z.state === ZombieState.Attack) return ['BossSwipe', hitAt('BossSwipe', z.stats.attackWindup), 0.15];
    if (moving && speed > 0.25) {
      const tw = speed / (NATURAL.BossWalk * H);
      const tr = speed / (NATURAL.BossRun * H);
      return Math.abs(Math.log(tw)) < Math.abs(Math.log(tr)) ? ['BossWalk', clamp(tw, 0.35, 2.6), 0.3] : ['BossRun', clamp(tr, 0.35, 2.8), 0.3];
    }
    void inst;
    return ['BossIdle', 1, 0.3];
  }

  private clipLen(inst: Inst, name: string): number {
    return inst.actions.get(name)?.getClip().duration ?? 0;
  }

  /** Polyart 좀비 동작 고르기 (보스 동작을 옮긴 것) → [동작, 배속, 섞는 시간] */
  private polyClip(inst: Inst, z: Zombie, H: number, moving: boolean, speed: number): [string, number, number] {
    const s = z.stats;
    const special = z.state === ZombieState.Special;
    if (!z.alive) return [inst.curName || 'BossIdle', 1, 0.12];
    if (z.state === ZombieState.Spawn) return ['BossScream', clamp(2.8 / Math.max(0.5, s.spawnTime), 0.8, 2.5), 0.2];
    // 할퀴기: 손이 닿는 순간이 공격 판정 시각에 맞게
    if (z.state === ZombieState.Attack) return ['BossSwipe', clamp(BOSS_HIT.BossSwipe / Math.max(0.15, s.attackWindup), 0.6, 3), 0.12];
    if (special && z.special === 'dashPrep') return ['BossGrab', 2, 0.15];
    if (special && z.special === 'spit') return ['BossScream', 2.2, 0.15];
    if (special && z.special === 'prime') return ['BossIdle', 3, 0.2];
    if (moving && speed > 0.25) {
      const tw = speed / (NATURAL.BossWalk * inst.speedK * H);
      const tr = speed / (NATURAL.BossRun * inst.speedK * H);
      return Math.abs(Math.log(tw)) < Math.abs(Math.log(tr)) ? ['BossWalk', clamp(tw, 0.35, 2.6), 0.25] : ['BossRun', clamp(tr, 0.35, 2.8), 0.25];
    }
    return ['BossIdle', 1, 0.25];
  }

  private play(inst: Inst, name: string, ts: number, fade: number, z: Zombie): void {
    const next = inst.actions.get(name);
    if (!next) return;
    // 보스가 같은 공격을 연달아 하면 처음부터 다시
    // (일반 좀비는 공격 상태가 다시 시작될 때)
    const tKey = z.state === ZombieState.Special ? z.specialTime : !inst.boss && z.state === ZombieState.Attack ? z.stateTime : -1;
    if ((inst.boss || inst.poly) && name in BOSS_HIT && inst.curName === name && tKey >= 0 && tKey < inst.onceT) next.reset().play();
    if (inst.boss || inst.poly) inst.onceT = tKey;
    if (inst.curName !== name) {
      const once = name === 'Man_Death' || name in BOSS_HIT;
      next.reset();
      next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = once;
      // 같은 동작이라도 좀비마다 박자가 어긋나게
      if (!once && name !== 'Man_Punch' && name !== 'ZombieBite' && !inst.boss) next.time = (z.variant * 7.31 % 1) * next.getClip().duration;
      next.play();
      if (inst.cur) next.crossFadeFrom(inst.cur, inst.cur ? fade : 0, false);
      else next.setEffectiveWeight(1);
      inst.cur = next;
      inst.curName = name;
    }
    if (!z.alive && !inst.men && !inst.boss) { next.setEffectiveTimeScale(0.15); return; } // 쓰러지는 동안 자세 유지
    next.setEffectiveTimeScale(ts);
  }

  /** 정점 색: 피부 · 옷 · 바지 + 피격 섬광 · 사망 어둡게 */
  private paint(inst: Inst, z: Zombie): void {
    if (inst.mat) {
      // 보스: 재질 색으로 피격 섬광 · 2페이즈 붉은 기운 · 사망 어둡게
      const m = inst.mat;
      m.color.copy(inst.tint).multiplyScalar(z.alive ? 1 : 0.65);
      const rage = z.alive && z.phase === 2 ? 0.16 + 0.06 * Math.sin(this.clock * 6) : 0;
      // 약점 노출(공격 뒤 빈틈): 노란빛 맥동
      const weak = z.alive && z.exposed ? 0.22 + 0.1 * Math.sin(this.clock * 14) : 0;
      const fk = FX3_OLD ? 1 : 0.4; // 3단계: 맞을 때 하얗게 타는 섬광 → 짧고 옅은 따뜻한 밝아짐
      m.emissive.setRGB(z.flash * 0.7 * fk + rage + weak, z.flash * 0.55 * fk + rage * 0.15 + weak * 0.8, z.flash * 0.5 * fk);
      return;
    }
    const flash = Math.round(z.flash * 8) / 8;
    const key = `${flash}|${z.alive ? 1 : 0}`;
    if (key === inst.paintKey) return;
    inst.paintKey = key;
    const arr = inst.colors.array as Float32Array;
    const { regions, fixed } = inst.tpl;
    const dark = z.alive ? 1 : 0.7;
    const cols = [inst.skin, inst.shirt, inst.pants].map((c) => {
      const o = this.tmp.copy(c).multiplyScalar(dark);
      if (flash > 0) { if (FX3_OLD) o.lerp(this.white, flash * 0.6).multiplyScalar(1 + flash * 0.8); else o.lerp(HIT_WARM, flash * 0.14).multiplyScalar(1 + flash * 0.22); }
      return [o.r, o.g, o.b];
    });
    for (let i = 0, n = regions.length; i < n; i++) {
      const r = regions[i];
      if (r === R.Fixed) {
        let fr = fixed[i * 3], fg = fixed[i * 3 + 1], fb = fixed[i * 3 + 2];
        if (flash > 0) { const k = flash * (FX3_OLD ? 0.6 : 0.2); fr += (1 - fr) * k; fg += (0.85 - fg) * k; fb += (0.75 - fb) * k; }
        arr[i * 3] = fr * dark; arr[i * 3 + 1] = fg * dark; arr[i * 3 + 2] = fb * dark;
      } else {
        const c = cols[r];
        arr[i * 3] = c[0]; arr[i * 3 + 1] = c[1]; arr[i * 3 + 2] = c[2];
      }
    }
    inst.colors.needsUpdate = true;
  }

  /** 특수 부위를 뼈 위치에 맞춰 놓는다 */
  private placeExtras(inst: Inst, z: Zombie, H: number): void {
    if (!inst.extras.length) return;
    const kind = z.stats.kind;
    const ap = z.stats.appearance;
    this.fwd.set(0, 0, 1).applyQuaternion(inst.holder.quaternion);
    this.side.set(1, 0, 0).applyQuaternion(inst.holder.quaternion);
    // 쓰러진 몸에서는 부위 숨김 (몸과 따로 놀지 않게)
    const down = !z.alive && (inst.ragOn || (!inst.men && z.deadTime > 0.15));
    let gi = 0;
    for (const e of inst.extras) {
      e.visible = inst.holder.visible && !down;
      if (!e.visible) continue;
      if (e.name === 'zombie-belly') {
        const bone = inst.spine;
        if (!bone) { e.visible = false; continue; }
        bone.getWorldPosition(e.position);
        let k = kind === 'exploder' ? 0.135 : 0.105;
        if (kind === 'exploder') {
          const prime = z.state === ZombieState.Special ? clamp(z.specialTime / (z.stats.explode?.primeTime ?? 1), 0, 1) : 0;
          k *= 1 + Math.sin(this.clock * (3 + prime * 22) + z.variant * 6) * (0.04 + prime * 0.1) + prime * 0.22;
        }
        e.position.addScaledVector(this.fwd, (kind === 'exploder' ? 0.06 : 0.05) * H).y -= 0.07 * H;
        e.scale.setScalar(k * H);
        e.scale.y *= 0.92;
        inst.bellyMat!.color.copy(inst.skin).multiplyScalar(kind === 'exploder' ? 1.05 : 0.9);
        if (z.flash > 0) inst.bellyMat!.color.lerp(this.white, z.flash * (FX3_OLD ? 0.6 : 0.2));
        continue;
      }
      // 발광 부위
      const glow = ap.glow ?? 0xffffff;
      let pulse = 0.75 + 0.25 * Math.sin(this.clock * 3 + z.variant * 4);
      if (kind === 'exploder' && z.state === ZombieState.Special) {
        const prime = clamp(z.specialTime / (z.stats.explode?.primeTime ?? 1), 0, 1);
        pulse = 1 + prime * 2.2 * (0.5 + 0.5 * Math.sin(this.clock * (10 + prime * 30)));
      }
      if (kind === 'spitter' && z.special === 'spit') pulse = 1.6 + Math.sin(this.clock * 30) * 0.4;
      inst.extraMat!.color.set(glow).multiplyScalar(z.alive ? pulse : 0.15);
      if (kind === 'spitter') {
        // 목 양옆 독 주머니
        (inst.neck ?? inst.spine)!.getWorldPosition(e.position);
        e.position.addScaledVector(this.side, (gi === 0 ? 1 : -1) * 0.055 * H).addScaledVector(this.fwd, 0.02 * H).y -= 0.02 * H;
        e.scale.setScalar(0.035 * H);
      } else {
        // 배 위 고름 (부푼 배 표면)
        inst.spine!.getWorldPosition(e.position);
        const a = (gi - 1) * 0.7;
        e.position.addScaledVector(this.fwd, 0.19 * H * Math.cos(a)).addScaledVector(this.side, 0.1 * H * Math.sin(a)).y += (-0.05 + (gi % 2) * 0.04) * H;
        e.scale.setScalar(0.022 * H);
      }
      gi++;
    }
  }
}

// ── 모델 준비

async function readBinary(url: string): Promise<ArrayBuffer> {
  // 단일 HTML 빌드는 data: URL. fetch 를 막는 환경(콘텐츠 보안 정책)이 있어 직접 디코딩
  if (url.startsWith('data:')) {
    const b64 = url.slice(url.indexOf(',') + 1);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

/** Zombie 모델: 텍스처(색 띠) 좌표로 정점 영역을 나눈다 */
function buildZombieTemplate(g: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }): Template {
  const root = g.scene.getObjectByName('ZombieModel') ?? g.scene;
  let mesh!: THREE.SkinnedMesh;
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
  const uv = mesh.geometry.attributes.uv;
  const n = mesh.geometry.attributes.position.count;
  const regions = new Uint8Array(n);
  const fixed = new Float32Array(n * 3);
  // 원본 32×32 텍스처의 행: 피부(0-5, 오른쪽 이 · 혀) · 어두운 부분(6-10) · 뼈(11-16) · 셔츠(17-22) · 바지(23-27) · 피(28-31)
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = uv.getX(i) * 32, y = (1 - uv.getY(i)) * 32;
    let r = R.Fixed;
    if (y < 6) { if (x < 20) r = R.Skin; else c.setRGB(x < 26 ? 0.92 : 0.82, x < 26 ? 0.93 : 0.11, x < 26 ? 0.8 : 0.21, THREE.SRGBColorSpace); }
    else if (y < 11) c.setRGB(0.16, 0.16, 0.16, THREE.SRGBColorSpace);
    else if (y < 17) c.setRGB(0.86, 0.74, 0.45, THREE.SRGBColorSpace);
    else if (y < 23) r = R.Shirt;
    else if (y < 28) r = R.Pants;
    else c.setRGB(0.5, 0.02, 0.04, THREE.SRGBColorSpace);
    regions[i] = r;
    fixed[i * 3] = c.r; fixed[i * 3 + 1] = c.g; fixed[i * 3 + 2] = c.b;
  }
  mesh.geometry.deleteAttribute('uv');
  return { root, clips: new Map(g.animations.map((a) => [a.name, a])), regions, fixed };
}

/** Animated Men: 옷 3종. 재질별로 나뉜 조각을 하나로 합치고 재질 이름으로 영역을 정한다 */
function buildMenTemplates(g: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }): Template[] {
  const clips = new Map(g.animations.map((a) => [a.name, a]));
  const names = ['Model_Male_Casual', 'Model_Male_LongSleeve', 'Model_Male_Suit'];
  return names.map((nm) => {
    const root = g.scene.getObjectByName(nm);
    if (!root) throw new Error(`모델 없음: ${nm}`);
    // 같은 이름 뼈가 여러 벌이라 로더가 붙인 _1 · _2 를 떼어 동작 트랙과 이름을 맞춘다
    root.traverse((o) => { if (!(o as THREE.Mesh).isMesh && o !== root) o.name = o.name.replace(/_\d+$/, ''); });
    return mergeTemplate(root, clips);
  });
}

/**
 * 재질별로 나뉜 스킨 메시 조각을 하나로 합치고 재질 이름으로 영역을 정한다
 * (Skin · Shirt · Pants · Tee = 안쪽 옷(고정색이지만 몸통 옷으로 침) · 나머지 고정색)
 */
function mergeTemplate(root: THREE.Object3D, clips: Map<string, THREE.AnimationClip>): Template {
    const parts: THREE.SkinnedMesh[] = [];
    root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) parts.push(o as THREE.SkinnedMesh); });
    const geos: THREE.BufferGeometry[] = [];
    const regionList: number[] = [];
    const fixedList: number[] = [];
    const shadeList: number[] = [];
    let hasShade = false;
    const c = new THREE.Color();
    const colors: Partial<Record<'skin' | 'shirt' | 'pants', number>> = {};
    for (const p of parts) {
      const geo = p.geometry.clone();
      const keep = ['position', 'skinIndex', 'skinWeight', ...(geo.getAttribute('color') ? ['color', 'normal'] : [])];
      for (const k of Object.keys(geo.attributes)) if (!keep.includes(k)) geo.deleteAttribute(k);
      const g2 = geo.index ? geo.toNonIndexed() : geo;
      const vc = g2.getAttribute('color');
      const mat = (Array.isArray(p.material) ? p.material[0] : p.material) as THREE.MeshStandardMaterial;
      const name = mat.name;
      const r = name === 'Skin' ? R.Skin : name === 'Shirt' ? R.Shirt : name === 'Pants' ? R.Pants : name === 'Tee' ? R.Inner : R.Fixed;
      c.copy(mat.color ?? WHITE);
      if (name === 'TieTexture') c.setRGB(0.35, 0.05, 0.06);
      if (r === R.Skin) colors.skin = c.getHex(); else if (r === R.Shirt) colors.shirt = c.getHex(); else if (r === R.Pants) colors.pants = c.getHex();
      // 명암 기준: 텍스처 영역 평균 (새 주인공 모델은 재질 색 = 기존 주인공 색, 평균은 userData.mean)
      const mean = (mat.userData?.mean as number[] | undefined) ?? [c.r, c.g, c.b];
      const lm = Math.max(1e-4, 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2]);
      for (let i = 0; i < g2.attributes.position.count; i++) {
        regionList.push(r);
        if (vc) {
          const vr = vc.getX(i), vg = vc.getY(i), vb = vc.getZ(i);
          fixedList.push(vr, vg, vb);
          shadeList.push(Math.min(1.6, Math.max(0.35, (0.2126 * vr + 0.7152 * vg + 0.0722 * vb) / lm)));
        } else { fixedList.push(c.r, c.g, c.b); shadeList.push(1); }
      }
      if (vc) { hasShade = true; g2.deleteAttribute('color'); }
      geos.push(g2);
    }
    const merged = mergeGeometries(geos, false);
    if (!merged) throw new Error(`모델 합치기 실패: ${root.name}`);
    const first = parts[0];
    const mesh = new THREE.SkinnedMesh(merged, first.material);
    mesh.name = 'body';
    first.parent!.add(mesh);
    mesh.bind(first.skeleton, first.bindMatrix);
    for (const p of parts) p.removeFromParent();
    const full = colors.skin !== undefined && colors.shirt !== undefined && colors.pants !== undefined;
    return { root, clips, regions: Uint8Array.from(regionList), fixed: Float32Array.from(fixedList), colors: full ? colors as Template['colors'] : undefined, shade: hasShade ? Float32Array.from(shadeList) : undefined };
}

/** 보스: Blender 로 뼈대를 넣은 BlindHunter. 키 1 로 맞춰 다른 모델과 같은 크기 체계로 */
function buildBossTemplate(g: { scene: THREE.Object3D }, anims: THREE.AnimationClip[]): Template {
  const body = g.scene;
  body.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(body);
  const root = new THREE.Group();
  root.name = 'BossModel';
  body.scale.setScalar(1 / Math.max(0.01, box.max.y - box.min.y));
  root.add(body);
  let mesh: THREE.SkinnedMesh | null = null;
  body.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
  if (!mesh) throw new Error('보스 모델에 뼈대 메시가 없음');
  const mat = (mesh as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
  mat.side = THREE.FrontSide;
  mat.emissive = new THREE.Color(0, 0, 0);
  return { root, clips: new Map(anims.map((a) => [a.name, a])), regions: new Uint8Array(0), fixed: new Float32Array(0), detail: detailFor(mesh, { grime: 0.25, blood: 0.35, feet: 0.35, rim: 0.2, rimColor: 0xd0b8a8 }) };
}

/** Polyart 좀비 10종: 뼈대마다 하나씩 떼어 키 1 · 발바닥 원점으로 */
function buildPolyTemplates(g: { scene: THREE.Object3D }): Template[] {
  const out: Template[] = [];
  for (let i = 0; ; i++) {
    const rig = g.scene.getObjectByName(`PZRig${i}`);
    if (!rig) break;
    rig.removeFromParent();
    rig.position.set(0, 0, 0);
    const root = new THREE.Group();
    root.name = 'PolyZombie';
    root.add(rig);
    // 같은 이름 뼈가 10벌이라 불러올 때 붙은 _1, _2 … 를 뗀다 (뼈대 하나 안에서는 이름이 겹치지 않음)
    rig.traverse((o) => { o.name = o.name.replace(/_\d+$/, ''); });
    root.updateMatrixWorld(true);
    let mesh: THREE.SkinnedMesh | null = null;
    rig.traverse((o) => { if (!mesh && (o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
    if (!mesh) throw new Error('새 좀비 모델에 뼈대 메시가 없음');
    // 크기는 뼈 위치로 (Biped 뼈대는 메시 경계 상자가 실제와 달라서): 정수리 뼈 ~ 발끝 뼈 = 키
    const box = new THREE.Box3();
    rig.traverse((o) => { if ((o as THREE.Bone).isBone) box.expandByPoint(o.getWorldPosition(new THREE.Vector3())); });
    const k = 1 / Math.max(0.01, box.max.y - box.min.y);
    const c = box.getCenter(new THREE.Vector3());
    rig.scale.multiplyScalar(k);
    rig.position.set(-c.x * k, -box.min.y * k, -c.z * k);
    root.updateMatrixWorld(true);
    const mat = (mesh as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
    // 그래픽 개편: 각진 면 음영 → 매끈한 음영 (같은 위치 정점끼리 법선 평균, 색 팔레트 UV 는 그대로)
    for (const sm of [mesh as THREE.SkinnedMesh]) smoothNormals(sm.geometry);
    rig.traverse((o) => { const s = o as THREE.SkinnedMesh; if (s.isSkinnedMesh && s !== mesh && !s.geometry.getAttribute('normal')) smoothNormals(s.geometry); });
    mat.flatShading = false;
    mat.side = THREE.FrontSide;
    mat.emissive = new THREE.Color(0, 0, 0);
    // 비주얼 개편: 가까이서 피부가 모자이크처럼 네모나게 보이던 것(가장 가까운 텍셀) → 부드럽게 보간. ?zfilter=old 로 예전
    if (mat.map) { mat.map.magFilter = /[?&]zfilter=old\b/.test(location.search) ? THREE.NearestFilter : THREE.LinearFilter; mat.map.colorSpace = THREE.SRGBColorSpace; }
    out.push({ root, clips: new Map(), regions: new Uint8Array(0), fixed: new Float32Array(0), detail: detailFor(mesh, { grime: 0.55, blood: 0.6, cloth: 0.12, feet: 0.45, rim: 0.16 }) });
  }
  if (!out.length) throw new Error('새 좀비 모델이 비어 있음');
  return out;
}

const WHITE = new THREE.Color(1, 1, 1);

/** 메시 기준 자세의 키 범위로 디테일 설정을 만든다 */
function detailFor(mesh: THREE.SkinnedMesh, o: Omit<DetailOptions, 'minY' | 'maxY' | 'unit'>): DetailOptions {
  const g = mesh.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const b = g.boundingBox!;
  const h = Math.max(1e-4, b.max.y - b.min.y);
  return { minY: b.min.y, maxY: b.max.y, unit: 1 / h, ...o };
}

function disposeInst(scene: THREE.Scene, i: Inst): void {
  scene.remove(i.holder);
  i.mixer.stopAllAction();
  i.mixer.uncacheRoot(i.mixer.getRoot());
  i.mesh.geometry.dispose();
  i.extraMat?.dispose();
  i.bellyMat?.dispose();
  i.mat?.dispose();
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBounce(t: number): number {
  if (t < 0.75) return easeOut(t / 0.75);
  const k = (t - 0.75) / 0.25;
  return 1 - Math.sin(k * Math.PI) * 0.06;
}

/** 테스트용 */
export const MODEL_INFO = { MODELED, NATURAL, HEIGHT };
