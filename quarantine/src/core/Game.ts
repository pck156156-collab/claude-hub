import * as THREE from 'three';
import { PERF6 } from '../world/World';
import { PostFX, POSTFX_OFF } from '../render/PostFX';
import { WX_LITE } from '../render/Weathering';
import { installGrade } from '../render/Grade';
import { makeEnvMap } from '../render/Environment';
/** 환경광 지도 세기 */
const ENV_INTENSITY = 0.6;
import { CAMERA_CONFIG, DEFAULT_QUALITY, MOBILE_DEFAULT_QUALITY, PLAYER_CONFIG, QUALITY_PRESETS, QualityLevel, RENDER_CONFIG, SIMULATION, ZOMBIE_TYPES } from '../config/GameConfig';
import { GameCamera } from '../camera/GameCamera';
import { DamageableRegistry } from '../combat/Damageable';
import { AttackSpec, CombatSystem } from '../combat/CombatSystem';
import { Effects } from '../effects/Effects';
import { BlobShadows } from '../effects/BlobShadows';
import { Player } from '../player/Player';
import { PlayerController } from '../player/PlayerController';
import { PlayerModel } from '../player/PlayerModel';
import { CASUAL_SKIN, HF_HERO_SKIN } from '../player/PlayerSkin';
import { Zombie, ZombieState } from '../enemies/Zombie';
import { ZombieManager } from '../enemies/ZombieManager';
import { ZombieRenderer } from '../enemies/ZombieRenderer';
import { ZombieModels } from '../enemies/ZombieModels';
import { DamageNumbers } from '../ui/DamageNumbers';
import { ThreatIndicators } from '../ui/ThreatIndicators';
import { EnemyProjectiles } from '../enemies/EnemyProjectiles';
import { EnemyTelegraphs } from '../enemies/EnemyTelegraphs';
import { GroundHazards } from '../combat/GroundHazards';
import { TacticalSystem } from '../combat/TacticalSystem';
import { TacticalHUD } from '../ui/TacticalHUD';
import { AchievementUI } from '../ui/AchievementUI';
import { ArmoryUI } from '../ui/ArmoryUI';
import { normalizeLoadout, TACTICAL, TACTICAL_DROP, type TacticalId } from '../meta/Tactical';
import { ACHIEVEMENT_BY_ID, type BossKillRecord } from '../meta/Achievements';
import { BossDirector } from '../enemies/BossDirector';
import { BOSS_CONFIG, BOSS_CHOICES, BOSS_REWARD, BossReward, ELITE_REWARD } from '../enemies/EnemyData';
import { GameSettings, loadSettings, saveSettings } from './Settings';
import { CollisionWorld } from '../world/Collision';
import { MAPS, MAP_IDS, MapId } from '../world/maps/MapDefs';
import { drawMapPreview } from '../ui/MapPreview';
import { EnvironmentEvents } from '../world/EnvironmentEvents';
import { MODES, RunRules, isFinalBossSpawn, isVictoryKill, resolveRules } from './GameModes';
import { DangerZone } from '../enemies/Zombie';
import { DIFFICULTIES } from '../config/GameConfig';
import { slamRadius } from '../enemies/EnemyBehaviors';
import { DebugPanel } from '../ui/DebugPanel';
import { GameUI, LoadoutSlot } from '../ui/GameUI';
import { ProjectileSystem, type BulletSpec } from '../weapons/Projectile';
import { Weapon } from '../weapons/Weapon';
import { GunShooter } from '../weapons/GunShooter';
import { ORBIT_GUARD, OrbitGuard } from '../combat/OrbitGuard';
import { MeleeSystem } from '../weapons/MeleeSystem';
import { WeaponSystem } from '../weapons/WeaponSystem';
import { GUNS, GunId, MASTERY, MELEE, MeleeId } from '../weapons/WeaponData';
import { RewardQueue } from '../progression/RewardQueue';
import { World } from '../world/World';
import { WaveSystem, formatTime } from '../waves/WaveSystem';
import { ExperienceOrbs } from '../items/ExperienceOrb';
import { L, onLangChange } from '../ui/i18n';
import { ExperienceSystem } from '../progression/ExperienceSystem';
import { PlayerStats, computeGunStats, computeMeleeStats } from '../upgrades/StatCalculator';
import { RARITY_INFO, UPGRADES, UpgradeContext } from '../upgrades/UpgradeData';
import { UpgradeManager } from '../upgrades/UpgradeManager';
import { LevelUpScreen, WeaponOffer } from '../ui/LevelUpScreen';
import { AudioManager } from './AudioManager';
import { RecordResult, RecordSet, Records } from './Records';
import { InputManager } from './InputManager';
import { TouchInput } from './TouchInput';
import { resolveTouch } from './Platform';
import { haptic, setHapticsEnabled, setWebHaptics } from './Haptics';
import { Profile } from '../meta/Profile';
import { BOSS_FRAGMENTS, ITEM_BY_ID, NO_ABILITIES, SLOTS, armorReduction, computeReward, type GearAbilities, type SlotId } from '../meta/Equipment';
import { EXTRACTION, RiskLedger, canOfferExtraction, riskMultiplier, riskPayout } from '../meta/Extraction';
import { ExtractUI } from '../ui/ExtractUI';
import { Flashlight, SPECIAL_EVENTS, SpecialEvents, SupplyCrate, isBossWave, specialClearCredits, specialText, specialTitle, supplyReward, type SpecialKind } from '../world/SpecialEvents';
import type { RunSettlement } from '../meta/Profile';
import { CONTRACT_BY_ID, ContractRun, contractAvailable, contractName, contractProgressText, type ContractModeInfo } from '../meta/Contracts';
import type { OutfitLooks } from '../player/OutfitRenderer';
import { ContractUI } from '../ui/ContractUI';
import { EquipUI } from '../ui/EquipUI';

/** levelup: 보상 선택 중 (강화 · 총기 · 근접 무기; 게임 로직 정지, 렌더 · UI 입력만 유지). gameover 가 항상 우선 */
type State = 'start' | 'playing' | 'paused' | 'levelup' | 'gameover' | 'error';

/**
 * 게임 전체를 조립하고 루프를 돌린다.
 * - 게임 로직은 고정 시간 간격(SIMULATION.fixedTimeStep)으로 진행 → 프레임 속도와 무관
 * - 렌더는 마지막 두 로직 스텝 사이를 보간해 부드럽게 표시
 * - 각 시스템(이동 · 무기 · 투사체 · 카메라 · UI)은 서로를 직접 알지 않고 여기서 연결된다
 */
export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  /** 현재 맵 (맵을 바꾸면 새 World 로 교체, 충돌 세계는 공유) */
  world: World;
  /** 모든 시스템이 함께 쓰는 충돌 세계 (맵 전환 시 비우고 다시 채움) */
  readonly collision = new CollisionWorld();
  /** 맵별 환경 이벤트 (전기 스파크 · 증기 · 감염 구역) */
  readonly env = new EnvironmentEvents();
  /** 3차 지역 특수 이벤트 (감염 안개 · 좀비 폭주 · 정전 · 보급품 투하 · 변이 경보) — 동시에 1개 */
  readonly specials = new SpecialEvents({
    apply: (k, v) => this.applySpecial(k, v),
    onStart: (k) => this.onSpecialStart(k),
    onEnd: (k, why) => this.onSpecialEnd(k, why),
    onTick: (k) => this.tickSpecial(k),
  });
  private supplyCrate: SupplyCrate | null = null;
  private flashlight: Flashlight | null = null;
  private specialHudKey = '';
  /** 이번 판 보급 상자 획득 수 (테스트 · 디버그) */
  supplyPicked = 0;
  /** 이번 판 특수 이벤트 보상 크레딧 (보급품 · 생존 보상) — 정산 때 지급, 위험 보너스 배율 없음 */
  eventCredits = 0;
  /** 이번 판 규칙 (모드 + 난이도 합산, 판 시작 때 확정) */
  rules: RunRules = resolveRules('endless', 'normal');
  /** 10웨이브 도전: 최종 보스 ID (-1 = 아직 없음) */
  finalBossId = -1;
  /** 맵을 새로 불러온 횟수 (테스트 · 디버그) */
  mapLoads = 0;
  private retiredTextures: THREE.Texture[] = [];
  private dustTimer = 0;
  private retiredFrames = 0;
  private readonly envZones: DangerZone[] = [];
  readonly gameCamera: GameCamera;
  readonly input: InputManager;
  readonly player: Player;
  readonly model: PlayerModel;
  readonly controller: PlayerController;
  /** 모바일 터치 조작 (조이스틱 · 버튼). 키보드 · 마우스와 같은 명령을 만든다 */
  readonly touch: TouchInput;
  /** 지금 터치 조작을 쓰는지 (기기 판별 + 설정) */
  touchMode = false;
  private readonly aimScreen = new THREE.Vector3();
  /** 무기 슬롯 (총기 2 · 근접 1) · 숙련도 */
  readonly weapons: WeaponSystem;
  /** 공통 피해 처리 (총기 · 근접) */
  readonly combat = new CombatSystem();
  /** 사격 방식 (산탄 분배 · 퍼짐) */
  readonly shooter: GunShooter;
  /** 근접 공격 (F) */
  readonly melee: MeleeSystem;
  /** 보상 대기열 (강화 → 총기 → 근접) */
  readonly rewards = new RewardQueue();
  readonly registry = new DamageableRegistry();
  /** 현재 들고 있는 총 (이전 단계 코드 · 테스트 호환) */
  get weapon(): Weapon {
    return this.weapons.current;
  }
  readonly zombies: ZombieManager;
  readonly zombieRenderer: ZombieRenderer;
  /** 발밑 접지 그림자 (실시간 그림자가 꺼진 휴대폰 화질에서도 땅에 붙어 보이게) */
  readonly blobs: BlobShadows;
  /** 좀비 3D 모델 (불러오기 전 · 실패 시에는 기존 절차적 모델) */
  readonly zombieModels: ZombieModels;
  /** 스피터 독성 투사체 */
  readonly enemyShots: EnemyProjectiles;
  /** 적 공격 위험 범위 표시 */
  readonly telegraphs: EnemyTelegraphs;
  /** 바닥 지속 위험 (보스 독성 장판 · 소이탄 화염) */
  readonly hazards: GroundHazards;
  /** 4차: 전술 보급품 (판 안 소모품) */
  readonly tactical: TacticalSystem;
  /** 레벨업 특수 능력: 방어 구체 · 연속 처치 · 흡혈 탄 · 시체 폭발 · 전격 탄 */
  readonly orbit: OrbitGuard;
  readonly special = { streak: 0, streakT: 0, bursts: 0, chains: 0, leeched: 0 };
  private gunLeechBudget = 10;
  private readonly pendingBursts: { x: number; z: number }[] = [];
  private readonly pendingChains: { from: Zombie; dmg: number }[] = [];
  private lastBurstSound = -10;
  private adrenalineOn = false;
  private readonly v3 = new THREE.Vector3();
  private readonly upSpec: AttackSpec = {
    attackId: 0, sourceId: 'upgrade:blast', kind: 'gun', damage: 0, critChance: 0, critMultiplier: 1, knockback: 4,
    point: new THREE.Vector3(), direction: new THREE.Vector3(),
  };
  private readonly tacHud: TacticalHUD;
  readonly achievementUI: AchievementUI;
  readonly armoryUI: ArmoryUI;
  /** 보스 전투 기록: 등장 시각 · 등장 때 누적 피해 (업적 판정) */
  private readonly bossFight = new Map<number, { t0: number; dmg0: number; p2: boolean }>();
  /** 업적 기록 저장 실패분 (정산 때 다시 시도) */
  private readonly pendingAch: { runId: string; bossId: number; rec: BossKillRecord }[] = [];
  /** 이번 판 새로 달성한 업적 (결과 화면) */
  readonly runAchievements: string[] = [];
  /** 보스 등장 관리 (5웨이브마다) */
  readonly bosses = new BossDirector();
  /** 데미지 숫자 (DOM 풀) */
  readonly damageNumbers: DamageNumbers;
  /** 화면 밖 위협 방향 표시 (보스 · 엘리트 · 폭발 준비) */
  readonly threats: ThreatIndicators;
  /** 주변 좀비 울음 · 탱커 발소리 타이머 */
  private groanTimer = 2;
  /** 명중 효과 · 사격 효과 횟수 (테스트: 판정과 효과 연결 확인) */
  hitFx = 0;
  shotsFx = 0;
  /** 설정 (난이도 · 화면 흔들림 · 데미지 숫자) */
  readonly settings: GameSettings = loadSettings();
  /** 보스 보상 선택 기록 · 엘리트 보상 기록 (테스트 · 디버그) */
  readonly bossChoices: string[] = [];
  eliteRewards = 0;
  private lastEliteReward = -1e9;
  /** 흡혈 회복 예산 (초당 최대 LIFESTEAL_PER_SEC) */
  private lifestealBudget = LIFESTEAL_PER_SEC;
  private stepTimer = 0;
  /** 보스 처치 보상 (향후 희귀 무기 · 특별 강화). 지급 직후 호출 */
  onBossDefeated: ((reward: BossReward) => void) | null = null;
  lastBossReward: BossReward | null = null;
  readonly projectiles: ProjectileSystem;
  readonly effects: Effects;
  readonly ui = new GameUI();
  readonly audio = new AudioManager();
  readonly debug = new DebugPanel();

  state: State = 'start';
  /** 누적 게임 시간 (로직 기준) */
  time = 0;
  private accumulator = 0;
  private lastFrame = -1;
  private rafId = 0;
  private running = false;
  private lastShotTime = -10;
  private spread = 0;
  private readonly renderPos = new THREE.Vector3();
  private readonly eject = new THREE.Vector3();
  private readonly muzzleVis = new THREE.Vector3();
  private readonly gunSpec: AttackSpec = {
    attackId: 0, sourceId: '', kind: 'gun', damage: 0, critChance: 0, critMultiplier: 2, knockback: 0,
    point: new THREE.Vector3(), direction: new THREE.Vector3(),
  };
  private readonly cleanups: (() => void)[] = [];
  /** 생존 시간 · 웨이브 진행 */
  readonly waves = new WaveSystem();
  /** 경험치 · 레벨 */
  readonly experience = new ExperienceSystem();
  /** 강화 레벨 · 능력치 */
  readonly upgrades = new UpgradeManager();
  readonly orbs: ExperienceOrbs;
  readonly levelUp = new LevelUpScreen();
  /** 크리티컬 판정용 난수 (테스트에서 고정 가능) */
  get critRandom(): () => number { return this.combat.random; }
  set critRandom(fn: () => number) { this.combat.random = fn; }
  /** 누적 치명타 수 (디버그 · 테스트) */
  get critHits(): number { return this.combat.stats.crits; }
  /** 개인 최고 기록 (localStorage) */
  readonly records = new Records();
  /** 영구 프로필: 크레딧 · 장비 · 보급 상자 (기존 최고 웨이브를 처음 한 번 옮겨 옴) */
  readonly profile = new Profile(undefined, this.records.maxWave());
  /** 이번 판 고유 id (정산하면 비움 → 같은 판 중복 지급 없음) */
  private runId = '';
  private bossKills = 0;
  private lastReward: RunSettlement | null = null;
  /** 이번 판 출격 계약 진행 (계약 없이 출격하면 def = null) */
  contractRun = new ContractRun(null);
  /** 마지막으로 피해를 받은 생존 시간 (무피격 계약) */
  private lastHurtAt = 0;
  /** 이번 판 보스 id → 몇 번째 보스인지 (2번째부터 강화 보스) */
  private readonly bossIndexById = new Map<number, number>();
  /** 이번 판에 얻은 보급품 조각 */
  runFragments = 0;
  /** 이번 판 장비 고유 능력 (판 시작 때 착용 장비로 정함) */
  gear: GearAbilities = { ...NO_ABILITIES };
  private contractHudKey = '';
  /** 상점 착용 미리보기 (실제 장비 · 방어력과 무관). null = 실제 장비 */
  private preview: Partial<Record<SlotId, string | null>> | null = null;
  private equipUI!: EquipUI;
  private contractUI!: ContractUI;
  /** 첫 판이 시작되었는지 (시작 화면에서 처음 누를 때만 판을 새로 시작) */
  private runStarted = false;
  private lastRun: { run: RecordSet; result: RecordResult; victory: boolean; extracted?: boolean } | null = null;
  /** 3차 선택적 탈출: 위험 보너스 장부 · 탈출 선택을 이미 보여 준 웨이브 · 보스 id → 등장 웨이브 */
  readonly risk = new RiskLedger();
  readonly extractOffered = new Set<number>();
  private readonly bossWaveById = new Map<number, number>();
  readonly extractUI = new ExtractUI();
  /** 탈출 모드인지 (이번 판 규칙 기준) */
  get extractionMode(): boolean { return EXTRACTION.modes.includes(this.rules.mode.id); }
  /** 이번 판 생존 시간 (WaveSystem 기준, 실제 진행된 게임 시간만) */
  private readonly postfx: PostFX;
  /** 맵 조명색으로 환경광 지도 (하늘 → 안개(지평선) → 바닥) */
  private applyEnv(): void {
    if (POSTFX_OFF) return;
    const L = this.world.def.lighting;
    this.world.setEnvironment(makeEnvMap(this.renderer, L.hemiSky, L.fog, L.hemiGround), ENV_INTENSITY);
  }
  /** 시험용: 다른 카메라로 같은 후처리를 거쳐 그림 */
  drawScene(cam: THREE.PerspectiveCamera): void { this.postfx.render(this.scene, cam); }

  get playTime(): number {
    return this.waves.time;
  }
  /** 사망 후 게임 오버 화면을 띄우기까지 남은 시간 (쓰러지는 동작을 보여 줌) */
  private gameOverDelay = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.touchMode = resolveTouch(this.settings.controls);
    setWebHaptics(this.touchMode);
    setHapticsEnabled(this.settings.vibration);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    // PCFSoft 보다 가벼운 PCF (그림자 가장자리 4배 샘플 → 1배)
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    installGrade(this.renderer);
    this.renderer.toneMappingExposure = RENDER_CONFIG.exposure;
    this.postfx = new PostFX(this.renderer);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.world = new World(this.scene, this.collision, MAPS[this.settings.map] ?? MAPS.city);
    this.applyEnv();
    this.gameCamera = new GameCamera(window.innerWidth / window.innerHeight);
    this.input = new InputManager(canvas);

    this.player = new Player(this.world.spawnPoint);
    this.model = new PlayerModel();
    this.scene.add(this.model.root);
    this.controller = new PlayerController(this.input);
    this.touch = new TouchInput(document.getElementById('app') ?? document.body);
    this.tacHud = new TacticalHUD(document.getElementById('hud') ?? document.body, document.getElementById('touch-ui'));
    this.tacHud.onUse = (slot) => this.actTactical(slot);
    this.controller.touch = this.touch;
    this.weapons = new WeaponSystem(this.player);
    this.projectiles = new ProjectileSystem(this.scene, this.world.collision, this.registry);
    this.shooter = new GunShooter(this.projectiles, this.combat);
    this.melee = new MeleeSystem(this.weapons, this.registry, this.world.collision, this.combat);
    this.effects = new Effects(this.scene);

    this.zombies = new ZombieManager(this.world.collision, this.registry, this.player);
    this.zombieRenderer = new ZombieRenderer(this.scene, ZOMBIE_TYPES.walker.appearance);
    this.blobs = new BlobShadows(this.scene);
    this.zombieModels = new ZombieModels(this.scene);
    // 주소 뒤 ?models=off 또는 설정에서 끄면 이전 모델로
    this.zombieModels.enabled = !/[?&]models=off\b/.test(location.search);
    this.zombieRenderer.modeled = (z) => this.zombieModels.handles(z);
    const push = { hit: false, nx: 0, nz: 0 };
    // 쓰러지는 몸이 차 · 벽 속으로 들어가지 않게 (낮은 점만)
    this.zombieModels.collide = (p, r, y) => { if (y < 1.1) this.collision.resolveCircle(p, r, push); };
    this.model.ragCollide = this.zombieModels.collide;
    // 모델 파일을 불러오면 주인공도 3D 모델(긴소매 옷)로
    void this.zombieModels.load().then(() => {
      // 5차 환경 소품 모델 (맵은 모델보다 먼저 만들어짐)
      this.world.attachHfProps();
      // 전술 보급품 Higgsfield 모델 (수류탄 · 드론 · 센트리건 · 유인 장치 · 로켓 · 지뢰 · 바리케이드)
      this.tactical.applyModels();
      // 맵이 모델보다 먼저 만들어져 차 · 구급차 · 컨테이너가 상자 부품이면, 게임 중이 아닐 때 한 번 다시 만든다
      if (this.world.props.usedFallback && this.state !== 'playing') this.loadMap(this.world.def.id, true);
      const hero = this.zombieModels.heroTpl;
      const tpl = hero ?? this.zombieModels.menTemplate(1);
      if (!tpl) return;
      this.model.setGunModels((id) => this.zombieModels.gunMesh(id));
      try {
        if (hero) { this.model.setSkin(hero, hero.shade ? HF_HERO_SKIN : CASUAL_SKIN); this.model.setSkinClips(this.zombieModels.heroClips); }
        else { this.model.setSkin(tpl); this.model.setSkinClips(this.zombieModels.playerClips); }
      } catch (err) { console.warn('주인공 모델을 붙이지 못해 기본 모델로 표시합니다:', err); }
      this.model.setSkinEnabled(this.zombieModels.enabled);
      if (this.state !== 'playing') this.renderFrame(0, 1);
    });
    this.enemyShots = new EnemyProjectiles(this.scene, this.world.collision, this.player);
    this.enemyShots.camera = this.gameCamera.camera;
    this.telegraphs = new EnemyTelegraphs(this.scene);
    this.hazards = new GroundHazards(this.scene);
    this.tactical = new TacticalSystem(this.scene, this.world.collision, this.hazards, this.effects);
    this.orbit = new OrbitGuard(this.scene);
    // 전투 드론 한 발: 플레이어 총과 같은 총알 시스템 (장애물 · 명중 판정 · 피해 숫자 동일). 치명타 · 숙련도 · 무기 강화 없음
    const droneSpec: BulletSpec = {
      origin: new THREE.Vector3(), direction: new THREE.Vector3(), speed: 60, range: 18, damage: TACTICAL.drone.damage ?? 15, pierce: 0, sourceId: 'tactical:drone', attackId: 0,
      knockback: 0.8, falloffStart: 10, falloffEnd: 18, minFalloff: 0.7, tracerColor: 0x9ff0c8, tracerWidth: 0.04, tracerLength: 1.2, elapsed: 0,
    };
    this.tactical.onDroneFire = (o, d, fromY, dropDist) => {
      droneSpec.origin.copy(o);
      droneSpec.visualFromY = fromY;
      droneSpec.visualDropDist = dropDist;
      droneSpec.direction.copy(d);
      droneSpec.attackId = this.combat.nextAttackId();
      this.projectiles.spawn(droneSpec);
      this.audio.gunshot('drone');
    };
    // 센트리건 한 발: 드론과 같은 총알 시스템 (치명타 · 숙련도 · 무기 강화 없음)
    const sentrySpec: BulletSpec = {
      ...droneSpec, origin: new THREE.Vector3(), direction: new THREE.Vector3(), damage: TACTICAL.sentry.damage ?? 24, range: 15, sourceId: 'tactical:sentry',
      knockback: 1.2, falloffStart: 12, falloffEnd: 15, minFalloff: 0.8, tracerColor: 0xffc070, tracerWidth: 0.05, tracerLength: 1.4,
    };
    this.tactical.onSentryFire = (o, d, fromY, dropDist) => {
      sentrySpec.origin.copy(o);
      sentrySpec.visualFromY = fromY;
      sentrySpec.visualDropDist = dropDist;
      sentrySpec.direction.copy(d);
      sentrySpec.attackId = this.combat.nextAttackId();
      this.projectiles.spawn(sentrySpec);
      this.audio.gunshot('sentry');
    };
    // RPG 폭발: 반경 안 모든 적 (가운데 damage → 가장자리 절반). 플레이어는 피해 없음
    const blastSpec: AttackSpec = {
      attackId: 0, sourceId: 'tactical:rpg', kind: 'gun', damage: 0, critChance: 0, critMultiplier: 1, knockback: 7,
      point: new THREE.Vector3(), direction: new THREE.Vector3(),
    };
    this.tactical.extra.onBlast = (x, z, radius, damage, source) => { blastSpec.sourceId = source; this.tactical.onBlast?.(x, z, radius, damage); blastSpec.sourceId = 'tactical:rpg'; };
    this.tactical.extra.onBoom = (x, z) => {
      this.audio.explosion();
      const near = Math.max(0, 1 - Math.hypot(this.player.position.x - x, this.player.position.z - z) / 24);
      this.gameCamera.shake(0.25 * near);
    };
    this.tactical.extra.onBarricadeBroken = () => { this.ui.toast(L('바리케이드가 부서졌다', 'Barricade destroyed')); this.audio.thud(0.8); };
    const extraSpec: AttackSpec = {
      attackId: 0, sourceId: 'tactical:claymore', kind: 'gun', damage: 0, critChance: 0, critMultiplier: 1, knockback: 0,
      point: new THREE.Vector3(), direction: new THREE.Vector3(),
    };
    this.tactical.extra.onHit = (zb, damage, source, dx, dz, knockback) => {
      extraSpec.attackId = this.combat.nextAttackId();
      extraSpec.sourceId = source;
      extraSpec.damage = damage;
      extraSpec.knockback = knockback;
      extraSpec.point.set(zb.position.x, 1.1, zb.position.z);
      extraSpec.direction.set(dx, 0, dz);
      if (extraSpec.direction.lengthSq() < 1e-6) extraSpec.direction.set(0, 0, 1);
      extraSpec.direction.normalize();
      this.combat.apply(zb, extraSpec);
    };
    this.tactical.onBlast = (x, z, radius, damage) => {
      blastSpec.attackId = this.combat.nextAttackId();
      for (const zb of this.zombies.zombies) {
        if (!zb.alive) continue;
        const d = Math.hypot(zb.position.x - x, zb.position.z - z);
        if (d > radius + (zb.stats.kind === 'boss' ? 1 : 0.3)) continue;
        blastSpec.damage = damage * (1 - 0.5 * Math.min(1, d / radius));
        blastSpec.point.set(zb.position.x, 1.1, zb.position.z);
        blastSpec.direction.set(zb.position.x - x, 0, zb.position.z - z);
        if (blastSpec.direction.lengthSq() < 1e-6) blastSpec.direction.set(0, 0, 1);
        blastSpec.direction.normalize();
        this.combat.apply(zb, blastSpec);
      }
      this.audio.explosion();
      const near = Math.max(0, 1 - Math.hypot(this.player.position.x - x, this.player.position.z - z) / 24);
      this.gameCamera.shake(0.35 * near);
      if (near > 0.35) haptic('explosion');
    };
    this.damageNumbers = new DamageNumbers(document.getElementById('app') ?? document.body);
    this.threats = new ThreatIndicators(document.getElementById('app') ?? document.body);
    this.orbs = new ExperienceOrbs(this.scene);
    this.env.setWorld(this.world);
    const self = this;
    Object.defineProperty(this.envTargets, 'boss', { get: () => self.zombies.boss });
    this.envTargets.player = this.player;
    this.envTargets.zombies = this.zombies.zombies;
    this.envTargets.notifyDamaged = (z: Zombie) => this.zombies.notifyDamaged(z);
    // 환경 이벤트 연출 (판정은 EnvironmentEvents)
    this.env.hooks = {
      onWarn: (def, z) => { this.audio.envWarn(def.kind, def.warn); if (def.kind === 'spark') this.effects.electricCrackle(z.x, z.z); },
      onBurst: (def, z) => {
        const near = Math.max(0, 1 - Math.hypot(z.x - this.player.position.x, z.z - this.player.position.z) / 20);
        if (def.kind === 'spark') { this.effects.electricBurst(z.x, z.z, z.radius); this.audio.sparkZap(); this.gameCamera.shake(0.15 * near); }
        else this.audio.hiss(def.kind, def.active);
      },
      onActiveTick: (def, z, dt) => {
        if (def.kind === 'steam') this.effects.steamJet(z.x, z.z, Math.sin(z.yaw), Math.cos(z.yaw), z.radius, dt);
        else this.effects.gasCloud(z.x, z.z, z.radius, dt);
      },
    };
    this.wireEvents();
    this.upgrades.reset(); // 기본 능력치를 각 시스템에 적용
    this.gpuName = detectGpu(this.renderer);
    this.applyControlMode();
    this.setQuality(loadQuality(this.touchMode));
    this.gameCamera.snap(this.player.position);
    this.world.updateShadow(this.player.position);
    this.ui.showScreen('start');
    this.refreshMenu();
    this.equipUI = new EquipUI(this.profile, (p) => this.setPreview(p));
    this.achievementUI = new AchievementUI(this.profile);
    this.armoryUI = new ArmoryUI(this.profile);
    this.contractUI = new ContractUI(this.profile, () => ({ info: this.contractModeInfo(), name: L(MODES[this.settings.mode].title, MODES[this.settings.mode].name) }));
    this.contractUI.onOpen = () => this.ui.showTab('contracts');
    this.ui.onTab = (t) => this.equipUI.setTab(t);
    this.ui.onRetrySave = () => this.retrySettlement();
    // 메뉴 음악: 메뉴 화면에서 처음 누르거나 키를 칠 때 오디오를 켬 (브라우저는 사용자 입력 전에는 소리를 못 냄)
    const wakeAudio = () => { if (this.state === 'start' && !this.audio.running) this.audio.unlock(); };
    window.addEventListener('pointerdown', wakeAudio, true);
    window.addEventListener('keydown', wakeAudio, true);
    this.ui.onShop = (tab = 'shop') => { this.goToMenu(); this.ui.showMenuView(); this.ui.showTab(tab); };
    this.applyOutfit();
    this.profile.onChange(() => this.applyOutfit());
    this.renderFrame(0, 1);
    // 맵 미리보기: 첫 화면을 그린 뒤 (각 맵을 임시로 만들어 충돌 배치를 그림 → 바로 정리)
    window.setTimeout(() => this.buildPreviews(), 60);
  }

  /** 메뉴 카드 미리보기 (실제 맵 배치 기반, 이미지 파일 없음) */
  private buildPreviews(): void {
    for (const id of MAP_IDS) {
      const cv = this.ui.previewCanvas(id);
      if (!cv) continue;
      if (id === this.world.def.id) { drawMapPreview(cv, this.world.def, this.collision, this.world.eventSites); continue; }
      const col = new CollisionWorld();
      const tmp = new World(new THREE.Scene(), col, MAPS[id]);
      drawMapPreview(cv, MAPS[id], col, tmp.eventSites);
      tmp.dispose();
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = (now: number) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      const dt = this.lastFrame < 0 ? 0 : Math.min((now - this.lastFrame) / 1000, SIMULATION.maxFrameDelta);
      this.lastFrame = now;
      try {
        this.advance(dt);
        this.frameErrors = 0;
      } catch (err) {
        this.onFrameError(err);
      }
    };
    this.rafId = requestAnimationFrame(loop);
  }

  /** 연속으로 실패한 프레임 수 (한두 번은 기록만 하고 계속, 계속 실패하면 오류 화면) */
  private frameErrors = 0;
  /** 그래픽 장치(WebGL 컨텍스트)를 잃은 상태: 그리기를 멈추고 복구를 기다린다 */
  contextLost = false;
  private contextTimer = 0;

  private onFrameError(err: unknown): void {
    this.frameErrors++;
    if (this.frameErrors <= 3) console.error('프레임 처리 오류:', err);
    if (this.frameErrors >= 30) {
      // 매 프레임 실패 → 복구 불가로 보고 멈춘 뒤 안내 (새로고침 버튼)
      this.stop();
      this.state = 'error';
      this.touch.setVisible(false);
      this.audio.suspend();
      this.ui.showError(L(`게임 실행 중 오류가 발생했습니다: ${(err as Error)?.message ?? String(err)}. 새로고침하면 다시 시작합니다.`, `Something went wrong: ${(err as Error)?.message ?? String(err)}. Reload to restart.`));
    }
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.lastFrame = -1;
  }

  /** 한 프레임 진행 (테스트에서도 직접 호출 가능). draw=false 면 화면 그리기만 생략 */
  advance(frameDt: number, draw = true): void {
    const t0 = performance.now();
    this.step(frameDt, draw);
    // CPU 가 한 프레임에 쓴 시간 (그리기 명령 제출 포함, GPU 실행 시간은 포함 안 됨)
    this.cpuMs += (performance.now() - t0 - this.cpuMs) * 0.1;
    this.debug.tick(frameDt, () => this.debugRows());
    if (draw && this.state === 'playing') this.adaptResolution(frameDt);
  }

  quality: QualityLevel = DEFAULT_QUALITY;
  /** 메인 메뉴 배경 카메라 시간 */
  private menuTime = 0;
  private gpuName = '';
  private cpuMs = 0;

  /** 그래픽 품질 변경 (즉시 적용, 오브젝트 재생성 없음) */
  setQuality(level: QualityLevel): void {
    const q = QUALITY_PRESETS[level];
    const shadowsBefore = this.renderer.shadowMap.enabled;
    this.quality = level;
    this.world.setQuality(q.shadowMapSize, q.streetLights, q.decor, q.fireLights, level !== 'low');
    // 저사양 · 휴대폰: 경고 표시 깜빡임 · 화염 일렁임 생략, 투명도 상한 낮춤
    const low = level === 'low' || document.body.classList.contains('touch');
    if (this.telegraphs) this.telegraphs.lowFx = low;
    if (this.hazards) this.hazards.lowFx = low;
    this.effects.setDensity(q.particles);
    this.damageNumbers.limit = q.damageNumbers;
    document.getElementById('app')?.classList.toggle('post', q.post);
    // 화면 후처리(블룸 · 합성)는 보통 이상, 앰비언트 오클루전은 높음만
    this.postfx.enabled = q.post;
    this.postfx.aoEnabled = level === 'high';
    WX_LITE.value = level === 'low' ? 1 : 0;
    // 그림자 가장자리: 높음은 부드럽게(PCFSoft), 보통은 PCF
    const shadowType = level === 'high' && !POSTFX_OFF ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    const typeChanged = this.renderer.shadowMap.type !== shadowType;
    this.renderer.shadowMap.type = shadowType;
    this.renderer.shadowMap.enabled = q.shadowMapSize > 0;
    this.blobs?.setRealShadows(q.shadowMapSize > 0);
    if (shadowsBefore !== this.renderer.shadowMap.enabled || typeChanged) {
      // 그림자 켜기/끄기는 셰이더가 바뀌므로 재질을 다시 컴파일
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true));
      });
    }
    this.maxRatio = this.ratioCap();
    this.applyPixelRatio(this.maxRatio);
    this.resLock = 0;
    this.ui.setQuality(level);
    try { localStorage.setItem(QUALITY_KEY, level); } catch { /* 저장 불가 환경 무시 */ }
    if (this.state !== 'playing') this.renderFrame(0, 1);
  }

  private step(frameDt: number, draw: boolean): void {
    const dt = Math.min(frameDt, SIMULATION.maxFrameDelta);
    let alpha = 1;
    if (this.state === 'playing') {
      const step = SIMULATION.fixedTimeStep;
      const cmd = this.controller.update(this.gameCamera.camera, this.player.position);
      this.accumulator += dt;
      while (this.accumulator >= step && this.state === 'playing') {
        this.player.facingOverride = this.melee.facingYaw;
        this.player.step(step, cmd, this.world.collision);
        this.lifestealBudget = Math.min(LIFESTEAL_PER_SEC, this.lifestealBudget + LIFESTEAL_PER_SEC * step);
        // 이동 중 퍼짐: 기본 이동 속도 대비 현재 속도
        this.shooter.moveRatio = this.player.speed / (PLAYER_CONFIG.moveSpeed * (1 + this.gear.move));
        this.player.muzzleZOffset = GUNS[this.weapons.currentId].holdZ + this.model.gunShift(this.weapons.currentId);
        this.model.muzzleAdjust(this.player.muzzleAdjust);
        this.weapons.update(step, this.controller.fire, this.melee.busy);
        // 근접 방향: 몸 중심 → 조준점 (총구 보정 각도를 쓰면 바로 앞 적을 놓칠 수 있음)
        this.melee.step(step, { x: this.player.position.x, z: this.player.position.z, yaw: this.melee.facingYaw ?? this.player.bodyAimYaw });
        this.projectiles.step(step);
        this.zombies.step(step, this.time, this.gameCamera.camera);
        this.env.step(step, this.envTargets);
        this.specials.step(step);
        this.enemyShots.step(step);
        this.tactical.step(step, this.zombies.zombies, this.player);
        this.stepSpecials(step);
        this.hazards.step(step, this.player, this.zombies.zombies, (z) => this.zombies.notifyDamaged(z as Zombie));
        this.bosses.step(step, this.zombies, this.gameCamera.camera, !this.player.dead);
        // 경험치 결정 흡수 → 경험치 (레벨업은 아래에서 상태 전환)
        this.orbs.step(step, this.player.position.x, this.player.position.z, this.upgrades.stats.pickupRadius * (1 + this.gear.pickup), (v) => { this.experience.collect(v); this.audio.pickup(); });
        if (this.melee.busy && this.player.dead) this.melee.reset();
        this.time += step;
        if (this.state === 'playing') this.waves.step(step); // 이 스텝에 죽었으면 시간 정지
        if (this.state === 'playing') this.updateContract();
        if (this.state === 'playing') this.accrueRisk(false);
        this.accumulator -= step;
        // 레벨업: 게임 오버가 아닐 때만. 이후 스텝은 멈춘다 (while 조건)
        if (this.state === 'playing' && this.rewards.length > 0 && !this.player.dead) this.enterLevelUp();
      }
      alpha = this.state === 'playing' ? this.accumulator / step : 1;
      if (this.state === 'playing') this.updateAmbientAudio(dt);
    } else if (this.state === 'gameover') {
      // 로직(이동 · 사격 · 좀비 AI · 생성)은 멈추고, 쓰러지는 연출만 진행
      if (this.gameOverDelay > 0) {
        this.gameOverDelay -= dt;
        if (this.gameOverDelay <= 0 && this.lastRun) this.showResult();
      }
    }
    const animate = this.state === 'playing' || this.state === 'gameover';
    this.renderFrame(animate ? dt : 0, alpha, draw);
  }

  /** 6단계: 인스턴스 0 개인 묶음(빈 파편 · 경험치 · 좀비 부위 풀)은 그리기 목록에서 뺌. 보이기 설정(visible)은 그대로 두고 레이어로 */
  private instList: THREE.InstancedMesh[] = [];
  private instListAge = 0;
  private hideEmptyInstances(): void {
    if (!PERF6) return;
    if (--this.instListAge <= 0) {
      this.instListAge = 60;
      for (const m of this.instList) m.layers.mask = m.userData.layerMask ?? 1;
      this.instList = [];
      this.scene.traverse((o) => {
        if (!(o as THREE.InstancedMesh).isInstancedMesh) return;
        const m = o as THREE.InstancedMesh;
        if (m.userData.layerMask === undefined) {
          m.userData.layerMask = m.layers.mask;
          // 한 번은 그려서 셰이더를 미리 만들어 둠 (처음 나타날 때 멈칫하지 않게) → 그 뒤부터 빈 묶음은 건너뜀
          const prev = m.onAfterRender;
          m.onAfterRender = function (...a) { m.userData.drawn = true; prev.apply(this, a); };
        }
        this.instList.push(m);
      });
    }
    for (const m of this.instList) m.layers.mask = m.count > 0 || !m.userData.drawn ? m.userData.layerMask : 0;
  }

  /** 발밑 그림자: 주인공(살아 있을 때) · 살아 있는 좀비 · 보스. 화면 밖은 건너뜀 */
  private updateBlobs(alpha: number): void {
    const B = this.blobs;
    B.begin();
    const f = this.gameCamera.focus;
    if (!this.player.dead) B.add(this.player.position.x, this.player.position.z, 0.34, 1);
    for (const z of this.zombies.zombies) {
      if (!z.alive) continue;
      const x = z.prevPosition.x + (z.position.x - z.prevPosition.x) * alpha;
      const zz = z.prevPosition.z + (z.position.z - z.prevPosition.z) * alpha;
      if (Math.abs(x - f.x) > 32 || Math.abs(zz - f.z) > 32) continue;
      B.add(x, zz, Math.max(0.3, z.radius * 0.95), 0.9);
    }
    B.end();
  }

  beginPlay(): void {
    this.audio.unlock();
    this.audio.setScene('game');
    if (this.contextLost) {
      // 그래픽 장치 복구 전에는 진행하지 않음 (복구되면 '계속' 버튼이 다시 켜짐)
      this.setState('paused', L('그래픽 장치를 복구하는 중입니다...', 'Restoring the graphics device...'));
      this.ui.setResumeEnabled(false, L('복구 중...', 'Restoring...'));
      return;
    }
    this.setState('playing');
    if (!this.runStarted) {
      this.runStarted = true;
      // 모드 · 난이도: 판을 시작할 때 한 번 합쳐서 적용 (판 중에는 바뀌지 않음)
      this.rules = resolveRules(this.settings.mode, this.settings.difficulty);
      this.zombies.setMode(this.rules.enemy);
      this.records.setCombo(this.world.def.id, this.rules.mode.id, this.rules.difficultyId);
      this.waves.reset(); // 웨이브 1 알림 + 난이도 적용
      // 장비: 미리보기를 끝내고 실제 착용 장비로 · 방어력 적용 · 판 id
      this.preview = null;
      this.applyOutfit();
      this.player.armorReduction = armorReduction(this.profile.defense());
      // 장비 고유 능력 (피해 감소 · 최대 체력 · 이동 · 재장전 · 수집 반경)
      this.applyGear(this.profile.abilities());
      this.player.health = Math.round(this.player.maxHealth * this.rules.startHealth);
      if (this.settlePending > 0) void this.flushSettlements(); // 이전 판 저장 실패분이 있으면 먼저 다시 시도
      this.runId = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
      this.bossKills = 0;
      this.runFragments = 0;
      this.bossIndexById.clear();
      this.bossWaveById.clear();
      this.extractOffered.clear();
      this.risk.reset();
      this.lastReward = null;
      // 출격 계약: 고른 계약이 이 모드에서 달성 가능할 때만
      const cid = this.profile.contract;
      const def = cid ? CONTRACT_BY_ID[cid] : undefined;
      this.contractRun = new ContractRun(def && contractAvailable(def, this.contractModeInfo()) ? def : null);
      this.lastHurtAt = 0;
      this.contractHudKey = '';
      this.updateContract();
    }
  }

  /** 다시 시작: 페이지 새로고침 없이 이번 판 상태를 모두 초기화 */
  restart(): void {
    // 판 중간에 다시 시작: 그때까지 번 크레딧 정산 (이미 정산했으면 무시)
    if (this.runStarted) this.settleRun(false);
    else void this.flushSettlements();
    // 강화 · 경험치 먼저 초기화 → 기본 능력치(최대 체력 100 등) 복원 뒤 부활
    this.levelUp.hide();
    this.extractUI.hide();
    this.rewards.clear();
    this.upgrades.reset();
    this.experience.reset();
    this.orbs.reset();
    this.combat.reset();
    // 무기: 기본 장비(AR-12 · P9 · 나이프) · 숙련도 · 탄약 초기화
    // 무기고: 출격 전에 고른 총 2정 · 근접 1개 + 영구 강화 단계
    const pd = this.profile.data;
    this.weapons.setLoadout(pd.gunLoadout, pd.meleeLoadout, pd.weaponLevels);
    this.weapons.reset();
    this.melee.reset();
    this.player.revive(this.world.spawnPoint);
    this.model.setDead(false);
    this.projectiles.clear();
    this.effects.clear();
    this.zombies.reset();
    this.enemyShots.clear();
    this.telegraphs.clear();
    this.hazards.clear();
    this.tactical.reset(normalizeLoadout(this.profile.data.tactical, this.profile.data.tacticalOwned));
    this.orbit.reset();
    Object.assign(this.special, { streak: 0, streakT: 0, bursts: 0, chains: 0, leeched: 0 });
    this.pendingBursts.length = 0;
    this.pendingChains.length = 0;
    this.gunLeechBudget = 10;
    this.bossFight.clear();
    this.runAchievements.length = 0;
    this.bosses.reset();
    this.env.reset();
    this.specials.reset();
    this.supplyPicked = 0;
    this.eventCredits = 0;
    this.finalBossId = -1;
    this.lastBossReward = null;
    this.ui.setBoss(null);
    this.ui.hideAlert();
    this.damageNumbers.clear();
    this.audio.setMood('calm');
    this.hitFx = 0;
    this.shotsFx = 0;
    this.bossChoices.length = 0;
    this.eliteRewards = 0;
    this.lastEliteReward = -1e9;
    this.lifestealBudget = LIFESTEAL_PER_SEC;
    this.threats.clear();
    this.time = 0;
    this.lastShotTime = -10;
    this.lastRun = null;
    this.spread = 0;
    this.gameOverDelay = 0;
    this.ui.setKills(0);
    this.gameCamera.snap(this.player.position);
    this.runStarted = false; // beginPlay 에서 웨이브 1 부터 다시
    this.beginPlay();
    // 다음 프레임을 기다리지 않고 HUD 를 바로 초기 상태로
    this.ui.setWaveStatus(this.waves.wave, this.waves.time, this.zombies.aliveCount);
    const lv = this.experience.levels;
    this.ui.setXp(lv.level, lv.xp, lv.required);
    this.ui.setUpgrades(this.upgradeSummary());
    this.ui.setLoadout(this.loadoutSlots(), this.meleeSlot());
  }

  /** 보상 시작: 로직 정지 + 대기열 맨 앞 보상 화면 */
  private enterLevelUp(): void {
    this.state = 'levelup';
    this.audio.levelUp();
    haptic('levelup');
    this.input.reset();
    this.weapon.releaseTrigger();
    this.accumulator = 0;
    this.ui.hideWaveBanner();
    this.showNextReward();
  }

  /** 대기열 맨 앞 보상을 보여 준다. 고를 것이 없는 보상은 건너뛰고, 다 끝나면 재개 */
  private showNextReward(): void {
    for (;;) {
      const r = this.rewards.current;
      if (!r || this.player.dead) { this.rewards.clear(); this.resumeFromLevelUp(); return; }
      const remaining = this.rewards.length - 1;
      if (r.kind === 'upgrade') {
        const choices = this.upgrades.rollChoices(this.upgradeContext());
        if (choices.length > 0) { this.levelUp.show(r.level, choices, remaining); return; }
      } else if (r.kind === 'boss') {
        this.showBossOffer(remaining); return;
      } else if (r.kind === 'extract') {
        this.showExtract(); return;
      } else if (r.kind === 'gun') {
        const offers = this.weapons.gunOffers();
        if (offers.length > 0) { this.showGunOffer(offers, r.level, remaining); return; }
      } else {
        const offers = this.weapons.meleeOffers();
        if (offers.length > 0) { this.showMeleeOffer(offers, r.level, remaining); return; }
      }
      this.rewards.complete(); // 고를 것이 없음 → 다음 보상
    }
  }

  /** 카드 선택 확정 (화면 · 키 입력 공통). 선택마다 한 번만 호출된다 */
  chooseUpgrade(id: string): void {
    if (this.state !== 'levelup' || this.rewards.current?.kind !== 'upgrade') return;
    this.upgrades.apply(id);
    this.rewards.complete();
    this.showNextReward();
  }

  /**
   * 무기 보상 결정. 총기: value = 교체할 슬롯 ("0" | "1"), 근접: value = "equip". id 가 null 이면 거절.
   */
  decideWeaponReward(id: string | null, value: string | null): void {
    const r = this.rewards.current;
    if (this.state !== 'levelup' || !r || r.kind === 'upgrade' || r.kind === 'extract') return;
    if (r.kind === 'boss') {
      this.rewards.complete(); // 먼저 완료 처리 → 보상이 두 번 지급되지 않음
      this.applyBossChoice(id ?? 'heal');
      this.showNextReward();
      return;
    }
    if (id && r.kind === 'gun' && (value === '0' || value === '1')) {
      const old = GUNS[this.weapons.slots[Number(value) as 0 | 1]].name;
      if (this.weapons.equipGun(id as GunId, Number(value) as 0 | 1)) this.ui.toast(L(`${GUNS[id as GunId].name} 장착 (${old} 해제)`, `${GUNS[id as GunId].name} equipped (${old} dropped)`));
    } else if (id && r.kind === 'melee') {
      const old = MELEE[this.weapons.meleeId].name;
      if (this.weapons.equipMelee(id as MeleeId)) this.ui.toast(L(`${MELEE[id as MeleeId].name} 장착 (${old} 해제)`, `${MELEE[id as MeleeId].name} equipped (${old} dropped)`));
    }
    this.rewards.complete();
    this.showNextReward();
  }

  /** 보스 처치 보상 선택지 (체력 회복 · 숙련도 · 추가 강화 중 하나) */
  private showBossOffer(remaining: number): void {
    const R = BOSS_CHOICES;
    const w = this.weapons;
    const offers: WeaponOffer[] = [
      {
        id: 'heal', name: L('응급 수혈', 'Blood Transfusion'), role: L(`체력 ${R.heal} 회복 (최대 체력까지)`, `Restore ${R.heal} health (up to max)`), color: '#6fcf5a', label: L('회복', 'Heal'),
        stats: [[L('현재 체력', 'Health now'), `${Math.ceil(this.player.health)} / ${this.player.maxHealth}`, ''], [L('회복 후', 'After'), `${Math.min(this.player.maxHealth, Math.ceil(this.player.health + R.heal))}`, 'up']],
        actions: [{ label: L('선택', 'Choose'), value: 'pick' }],
      },
      {
        id: 'mastery', name: L('전투 경험', 'Combat Experience'), role: L(`장착한 총기 2종 숙련도 +${R.gunMastery} · 근접 +${R.meleeMastery}`, `Both equipped guns +${R.gunMastery} mastery · melee +${R.meleeMastery}`), color: '#f0b03a', label: L('숙련도', 'Mastery'),
        stats: [
          [GUNS[w.slots[0]].name, `Lv ${w.gunMastery.level(w.slots[0])}`, ''],
          [GUNS[w.slots[1]].name, `Lv ${w.gunMastery.level(w.slots[1])}`, ''],
          [MELEE[w.meleeId].name, `Lv ${w.meleeMastery.level(w.meleeId)}`, ''],
        ],
        actions: [{ label: L('선택', 'Choose'), value: 'pick' }],
      },
      {
        id: 'upgrade', name: L('추가 강화', 'Extra Upgrade'), role: L('강화 카드를 한 번 더 선택합니다', 'Pick one more upgrade card'), color: '#a855f7', label: L('강화', 'Upgrade'),
        stats: [[L('보유 강화', 'Upgrades owned'), String(this.upgrades.ownedCount), '']],
        actions: [{ label: L('선택', 'Choose'), value: 'pick' }],
      },
    ];
    this.levelUp.showOffer('BOSS REWARD', L('보스 처치 보상 · 하나를 고르세요 (1 · 2 · 3 키)', 'Boss reward · choose one (keys 1 · 2 · 3)'), offers, '', remaining, false);
  }

  private applyBossChoice(id: string): void {
    const R = BOSS_CHOICES;
    const w = this.weapons;
    if (id === 'mastery') {
      for (const g of w.slots) w.addMastery('gun', g, R.gunMastery);
      w.addMastery('melee', w.meleeId, R.meleeMastery);
      this.ui.toast(L('보스 보상: 숙련도 경험치 획득', 'Boss reward: mastery XP'));
    } else if (id === 'upgrade') {
      this.rewards.addUpgrade(this.experience.levels.level);
      this.ui.toast(L('보스 보상: 추가 강화 1회', 'Boss reward: 1 extra upgrade'));
    } else {
      const healed = this.player.heal(R.heal * this.rules.bossHealMul);
      this.ui.toast(L(`보스 보상: 체력 +${Math.round(healed)}`, `Boss reward: +${Math.round(healed)} health`));
    }
    this.bossChoices.push(id);
  }

  private showGunOffer(ids: GunId[], level: number, remaining: number): void {
    const w = this.weapons;
    const statOf = (id: GunId) => computeGunStats(GUNS[id], w.mods, w.gunMastery.bonus(id));
    const cur = w.slots.map(statOf);
    const offers: WeaponOffer[] = ids.map((id) => {
      const st = statOf(id);
      const best = (v: number, key: 'dps' | 'mag' | 'reload') => {
        const others = cur.map((c) => (key === 'dps' ? c.damage * c.pellets * c.fireRate : key === 'mag' ? c.magazineSize : c.reloadTime));
        const better = key === 'reload' ? v < Math.min(...others) : v > Math.max(...others);
        const worse = key === 'reload' ? v > Math.max(...others) : v < Math.min(...others);
        return better ? 'up' : worse ? 'down' : '';
      };
      const dps = st.damage * st.pellets * st.fireRate;
      return {
        id, name: GUNS[id].name, role: GUNS[id].role, color: '#e0452f', label: L(`Lv ${w.gunMastery.level(id)} 숙련`, `Mastery Lv ${w.gunMastery.level(id)}`),
        stats: [
          [L('피해', 'Damage'), st.pellets > 1 ? `${round1(st.damage)} × ${st.pellets}` : round1(st.damage), ''],
          [L('발사 속도', 'Fire rate'), L(`${round1(st.fireRate)}/초 · ${st.auto ? '자동' : '반자동'}`, `${round1(st.fireRate)}/s · ${st.auto ? 'auto' : 'semi'}`), ''],
          [L('초당 화력', 'DPS'), String(Math.round(dps)), best(dps, 'dps')],
          [L('탄창', 'Magazine'), String(st.magazineSize), best(st.magazineSize, 'mag')],
          [L('재장전', 'Reload'), `${st.reloadTime.toFixed(1)}${L('초', 's')}`, best(st.reloadTime, 'reload')],
          [L('사거리', 'Range'), GUNS[id].rangeLabel, ''],
        ],
        actions: [0, 1].map((slot) => ({ label: L(`슬롯 ${slot + 1} 교체 (${GUNS[w.slots[slot]].name} 해제)`, `Replace slot ${slot + 1} (${GUNS[w.slots[slot]].name})`), value: String(slot) })),
      };
    });
    const eq = w.slots.map((id, i) => {
      const c = cur[i];
      const dmg = c.pellets > 1 ? `${round1(c.damage)}×${c.pellets}` : round1(c.damage);
      return L(`<b>[${i + 1}] ${GUNS[id].name}</b> 피해 ${dmg} · ${round1(c.fireRate)}/초 · 초당 ${Math.round(c.damage * c.pellets * c.fireRate)} · 탄창 ${c.magazineSize} · 장전 ${c.reloadTime.toFixed(1)}초`,
        `<b>[${i + 1}] ${GUNS[id].name}</b> Dmg ${dmg} · ${round1(c.fireRate)}/s · DPS ${Math.round(c.damage * c.pellets * c.fireRate)} · Mag ${c.magazineSize} · Reload ${c.reloadTime.toFixed(1)}s`);
    }).join('<br>');
    this.levelUp.showOffer('NEW FIREARM', L(`레벨 ${level} 보상 · 새 총기를 장착할 슬롯을 고르세요`, `Level ${level} reward · choose a slot for the new gun`), offers, L(`현재 장착 — ${eq}`, `Equipped — ${eq}`), remaining);
  }

  private showMeleeOffer(ids: MeleeId[], level: number, remaining: number): void {
    const w = this.weapons;
    const statOf = (id: MeleeId) => computeMeleeStats(MELEE[id], w.mods, w.meleeMastery.bonus(id));
    const cur = statOf(w.meleeId);
    const cmp = (v: number, c: number, lowerBetter = false) => (v === c ? '' : (v > c) !== lowerBetter ? 'up' : 'down');
    const offers: WeaponOffer[] = ids.map((id) => {
      const st = statOf(id);
      return {
        id, name: MELEE[id].name, role: MELEE[id].role, color: '#ffb347', label: L(`Lv ${w.meleeMastery.level(id)} 숙련`, `Mastery Lv ${w.meleeMastery.level(id)}`),
        stats: [
          [L('피해', 'Damage'), round1(st.damage), cmp(st.damage, cur.damage)],
          [L('공격 간격', 'Interval'), `${st.interval.toFixed(2)}${L('초', 's')}`, cmp(st.interval, cur.interval, true)],
          [L('사거리', 'Reach'), st.range.toFixed(1), cmp(st.range, cur.range)],
          [L('공격 각도', 'Arc'), `${st.arcDeg}°`, cmp(st.arcDeg, cur.arcDeg)],
          [L('최대 대상', 'Max targets'), String(st.maxTargets), cmp(st.maxTargets, cur.maxTargets)],
          [L('넉백', 'Knockback'), st.knockback.toFixed(1), cmp(st.knockback, cur.knockback)],
        ],
        actions: [{ label: L(`장착 (${MELEE[w.meleeId].name} 해제)`, `Equip (drop ${MELEE[w.meleeId].name})`), value: 'equip' }],
      };
    });
    const eq = L(`<b>[F] ${MELEE[w.meleeId].name}</b> 피해 ${round1(cur.damage)} · 간격 ${cur.interval.toFixed(2)}초 · 사거리 ${cur.range.toFixed(1)} · ${cur.arcDeg}° · 최대 ${cur.maxTargets}마리`,
      `<b>[F] ${MELEE[w.meleeId].name}</b> Dmg ${round1(cur.damage)} · ${cur.interval.toFixed(2)}s · reach ${cur.range.toFixed(1)} · ${cur.arcDeg}° · up to ${cur.maxTargets}`);
    this.levelUp.showOffer('NEW MELEE WEAPON', L(`레벨 ${level} 보상 · 근접 무기를 교체하거나 거절하세요`, `Level ${level} reward · swap your melee weapon or skip`), offers, L(`현재 장착 — ${eq}`, `Equipped — ${eq}`), remaining);
  }

  /** 결과 화면용 장착 무기 요약 */
  private loadoutText(): string {
    const w = this.weapons;
    return `${GUNS[w.slots[0]].name} · ${GUNS[w.slots[1]].name} · ${MELEE[w.meleeId].name}`;
  }

  private resumeFromLevelUp(): void {
    this.levelUp.hide();
    if (this.contextLost) { this.setState('paused', L('그래픽 장치를 복구하는 중입니다...', 'Restoring the graphics device...')); this.ui.setResumeEnabled(false, L('복구 중...', 'Restoring...')); return; }
    this.setState('playing');
  }

  private upgradeContext(): UpgradeContext {
    return { health: this.player.health, maxHealth: this.player.maxHealth, level: (id) => this.upgrades.level(id), tacticalSlots: this.tactical.kit.slots };
  }

  /** 강화 보정값 → 실제 시스템에 반영 (무기 최종 능력치는 무기 기본값에서 다시 계산) */
  private applyStats(st: PlayerStats): void {
    // 아드레날린 (전술 보급품): 지속 중 이동 · 발사 속도 보너스
    const adr = this.tactical.extra.adrenaline.active ? (TACTICAL.adrenaline.boost ?? 0.3) : 0;
    this.adrenalineOn = adr > 0;
    this.weapons.setMods(adr ? { ...st, fireRatePct: st.fireRatePct + adr } : st);
    this.player.moveSpeed = st.moveSpeed * (1 + this.gear.move) * (1 + adr);
    this.player.setMaxHealth(st.maxHealth + this.gear.maxHp);
    this.player.damageReduction = st.damageReduction;
    this.experience.multiplier = st.xpMultiplier;
    this.orbit.count = st.orbitCount;
    this.tactical.droneRateMul = 1 + st.droneRatePct;
  }

  /** 레벨업 특수 능력 진행 (고정 스텝마다) */
  private stepSpecials(dt: number): void {
    const st = this.upgrades.stats;
    if (this.tactical.extra.adrenaline.active !== this.adrenalineOn) this.applyStats(st);
    const sp = this.special;
    if (sp.streakT > 0) { sp.streakT -= dt; if (sp.streakT <= 0) sp.streak = 0; }
    this.gunLeechBudget = Math.min(10, this.gunLeechBudget + 10 * dt);
    const spec = this.upSpec;
    // 방어 구체
    if (this.orbit.count > 0) {
      this.orbit.step(dt, this.player.position.x, this.player.position.z, this.player.dead, this.zombies.zombies, (zb, dx, dz) => {
        spec.attackId = this.combat.nextAttackId();
        spec.sourceId = 'upgrade:orb';
        spec.damage = ORBIT_GUARD.damage;
        spec.knockback = ORBIT_GUARD.knockback;
        spec.point.set(zb.position.x, 1.1, zb.position.z);
        spec.direction.set(dx, 0, dz);
        if (spec.direction.lengthSq() < 1e-6) spec.direction.set(0, 0, 1);
        spec.direction.normalize();
        this.combat.apply(zb, spec);
      });
    }
    // 전격 탄: 맞은 적 주변 4m 안 가장 가까운 2마리
    const chains = this.pendingChains.splice(0);
    for (const c of chains) {
      const fx = c.from.position.x, fz = c.from.position.z;
      const near: { z: Zombie; d: number }[] = [];
      for (const zb of this.zombies.zombies) {
        if (!zb.alive || zb === c.from) continue;
        const d = Math.hypot(zb.position.x - fx, zb.position.z - fz);
        if (d <= 4) near.push({ z: zb, d });
      }
      near.sort((a, b) => a.d - b.d);
      for (const { z: zb } of near.slice(0, 2)) {
        this.effects.bolt(fx, 1.2, fz, zb.position.x, 1.2, zb.position.z);
        spec.attackId = this.combat.nextAttackId();
        spec.sourceId = 'upgrade:chain';
        spec.damage = c.dmg;
        spec.knockback = 0.6;
        spec.point.set(zb.position.x, 1.2, zb.position.z);
        spec.direction.set(zb.position.x - fx, 0, zb.position.z - fz).normalize();
        this.combat.apply(zb, spec);
        sp.chains++;
      }
    }
    // 시체 폭발 (폭발로 죽은 좀비는 다시 터지지 않음: sourceId 로 구분)
    const bursts = this.pendingBursts.splice(0);
    for (const b of bursts) {
      sp.bursts++;
      this.effects.shockwave(b.x, b.z, 2.5, 0xff8a3a, 0.35, 0.6);
      this.v3.set(b.x, 0.4, b.z);
      this.effects.dustBurst(this.v3, 1.2);
      for (let i = 0; i < 4; i++) this.effects.trailPuff(b.x + (Math.random() - 0.5), 0.5 + Math.random() * 0.6, b.z + (Math.random() - 0.5));
      if (this.time - this.lastBurstSound > 0.15) { this.audio.explosion(); this.lastBurstSound = this.time; }
      spec.attackId = this.combat.nextAttackId();
      spec.sourceId = 'upgrade:blast';
      spec.knockback = 4;
      for (const zb of this.zombies.zombies) {
        if (!zb.alive) continue;
        const d = Math.hypot(zb.position.x - b.x, zb.position.z - b.z);
        if (d > 2.5 + (zb.stats.kind === 'boss' ? 1 : 0.3)) continue;
        spec.damage = 45;
        spec.point.set(zb.position.x, 1.1, zb.position.z);
        spec.direction.set(zb.position.x - b.x, 0, zb.position.z - b.z);
        if (spec.direction.lengthSq() < 1e-6) spec.direction.set(0, 0, 1);
        spec.direction.normalize();
        this.combat.apply(zb, spec);
      }
    }
    void st;
  }

  private upgradeSummary(): { icon: string; name: string; level: number; color: string; label: string }[] {
    const out = [];
    for (const u of UPGRADES) {
      const l = this.upgrades.level(u.id);
      if (l > 0) out.push({ icon: u.icon, name: u.name, level: l, color: RARITY_INFO[u.rarity].color, label: u.format(l) });
    }
    return out;
  }

  pause(reason: string): void {
    if (this.state !== 'playing') return;
    this.setState('paused', reason);
  }

  // ── 조작 동작 (키보드 · 터치 버튼 공통)

  /** 재장전 (R · 재장전 버튼) */
  actReload(): void {
    if (this.state === 'playing' && !this.melee.busy && !this.weapons.switching) this.weapon.requestReload();
  }

  /**
   * 근접 공격 (F · 근접 버튼)
   * @param auto 자동 타겟팅 (모바일 근접 버튼 + 설정 켬). PC F 키는 마우스 조준 방향 그대로
   */
  actMelee(auto = false): void {
    if (this.state === 'playing' && !this.player.dead) this.melee.tryAttack(auto ? this.player.position : null);
  }

  /** 총기 슬롯 선택 (1 · 2 · 슬롯 버튼) */
  actSlot(n: 0 | 1): void {
    if (this.state === 'playing' && this.weapons.selectSlot(n, this.melee.busy)) this.audio.weaponSwitch();
  }

  /** 마지막으로 렌더러 · 카메라에 적용한 표시 크기 (CSS px) */
  private viewW = 0;
  private viewH = 0;

  /**
   * 렌더러 버퍼 크기 · 카메라 종횡비를 캔버스의 실제 표시 크기에 맞춘다.
   * 캔버스 CSS 는 화면을 꽉 채우므로(100%) 버퍼와 카메라 비율이 같으면 늘어나지 않는다.
   * 크기가 그대로면 아무것도 하지 않음 (매 프레임 호출해도 비용 없음).
   */
  syncViewport(force = false): void {
    const c = this.canvas;
    const w = Math.round(c.clientWidth || window.innerWidth);
    const h = Math.round(c.clientHeight || window.innerHeight);
    if (w <= 0 || h <= 0) return;
    if (!force && w === this.viewW && h === this.viewH) return;
    this.viewW = w;
    this.viewH = h;
    this.maxRatio = this.ratioCap();
    this.pixelRatio = Math.min(this.pixelRatio, this.maxRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.gameCamera.resize(w / h); // 종횡비 · 세로 화면 구성 · updateProjectionMatrix
    if (this.state !== 'playing') this.renderFrame(0, 1);
  }

  /** 조작 방식(자동 · 터치 · 키보드마우스) 적용: 화면 구성 · 커서 · 해상도 상한 */
  applyControlMode(): void {
    this.touchMode = resolveTouch(this.settings.controls);
    setWebHaptics(this.touchMode);
    this.touch.setEnabled(this.touchMode);
    this.touch.setVisible(this.touchMode && this.state === 'playing');
    document.getElementById('app')?.classList.toggle('touch', this.touchMode);
    document.body.classList.toggle('touch', this.touchMode);
    this.ui.setControls(this.settings.controls, this.touchMode);
    this.input.reset();
    if (this.quality) {
      this.maxRatio = this.ratioCap();
      this.applyPixelRatio(Math.min(this.pixelRatio, this.maxRatio));
    }
  }

  /**
   * 렌더 배율 상한. 모바일은 화면(CSS px)이 작아 같은 배율에서 픽셀 수가 PC 의 1/4~1/6 이므로
   * 너무 흐려지지 않게 품질별 모바일 상한을 따로 쓴다.
   */
  private ratioCap(): number {
    const q = QUALITY_PRESETS[this.quality];
    return Math.min(window.devicePixelRatio, this.touchMode ? q.mobilePixelRatio : q.maxPixelRatio);
  }

  dispose(): void {
    this.stop();
    for (const fn of this.cleanups) fn();
    this.input.dispose();
    this.projectiles.dispose();
    this.effects.dispose();
    this.zombieRenderer.dispose();
    this.zombieModels.dispose();
    this.enemyShots.dispose();
    this.telegraphs.dispose();
    this.hazards.dispose();
    this.model.dispose();
    this.world.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }

  /** 현재 렌더 배율 (동적 해상도) */
  pixelRatio = Math.min(window.devicePixelRatio, RENDER_CONFIG.maxPixelRatio);
  private maxRatio = this.pixelRatio;
  private perfTime = 0;
  private perfFrames = 0;
  private perfGood = 0;
  /** 해상도를 낮춰도 FPS 가 안 오르면 (화면 크기가 병목이 아님) 한동안 낮추지 않는다 */
  private resLock = 0;
  private lastDrop: { from: number; fps: number } | null = null;
  fps = 0;

  private applyPixelRatio(r: number): void {
    this.pixelRatio = r;
    this.renderer.setPixelRatio(r);
    // 버퍼 크기는 반드시 캔버스 실제 표시 크기(카메라 종횡비와 같은 값)로.
    // window.innerWidth/innerHeight 는 모바일 브라우저 주소창 등으로 표시 영역과 다를 수 있어 화면이 늘어난다
    const w = this.viewW || Math.round(this.canvas.clientWidth || window.innerWidth);
    const h = this.viewH || Math.round(this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
  }

  /** 1초마다 평균 FPS 를 보고 렌더 배율을 조절한다 */
  private adaptResolution(frameDt: number): void {
    const d = RENDER_CONFIG.dynamicResolution;
    if (!d.enabled || frameDt <= 0) return;
    this.perfTime += frameDt;
    this.perfFrames++;
    if (this.perfTime < 1) return;
    const fps = this.perfFrames / this.perfTime;
    this.fps = fps;
    this.perfTime = 0;
    this.perfFrames = 0;
    if (this.resLock > 0) this.resLock--;

    // 직전에 낮춘 효과 확인: 8% 도 안 좋아졌으면 되돌리고 30초간 낮추지 않음
    if (this.lastDrop) {
      const drop = this.lastDrop;
      this.lastDrop = null;
      if (fps < drop.fps * 1.08) {
        this.applyPixelRatio(drop.from);
        this.resLock = 30;
        return;
      }
    }
    if (fps < d.lowFps && this.pixelRatio > d.minPixelRatio && this.resLock === 0) {
      this.lastDrop = { from: this.pixelRatio, fps };
      this.applyPixelRatio(Math.max(d.minPixelRatio, this.pixelRatio - d.step));
      this.perfGood = 0;
    } else if (fps >= d.highFps && this.pixelRatio < this.maxRatio) {
      // 올릴 때는 신중하게: 5초 연속 여유가 있을 때만
      if (++this.perfGood >= 5) { this.applyPixelRatio(Math.min(this.maxRatio, this.pixelRatio + d.step)); this.perfGood = 0; }
    } else {
      this.perfGood = 0;
    }
  }

  private setState(next: State, reason = ''): void {
    this.state = next;
    // 상태가 바뀔 때마다 눌려 있던 입력을 버리고, 쌓인 시간을 비운다 (재개 시 순간이동 방지)
    this.input.reset();
    this.touch.reset();
    this.touch.setVisible(next === 'playing');
    this.weapon.releaseTrigger();
    this.accumulator = 0;
    this.lastFrame = -1;
    if (next === 'playing') this.ui.showScreen(null);
    else if (next === 'paused') { this.ui.showScreen('pause', reason); this.audio.suspend(); }
    else if (next === 'start') this.ui.showScreen('start');
    else if (next === 'gameover') this.ui.showScreen(null);
  }

  private wireEvents(): void {
    this.weapons.addGunListener({
      onFire: (shot) => {
        const def = GUNS[shot.stats.id];
        this.shooter.fire(shot); // 산탄 · 퍼짐 → 투사체
        this.lastShotTime = this.time;
        this.spread = Math.min(1, this.spread + 0.35 * (def.recoil / 0.09));
        this.eject.copy(shot.origin).addScaledVector(shot.direction, -0.72);
        this.eject.y += 0.05;
        this.effects.muzzleFlash(this.model.muzzleWorld(this.muzzleVis) ? this.muzzleVis : shot.origin, Math.atan2(shot.direction.x, shot.direction.z), this.eject, def.flashScale, def.id === 'bulldog', def.fx.flashTime);
        this.model.kick(def.id);
        // 화면 반동: 그릴 때만 적용 (조준 계산에는 영향 없음), 쿼터뷰라 아주 약하게
        this.gameCamera.kick(shot.direction.x, shot.direction.z, def.fx.shake);
        if (def.id === 'bulldog') this.gameCamera.shake(0.04);
        this.audio.gunshot(def.id);
        this.shotsFx++;
      },
      onReloadStart: () => this.audio.reload(this.weapon.stats.reloadTime, this.weapon.stats.id),
      onDryFire: () => this.audio.click(0.7),
    });

    // 투사체 명중 → 공통 피해 처리
    this.projectiles.onImpact = (e) => {
      if (e.target) {
        const sp = this.gunSpec;
        const m = this.weapons.mods;
        sp.attackId = e.attackId;
        sp.sourceId = e.sourceId;
        sp.damage = e.damage;
        const tac = e.sourceId.startsWith('tactical:');
        sp.critChance = tac ? 0 : m.critChance;
        if (!tac && this.special.streakT > 0) sp.damage *= 1 + Math.min(10, this.special.streak) * this.upgrades.stats.streakPct;
        sp.critMultiplier = m.critMultiplier;
        sp.knockback = e.knockback;
        sp.point.copy(e.point);
        sp.direction.copy(e.direction);
        this.combat.apply(e.target, sp);
      } else {
        this.effects.impactSurface(e.point, e.normal, GUNS[e.sourceId as GunId]?.fx.impactScale ?? 1, e.surface);
        if (Math.hypot(e.point.x - this.player.position.x, e.point.z - this.player.position.z) < 18) this.audio.ricochet();
      }
    };

    // 공통 피해 결과: 이펙트 · 숙련도 · 처치 · 흡혈
    this.combat.onHit = (r) => {
      const melee = r.spec.kind === 'melee';
      // 피해가 실제로 들어간 경우에만 여기로 온다 → 명중 효과 · 숫자 · 소리는 판정과 항상 일치
      this.hitFx++;
      if (melee) {
        const heavy = r.spec.knockback >= 4;
        this.effects.meleeHit(r.spec.point, r.spec.direction, heavy);
        this.audio.meleeHit(r.spec.sourceId, r.crit);
        if (heavy) this.gameCamera.shake(r.spec.sourceId === 'axe' || r.spec.sourceId === 'sledge' ? 0.09 : 0.07);
      } else {
        this.effects.impactFlesh(r.spec.point, r.spec.direction, GUNS[r.spec.sourceId as GunId]?.fx.impactScale ?? 1);
      }
      if (r.crit) this.effects.critSpark(r.spec.point);
      const boss = r.target instanceof Zombie && r.target.stats.kind === 'boss';
      if (this.settings.damageNumbers) this.damageNumbers.add(r.spec.point.x, r.spec.point.y + 0.6 + (boss ? 2 : 0), r.spec.point.z, r.dealt, r.crit ? 'crit' : boss ? 'boss' : melee ? 'melee' : 'normal', r.target);
      if (!r.spec.sourceId.startsWith('tactical:') && !r.spec.sourceId.startsWith('upgrade:')) this.weapons.addMastery(r.spec.kind, r.spec.sourceId, r.dealt);
      if (r.target instanceof Zombie) this.zombies.notifyDamaged(r.target);
      if (r.killed && melee && this.weapons.meleeStats.lifesteal > 0) {
        // 흡혈: 초당 회복 상한 (근접 속도 + 흡혈 조합이 무적이 되지 않게)
        const amount = Math.min(this.weapons.meleeStats.lifesteal, this.lifestealBudget);
        if (amount > 0) { this.player.heal(amount); this.lifestealBudget -= amount; }
      }
      // 레벨업 특수 능력 (플레이어 총으로 맞힌 경우만: 전술 · 특수 피해는 다시 터지지 않음)
      const playerGun = !melee && !!GUNS[r.spec.sourceId as GunId];
      const st = this.upgrades.stats;
      if (r.target instanceof Zombie) {
        if (playerGun && st.chainChance > 0 && Math.random() < st.chainChance) this.pendingChains.push({ from: r.target, dmg: r.dealt * 0.4 });
        if (r.killed && r.target.stats.kind !== 'boss' && r.spec.sourceId !== 'upgrade:blast' && st.killBlastChance > 0 && Math.random() < st.killBlastChance) this.pendingBursts.push({ x: r.target.position.x, z: r.target.position.z });
      }
      if (r.killed && playerGun) {
        if (st.streakPct > 0) { this.special.streak = Math.min(10, (this.special.streakT > 0 ? this.special.streak : 0) + 1); this.special.streakT = 3; }
        if (st.gunLifesteal > 0) {
          const amount = Math.min(st.gunLifesteal, this.gunLeechBudget);
          if (amount > 0) { this.player.heal(amount); this.gunLeechBudget -= amount; this.special.leeched += amount; }
        }
      }
      if (!r.killed) {
        this.ui.flashHit(false, r.crit);
        if (!melee) this.audio.hit(r.crit);
      }
    };

    this.melee.onSwingStart = (id) => this.audio.swing(id);
    this.melee.onSwingHit = (o, range, arc) => {
      const def = MELEE[this.melee.swingId];
      this.effects.meleeArc(o.x, o.z, o.yaw, range, arc, def.trailColor, def.style);
    };
    this.weapons.gunMastery.onLevelUp = (id, lv) => this.ui.toast(L(`${GUNS[id as GunId].name} 숙련도 Lv.${lv} — 피해 +${(lv - 1) * 5}%`, `${GUNS[id as GunId].name} mastery Lv.${lv} — damage +${(lv - 1) * 5}%`));
    this.weapons.meleeMastery.onLevelUp = (id, lv) => this.ui.toast(L(`${MELEE[id as MeleeId].name} 숙련도 Lv.${lv} — 피해 +${(lv - 1) * 5}%`, `${MELEE[id as MeleeId].name} mastery Lv.${lv} — damage +${(lv - 1) * 5}%`));
    this.experience.onLevelUp = (ups) => {
      const lv = this.experience.levels;
      for (let l = lv.level - ups + 1; l <= lv.level; l++) this.rewards.addLevel(l);
      lv.pending = 0; // 보상은 대기열이 관리
    };

    this.model.onMagazineDrop = (p, yaw) => {
      this.effects.debris.spawn({
        x: p.x, y: p.y, z: p.z, vx: Math.sin(yaw) * 0.6, vy: -0.5, vz: Math.cos(yaw) * 0.6,
        life: 3, size: 1, endScale: 1, gravity: 16, bounce: 0.25, spin: 6, shape: [0.045, 0.17, 0.08],
        color: new THREE.Color(0.12, 0.13, 0.14),
      });
    };

    // 좀비 처치 · 플레이어 피격 · 사망
    this.zombies.onKilled = (z) => {
      this.dropXp(z);
      this.effects.zombieDeath(z.position, z.stats.appearance.scale);
      this.effects.killPop(z.position, z.stats.appearance.scale, z.stats.elite);
      this.audio.bodyFall();
      this.ui.flashHit(true);
      this.ui.setKills(this.zombies.kills);
      if (z.stats.kind === 'boss') this.rewardBoss(z);
      else if (z.stats.elite) this.rewardElite(z);
      // 전술 보급품 획득: 일반 처치 낮은 확률 · 엘리트 추가 확률 (고른 2종에만)
      if (z.stats.kind !== 'boss' && !this.player.dead) {
        const chance = TACTICAL_DROP.killChance + (z.stats.elite ? TACTICAL_DROP.eliteChance : 0);
        if (Math.random() < chance) this.grantTactical(L('처치 보상', 'kill drop'));
      }
    };
    this.zombies.onSpawned = (z) => {
      if (z.stats.elite) { this.ui.toast(L(`⚠ ${z.stats.name} 출현!`, `⚠ ${z.stats.name} incoming!`)); this.audio.eliteStinger(); }
    };
    this.bosses.onSpawn = (boss, wave, index) => {
      this.bossIndexById.set(boss.id, index);
      this.bossFight.set(boss.id, { t0: this.time, dmg0: this.player.damageTaken, p2: false });
      this.bossWaveById.set(boss.id, wave);
      const final = isFinalBossSpawn(this.rules.finalWave, wave, this.finalBossId);
      if (final) this.finalBossId = boss.id;
      const bt = boss.stats.boss?.type ?? 'brute';
      const hint = bt === 'reaper' ? L('3연속 베기 · 도약 공격', 'triple slash · leap') : bt === 'plague' ? L('독 투사체 · 독 장판', 'toxic shots · toxic pools') : L('돌진 · 지면 강타', 'charge · ground slam');
      this.ui.toast(L(`${boss.stats.name} — ${hint}. 공격 뒤 빈틈(노란빛)에 약점 노출`, `${boss.stats.name} — ${hint}. Weak point exposed after attacks (yellow glow)`));
      this.ui.showAlert(boss.stats.name, final ? L(`WAVE ${wave} · 최종 보스 — 처치하면 승리`, `WAVE ${wave} · FINAL BOSS — kill it to win`) : index > 1 ? L(`WAVE ${wave} · 강화 보스 (${index}번째)`, `WAVE ${wave} · EMPOWERED BOSS (#${index})`) : L(`WAVE ${wave} · 보스 등장`, `WAVE ${wave} · BOSS INCOMING`), 'boss');
      this.audio.bossAppear();
      haptic('boss');
      this.effects.dustBurst(boss.position, 3);
      this.gameCamera.shake(0.25);
    };
    this.zombies.events = {
      canSpit: () => this.enemyShots.canFire() && !this.tactical.extra.inSmoke(this.player.position.x, this.player.position.z),
      spit: (z, x, y, zz, dx, dz, speed, radius, damage) => {
        if (this.enemyShots.fire(x, y, zz, dx, dz, speed, radius, damage, (z.stats.ranged?.range ?? 12) + 2, `zombie:${z.stats.id}`)) this.audio.spit();
      },
      emit: (type, z, value = 0) => this.onEnemyEvent(type, z, value),
      // 보스 독성 투사체 (스피터 발사 제한과 별개) · 독성 장판
      bossSpit: (z, x, y, zz, dx, dz, speed, radius, damage, splash, range) => {
        this.enemyShots.fireBoss(x, y, zz, dx, dz, speed, radius, damage, range, splash, `zombie:${z.stats.id}`);
      },
      bossPools: (z, spots, radius, delay, max) => {
        const pl = z.stats.boss?.plague;
        if (!pl) return;
        const dps = pl.poolDps * (z.stats.attackDamage / 35);
        for (const p of spots) this.hazards.spawnToxic(z.id, p.x, p.z, radius, delay, pl.poolDuration, dps, max);
      },
    };
    this.enemyShots.onImpact = (x, y, z, _wall, splash) => {
      this.effects.toxicSplash(x, y, z);
      if (splash > 0) this.effects.shockwave(x, z, splash, 0x6cff3a, 0.3, 0.45);
    };
    this.player.onDamaged = (hit) => {
      this.lastHurtAt = this.waves.time;
      this.model.noteHit(hit.direction, hit.damage);
      // 좀비 근접 공격: 발톱 자국 (독 · 환경 피해 · 원거리는 제외)
      if (!hit.special && hit.sourceId.startsWith('zombie')) this.effects.clawSlash(hit.point, hit.direction, hit.damage >= 25);
      this.ui.hurt();
      this.model.flashHurt();
      this.audio.hurt();
      haptic('hurt');
    };
    this.player.onDeath = () => {
      // 이미 판이 끝난 뒤(안전 탈출 · 승리 확정)의 사망 처리는 결과 · 정산을 바꾸지 않는다 (같은 프레임에 겹쳐도 정산 1회)
      if (this.state === 'gameover' && this.lastRun) { this.model.setDead(true); return; }
      this.state = 'gameover';
      this.input.reset();
      this.weapon.releaseTrigger();
      this.model.setDead(true);
      haptic('death');
      this.gameOverDelay = 1.3;
      // 결과 확정 (시간은 이 순간 멈춤) + 최고 기록 저장
      const run: RecordSet = { time: this.waves.time, wave: this.waves.wave, kills: this.zombies.kills, level: this.experience.levels.level };
      this.lastRun = { run, result: this.records.submit(run), victory: false };
      this.settleRun(false);
      this.rewards.clear();
      this.levelUp.hide();
      this.extractUI.hide();
      this.ui.hideWaveBanner();
      this.ui.showScreen(null);
      this.audio.setMood('gameover');
    };

    this.waves.onWaveStart = (params) => {
      this.zombies.setDifficulty(params);
      // 웨이브 완료 보상: 다음 웨이브가 시작될 때 전술 보급품 하나
      if (params.wave > 1 && this.runId && !this.player.dead) for (let i = 0; i < TACTICAL_DROP.waveReward; i++) this.grantTactical(L(`웨이브 ${params.wave - 1} 완료`, `Wave ${params.wave - 1} cleared`));
      this.ui.showWaveBanner(params.wave);
      if (this.upgrades.stats.waveSentry && this.runId && !this.player.dead) this.tactical.deploySentry(this.player);
      this.bosses.onWave(params.wave, this.zombies);
      // 특수 이벤트: 웨이브 3부터 일반 웨이브 시작 때 확률로. 보스가 아직 살아 있으면 폭주 · 변이는 제외
      if (this.runId) this.specials.onWave(params.wave, isBossWave(params.wave, BOSS_CONFIG.firstWave, BOSS_CONFIG.every), (k) => !(this.zombies.boss && (k === 'horde' || k === 'mutation')));
    };

    this.input.onPointerMove = (x, y) => this.ui.moveCursor(x, y);
    // 조작 동작은 키보드와 터치 버튼이 같은 함수를 부른다 (규칙 중복 없음)
    this.input.onPress('KeyR', () => this.actReload());
    // 근접 공격: 누를 때마다 한 번 (키 반복은 InputManager 가 무시)
    this.input.onPress('KeyF', () => this.actMelee());
    // 전술 보급품: Q · E (터치는 왼쪽 조이스틱 위 버튼)
    this.input.onPress('KeyQ', () => this.actTactical(0));
    this.input.onPress('KeyE', () => this.actTactical(1));
    this.touch.onReload = () => this.actReload();
    this.touch.onMelee = () => this.actMelee(this.settings.meleeAutoTarget);
    this.touch.onSlot = (i) => this.actSlot(i);
    this.touch.onPause = () => this.pause(L('일시정지했습니다.', 'Game paused.'));
    this.input.onWheel = () => {
      if (this.state === 'playing' && this.weapons.cycle(this.melee.busy)) this.audio.weaponSwitch();
    };
    this.input.onPress('Escape', () => {
      if (this.state === 'playing') this.pause(L('ESC 키로 일시정지했습니다.', 'Paused with ESC.'));
    });
    this.input.onPress('F3', () => this.debug.toggle());
    // 숫자 1 · 2 · 3: 플레이 중에는 총기 슬롯, 보상 화면에서는 강화 카드
    ['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'].forEach((code) => {
      const n = Number(code.slice(-1)) - 1;
      this.input.onPress(code, () => {
        if (this.state === 'levelup') this.levelUp.select(n);
        else if (n < 2) this.actSlot(n as 0 | 1);
      });
    });
    this.levelUp.onChoose = (choice) => this.chooseUpgrade(choice.def.id);
    this.levelUp.onOffer = (id, value) => this.decideWeaponReward(id, value);
    this.extractUI.onChoose = (extract) => this.chooseExtraction(extract);
    this.upgrades.onStatsChanged = (st) => this.applyStats(st);
    this.upgrades.onInstantEffect = (def) => {
      if (def.effect === 'heal') this.player.heal(def.value);
      if (def.effect === 'maxHealth') this.player.heal(def.value); // 강인함: 최대 체력 +20 과 함께 20 회복
    };
    this.input.onPress('KeyM', () => { this.audio.muted = !this.audio.muted; this.ui.setAudioSettings(this.audio.settings); this.ui.toast(this.audio.muted ? L('소리 끔', 'Sound off') : L('소리 켬', 'Sound on')); });

    // 모바일은 가로 · 세로 모두 지원 (방향을 고정하지 않음)
    this.ui.onStart = () => this.startRun();
    this.ui.onControls = (m) => { this.settings.controls = m; saveSettings(this.settings); this.applyControlMode(); };
    this.ui.onMenu = () => this.goToMenu();
    this.ui.onMap = (id) => { if (this.state !== 'start') return; this.settings.map = id; saveSettings(this.settings); this.loadMap(id); this.refreshMenu(); };
    this.ui.onMode = (id) => { if (this.state !== 'start' && this.state !== 'gameover') return; this.settings.mode = id; saveSettings(this.settings); this.refreshMenu(); };
    this.ui.onResume = () => { if (this.state === 'paused' && !this.contextLost) this.beginPlay(); };
    this.ui.onRestart = () => this.restart();
    this.ui.onQuality = (level) => this.setQuality(level);
    // 언어 변경: 고정 문구는 i18n 이 바꾸고, 코드로 채운 문구는 다시 채운다
    onLangChange(() => {
      this.ui.relabel();
      this.applyControlMode();
      this.refreshMenu();
      this.ui.setQuality(this.quality);
      if (this.state === 'paused') this.ui.showScreen('pause', L('일시정지했습니다.', 'Game paused.'));
    });
    this.ui.onVolume = (kind, v) => this.audio.setVolume(kind, v);
    this.ui.onMute = (m) => { this.audio.muted = m; };
    this.ui.setAudioSettings(this.audio.settings);
    this.audio.onUnavailable = () => this.ui.toast(L('오디오 장치를 사용할 수 없어 소리 없이 진행합니다', 'No audio device available — playing without sound'));
    // 설정: 난이도는 다음 판 시작부터, 흔들림 · 데미지 숫자는 즉시
    const save = () => { saveSettings(this.settings); this.ui.setGameSettings(this.settings); };
    this.ui.onDifficulty = (id) => { if (this.state === 'playing' || this.state === 'levelup') return; this.settings.difficulty = id; save(); this.refreshMenu(); };
    this.ui.onShake = (v) => { this.settings.shake = v; this.gameCamera.shakeScale = v; save(); };
    this.ui.onMeleeAuto = (on) => { this.settings.meleeAutoTarget = on; save(); };
    this.ui.onVibration = (on) => { this.settings.vibration = on; setHapticsEnabled(on); save(); };
    this.ui.onDamageNumbers = (on) => { this.settings.damageNumbers = on; if (!on) this.damageNumbers.clear(); save(); };
    this.gameCamera.shakeScale = this.settings.shake;
    this.ui.setGameSettings(this.settings);

    const onBlur = () => this.pause(L('게임 창이 포커스를 잃어 일시정지했습니다.', 'Paused because the game window lost focus.'));
    const onVisibility = () => { if (document.hidden) this.pause(L('탭이 숨겨져 일시정지했습니다.', 'Paused because the tab was hidden.')); };
    // 화면 회전 직후 일부 모바일 브라우저는 resize 시점에 이전 크기를 알려 주므로
    // 즉시 + 조금 뒤에 다시 맞추고, 매 프레임에도 캔버스 실제 표시 크기와 비교한다 (syncViewport)
    const onResize = () => {
      this.syncViewport(true);
      window.setTimeout(() => this.syncViewport(), 250);
    };
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    this.cleanups.push(() => { window.removeEventListener('orientationchange', onResize); window.visualViewport?.removeEventListener('resize', onResize); });
    // 그래픽 장치(WebGL) 손실: 게임을 일시정지하고 브라우저가 컨텍스트를 돌려줄 때까지 기다린다.
    // three.js 가 복구 시 셰이더 · 버퍼 · 텍스처를 다시 올리므로 게임 상태는 그대로 이어서 할 수 있다.
    const onLost = (e: Event) => {
      e.preventDefault(); // 복구 허용
      this.contextLost = true;
      this.pause(L('그래픽 장치가 초기화되었습니다. 복구하는 중...', 'The graphics device was reset. Restoring...'));
      if (this.state === 'paused') this.ui.setResumeEnabled(false, L('복구 중...', 'Restoring...'));
      window.clearTimeout(this.contextTimer);
      this.contextTimer = window.setTimeout(() => {
        if (!this.contextLost) return;
        this.stop();
        this.state = 'error';
        this.touch.setVisible(false);
        this.ui.showError(L('그래픽 장치(WebGL)를 복구하지 못했습니다. 페이지를 새로고침해 주세요. (다른 탭 · 앱을 닫으면 도움이 될 수 있습니다)', 'Could not restore the graphics device (WebGL). Please reload the page. (Closing other tabs or apps may help.)'));
      }, 8000);
    };
    const onRestored = () => {
      if (this.state === 'error') return;
      this.contextLost = false;
      window.clearTimeout(this.contextTimer);
      this.syncViewport(true);
      this.setQuality(this.quality); // 그림자 · 재질 상태 다시 적용
      this.ui.setResumeEnabled(true, this.touchMode ? L('탭하여 계속', 'Tap to continue') : L('클릭하여 계속', 'Click to continue'));
      if (this.state === 'paused') this.ui.showScreen('pause', L('그래픽 장치를 복구했습니다. 계속하려면 누르세요.', 'Graphics device restored. Press to continue.'));
      this.renderFrame(0, 1);
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('resize', onResize);
    this.canvas.addEventListener('webglcontextlost', onLost);
    this.canvas.addEventListener('webglcontextrestored', onRestored);
    this.cleanups.push(() => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      this.canvas.removeEventListener('webglcontextlost', onLost);
      this.canvas.removeEventListener('webglcontextrestored', onRestored);
      window.clearTimeout(this.contextTimer);
    });
  }

  /**
   * 주변 소리 · 배경음 분위기 (프레임마다):
   * - 가까운 좀비 하나가 가끔 울음 (전체 간격 + AudioManager 중복 제한 → 여러 마리라도 동시에 몰리지 않음)
   * - 가까이 움직이는 탱커의 발소리
   * - 배경음 분위기: 보스 생존 → 보스전, 적이 많으면 전투, 아니면 평상시
   */
  private updateAmbientAudio(dt: number): void {
    const p = this.player.position;
    this.groanTimer -= dt;
    this.stepTimer -= dt;
    let near: Zombie | null = null;
    let nd = 1e9;
    let tank: Zombie | null = null;
    let td = 1e9;
    for (const z of this.zombies.zombies) {
      if (!z.alive || z.state === ZombieState.Spawn) continue;
      const d = Math.abs(z.position.x - p.x) + Math.abs(z.position.z - p.z);
      if (d < nd && z.stats.kind !== 'boss') { nd = d; near = z; }
      if (z.stats.kind === 'tank' && z.moveSpeed > 0.3 && d < td) { td = d; tank = z; }
    }
    if (this.groanTimer <= 0) {
      this.groanTimer = 1.8 + Math.random() * 2.2;
      if (near && nd < 18) {
        const pitch = near.stats.kind === 'runner' ? 1.5 : near.stats.kind === 'tank' ? 0.65 : near.stats.kind === 'exploder' ? 0.85 : 1;
        this.audio.zombieGroan(pitch, Math.max(0, 1 - nd / 18));
      }
    }
    if (tank && td < 14 && this.stepTimer <= 0) {
      this.stepTimer = 0.62;
      this.audio.tankStep(Math.max(0.2, 1 - td / 14));
    }
    const boss = this.zombies.boss;
    const alive = this.zombies.aliveCount;
    this.audio.setMood(boss ? 'boss' : alive > 10 ? 'combat' : 'calm');
    this.audio.update(dt, Math.min(1, alive / 30));
  }

  /** 환경 이벤트가 피해를 줄 대상 */
  private readonly envTargets = {
    player: null as unknown as Player,
    zombies: [] as readonly Zombie[],
    get boss(): Zombie | null { return null; },
    notifyDamaged: (_z: Zombie) => {},
  };

  /**
   * 맵 불러오기 (같은 맵이면 아무것도 안 함). 이전 맵의 메시 · 재질 · 텍스처 · 조명 · 충돌을 정리하고
   * 새 맵을 같은 충돌 세계에 만든 뒤 경로 격자를 다시 계산한다. 엔진 · 플레이어 · 무기는 그대로.
   */
  loadMap(id: MapId, force = false): void {
    if (this.world.def.id === id && !force) return;
    this.zombies.reset();
    this.enemyShots.clear();
    this.projectiles.clear();
    this.effects.clear();
    this.telegraphs.clear();
    this.hazards.clear();
    this.orbs.reset();
    // three.js 의 그림자 렌더러는 공용 깊이 재질에 마지막으로 그린 재질의 텍스처를 남겨 두어,
    // 맵 전환 직후 첫 그림자 렌더에서 이전 맵 텍스처 하나를 다시 올린다 → 몇 프레임 뒤 한 번 더 해제
    this.retiredTextures = this.world.ownedTextures();
    this.retiredFrames = 3;
    this.world.dispose();
    this.world = new World(this.scene, this.collision, MAPS[id]);
    this.applyEnv();
    this.zombies.nav.rebuild(this.collision);
    this.zombies.nav.update(this.world.spawnPoint.x, this.world.spawnPoint.z, true);
    this.env.setWorld(this.world);
    this.setQuality(this.quality);
    this.player.revive(this.world.spawnPoint);
    this.gameCamera.snap(this.player.position);
    this.world.updateShadow(this.player.position);
    this.mapLoads++;
    if (this.state !== 'playing') this.renderFrame(0, 1);
  }

  /** 메뉴의 시작 버튼: 고른 맵을 불러오고 새 판 시작 */
  startRun(): void {
    this.audio.setScene('game');
    this.loadMap(this.settings.map);
    this.restart();
  }

  /** 메인 메뉴로 (일시정지 · 결과 화면에서). 판 상태를 정리하고 시작 화면 표시 */
  goToMenu(): void {
    if (this.state === 'start') return;
    // 판 중간에 메뉴로 나가도 그때까지 번 크레딧은 정산 (이미 정산한 판이면 무시)
    if (this.runStarted) this.settleRun(false);
    else void this.flushSettlements();
    this.levelUp.hide();
    this.extractUI.hide();
    this.rewards.clear();
    this.zombies.reset();
    this.enemyShots.clear();
    this.projectiles.clear();
    this.effects.clear();
    this.telegraphs.clear();
    this.hazards.clear();
    this.threats.clear();
    this.damageNumbers.clear();
    this.env.reset();
    this.specials.reset();
    this.orbs.reset();
    this.ui.setBoss(null);
    this.ui.hideAlert();
    this.ui.hideWaveBanner();
    this.player.revive(this.world.spawnPoint);
    this.model.resetPose(); // 판 마지막 자세(걸음 · 몸 돌림 · 조준)가 메뉴 캐릭터에 굳지 않게 처음 상태로
    this.lastRun = null;
    this.gameOverDelay = 0;
    this.runStarted = false;
    this.audio.setMood('calm');
    this.audio.setScene('menu');
    this.setState('start');
    this.refreshMenu();
    this.renderFrame(0, 1);
  }

  // ── 장비 · 크레딧

  /** 완료한 웨이브 수: 지금 웨이브는 진행 중이므로 빼고, 승리면 마지막 웨이브까지 */
  private wavesDone(victory: boolean): number {
    return Math.max(0, victory ? this.waves.wave : this.waves.wave - 1);
  }

  /**
   * 판 정산 (사망 · 승리 · 메뉴로 나가기 · 다시 시작).
   * 판이 끝난 순간의 기록을 그대로 떠서(스냅숏) 정산 대기열에 넣고 저장을 시도한다.
   * - 저장에 실패하면 대기열에 남겨 두고 다음 기회(결과 화면 '다시 시도' · 메뉴 복귀 · 다시 시작 · 새 판 시작)에 같은 기록으로 다시 시도
   * - 같은 판 id 는 Profile 이 한 번만 지급 (다른 탭에서 이미 정산했어도 지급 안 함)
   * runId 는 스냅숏을 뜬 뒤 비운다 → 같은 판을 두 번 떠서 넣는 일이 없다 (판이 끝난 뒤의 값으로 다시 계산하지도 않음)
   */
  /** 난이도 크레딧 배율 (어려움 ×1.8 · 하드코어는 어려움 고정이라 같이 적용) */
  get creditMul(): number { return this.rules.mode.creditOverride ?? DIFFICULTIES[this.rules.difficultyId].creditMul; }

  private settleRun(victory: boolean, extracted = false): void {
    // 이미 스냅숏을 뜬 판(사망 · 승리 뒤 메뉴/다시 시작): 저장 실패로 남은 정산만 다시 시도
    if (!this.runId) { if (this.settlePending > 0) void this.flushSettlements(); return; }
    // 마지막 순간(최종 보스 처치 · 사망 직전)의 진행까지 반영한 뒤 정산
    this.updateContract();
    const waves = this.wavesDone(victory || extracted);
    // 위험 보너스: 마지막 순간까지 번 기본 크레딧 반영 후 장부 스냅숏 (탈출 모드만)
    this.accrueRisk(victory || extracted);
    this.pendingSettles.push({
      id: this.runId,
      summary: { kills: this.zombies.kills, waves, bosses: this.bossKills, time: this.waves.time, mul: this.creditMul },
      wave: this.waves.wave, contract: this.contractRun.completedId, fragments: this.runFragments,
      risk: this.extractionMode ? { ...this.risk.snapshot(), extracted } : null,
      event: this.eventCredits,
    });
    this.settlingId = this.runId;
    this.runId = '';
    void this.flushSettlements();
  }

  /** 정산 대기열 (저장 실패로 남은 판 · 보스 조각) */
  private readonly pendingSettles: { id: string; summary: { kills: number; waves: number; bosses: number; time: number; mul?: number }; wave: number; contract: string | null; fragments: number; risk: { secured: number; atRisk: number; extracted: boolean } | null; event: number }[] = [];
  private readonly pendingBoss: { runId: string; bossId: number; n: number }[] = [];
  /** 결과 화면에 보여 줄 판 id */
  private settlingId = '';
  /** 저장에 실패해 남은 정산이 있는지 (테스트 · 화면) */
  get settlePending(): number { return this.pendingSettles.length + this.pendingBoss.length + this.pendingAch.length; }

  /** 대기 중인 정산 · 보스 조각을 저장 시도 (다른 탭 거래와 차례로). 모두 끝나면 true */
  flushSettlements(): Promise<boolean> {
    const before = this.lastReward;
    return this.profile.run(() => this.flushNow()).catch(() => false).then((ok) => {
      // 결과 화면이 이미 떠 있는데 정산이 그 뒤에 끝났으면 보상 내역을 다시 그림
      if (this.lastReward !== before && this.state === 'gameover' && this.gameOverDelay <= 0 && this.lastRun) this.showResult();
      return ok;
    });
  }

  private flushNow(): boolean {
    this.flushAchievements();
    for (let i = 0; i < this.pendingBoss.length; ) {
      const b = this.pendingBoss[i];
      const got = this.profile.awardBoss(b.runId, b.bossId, b.n);
      if (got < 0) { i++; continue; }
      this.pendingBoss.splice(i, 1);
      if (got > 0) { this.runFragments += got; const ps = this.pendingSettles.find((x) => x.id === b.runId); if (ps) ps.fragments += got; }
    }
    for (let i = 0; i < this.pendingSettles.length; ) {
      const p = this.pendingSettles[i];
      // 보스 조각이 아직 저장 대기면 그 판 정산도 기다림 (결과 화면 조각 수가 맞도록)
      if (this.pendingBoss.some((b) => b.runId === p.id)) { i++; continue; }
      const r = this.profile.settleRun(p.id, p.summary, p.wave, p.contract, p.fragments, p.risk, p.event);
      if (r) { if (p.id === this.settlingId) this.lastReward = r; this.pendingSettles.splice(i, 1); continue; }
      // null: 이미 정산한 판이면 대기열에서 제거, 아니면 저장 실패 → 남겨 둠
      if (this.profile.isSettled(p.id)) { this.pendingSettles.splice(i, 1); continue; }
      i++;
    }
    const ok = this.settlePending === 0;
    this.ui?.setSettleError(!ok);
    return ok;
  }

  /** 결과 화면 (보상 내역 포함) */
  private showResult(): void {
    const lr = this.lastRun;
    if (!lr) return;
    this.ui.showGameOver(lr.run, lr.result, {
      level: this.experience.levels.level, upgrades: this.upgrades.ownedCount, weapons: this.loadoutText(), mainWeapon: this.mainWeapon(),
      victory: lr.victory, extracted: !!lr.extracted, map: this.world.def.title, mode: this.rules.label, best: this.records.best,
      reward: this.lastReward, bosses: this.bossKills, wavesDone: this.wavesDone(lr.victory || !!lr.extracted), credits: this.profile.credits,
      fragments: this.profile.fragments, contract: this.contractRun.def ? { name: contractName(this.contractRun.def), done: this.contractRun.done, reward: this.contractRun.def.reward, progress: contractProgressText(this.contractRun.def, this.contractRun.best) } : null,
    });
    this.ui.setSettleError(this.settlePending > 0);
  }

  /** 결과 화면 '다시 시도': 성공하면 보상 내역을 다시 그림 */
  private retrySettlement(): void {
    void this.flushSettlements();
  }

  /** 지금 모드의 계약 판단 정보 (최종 웨이브 · 보스 간격) */
  contractModeInfo(mode = this.settings.mode): ContractModeInfo {
    return { finalWave: MODES[mode].finalWave, bossFirstWave: BOSS_CONFIG.firstWave, bossEvery: BOSS_CONFIG.every };
  }

  /** 장비 고유 능력 적용 (강화 능력치는 그대로, 그 위에 장비 보너스) */
  private applyGear(g: GearAbilities): void {
    this.gear = g;
    this.player.gearReduction = g.dr;
    this.player.specialReduction = g.special;
    this.weapons.setGearReload(g.reload);
    this.applyStats(this.upgrades.stats);
  }

  /** 계약 진행 갱신: 기존 기록(처치 · 생존 시간 · 웨이브 · 보스 처치 · 마지막 피격)만 읽음 → 중복 집계 없음 */
  private updateContract(): void {
    const c = this.contractRun;
    if (!c.def || !this.runId) { if (this.contractHudKey !== 'none') { this.contractHudKey = 'none'; this.ui.setContractHud(null); } return; }
    const justDone = c.update({ kills: this.zombies.kills, time: this.waves.time, wave: this.waves.wave, bosses: this.bossKills, noHit: this.player.dead ? 0 : this.waves.time - this.lastHurtAt });
    const text = c.done ? L('완료', 'Done') : contractProgressText(c.def, c.value);
    const key = `${c.def.id}|${text}`;
    if (key !== this.contractHudKey) { this.contractHudKey = key; this.ui.setContractHud({ name: contractName(c.def), text, done: c.done }); }
    if (justDone) {
      this.ui.toast(L(`계약 완료 — ${contractName(c.def)} · 정산 때 +${c.def.reward.toLocaleString('en-US')} CR`, `Contract complete — ${contractName(c.def)} · +${c.def.reward.toLocaleString('en-US')} CR at settlement`));
      this.audio.levelUp();
    }
  }

  /** 장비 id → 외형 */
  private looksOf(eq: Partial<Record<SlotId, string | null>>): OutfitLooks {
    const out: OutfitLooks = {};
    for (const s of SLOTS) { const id = eq[s]; const it = id ? ITEM_BY_ID[id] : undefined; if (it && it.slot === s) out[s] = it.look; }
    return out;
  }

  /** 주인공 외형 = 실제 착용 장비 (+ 상점 미리보기가 있으면 그 위에 덮어씀) */
  applyOutfit(): void {
    const eq = { ...this.profile.data.equipped, ...(this.preview ?? {}) };
    this.model.setOutfit(this.looksOf(eq));
    if (this.state === 'start') this.renderFrame(0, 1);
  }

  /** 상점 착용 미리보기: 실제 장비 · 방어력은 바뀌지 않는다. null 이면 해제 */
  setPreview(p: Partial<Record<SlotId, string | null>> | null): void {
    this.preview = p;
    this.applyOutfit();
  }

  /** 메뉴 표시 갱신 (선택한 맵 · 모드 · 난이도 · 그 조합 최고 기록) */
  refreshMenu(): void {
    const rules = resolveRules(this.settings.mode, this.settings.difficulty);
    const best = this.records.get(this.settings.map, this.settings.mode, rules.difficultyId);
    this.ui.setMenu({ map: this.settings.map, mode: this.settings.mode, locked: MODES[this.settings.mode].difficultyLocked, label: `${MAPS[this.settings.map].title} · ${rules.label}`, best });
    this.ui.setGameSettings({ ...this.settings, difficulty: rules.difficultyId });
    this.contractUI?.render();
  }

  // ── 3차 특수 이벤트

  /** 효과 세기 반영 (안개 · 정전은 서서히, 0 이면 원래대로) */
  private applySpecial(kind: SpecialKind, k: number): void {
    if (kind === 'fog') this.world.setFogEvent(k, this.gameCamera.framing.distance);
    else if (kind === 'blackout') {
      this.world.setDim(k);
      this.flashlight ??= new Flashlight(this.scene);
      this.flashlight.set(k, this.player.position.x, this.player.position.z, this.player.bodyAimYaw);
    }
  }

  private onSpecialStart(kind: SpecialKind): void {
    const z = this.zombies.eventMod;
    if (kind === 'horde') {
      const H = SPECIAL_EVENTS.horde;
      Object.assign(z, { interval: H.intervalMul, maxAlive: H.maxAliveMul, cap: this.quality === 'low' ? H.capLow : H.cap });
    } else if (kind === 'mutation') {
      const M = SPECIAL_EVENTS.mutation;
      Object.assign(z, { special: M.specialMul, capBonus: M.capBonus, elite: M.eliteMul });
    }
    else if (kind === 'supply' && !this.placeSupply()) { this.specials.end('time'); return; }
    this.ui.showAlert(`WARNING — ${specialTitle(kind)}`, specialText(kind), 'phase');
    this.audio.eliteStinger();
    this.specialHudKey = '';
    this.tickSpecial(kind);
  }

  private onSpecialEnd(kind: SpecialKind, why: 'time' | 'boss' | 'reset'): void {
    // 환경 원상 복구 (생성 배율 · 특수 비율 · 안개 · 조명) + 임시 오브젝트 정리
    Object.assign(this.zombies.eventMod, { interval: 1, maxAlive: 1, special: 1, cap: Infinity, capBonus: 0, elite: 1 });
    this.world.setFogEvent(0);
    this.world.setDim(0);
    this.flashlight?.set(0, 0, 0, 0);
    this.supplyCrate?.remove();
    this.specialHudKey = '';
    this.ui.setEventHud(null);
    if (why === 'time' && this.state === 'playing' && kind !== 'supply' && this.player.isAlive()) {
      // 끝까지 버팀 → 생존 보상 (정산 때 지급)
      const cr = this.runId ? specialClearCredits(kind, this.waves.wave) : 0;
      this.eventCredits += cr;
      this.ui.toast(L(`${specialTitle(kind)} 종료 — 생존 보상 +${cr} CR`, `${specialTitle(kind)} over — survival bonus +${cr} CR`));
    }
  }

  /** 매 스텝: 남은 시간 HUD · 손전등 위치 · 보급 상자 획득 */
  private tickSpecial(kind: SpecialKind): void {
    const sp = this.specials;
    const c0 = kind === 'supply' && this.supplyCrate?.active ? this.supplyCrate.group.position : null;
    const dist = c0 ? Math.round(Math.hypot(c0.x - this.player.position.x, c0.z - this.player.position.z)) : -1;
    const key = `${kind}|${Math.ceil(sp.remaining)}|${dist}`;
    if (key !== this.specialHudKey) { this.specialHudKey = key; this.ui.setEventHud({ name: dist >= 0 ? `${specialTitle(kind)} · ${dist}m` : specialTitle(kind), time: Math.ceil(sp.remaining) }); }
    if (kind === 'blackout') this.flashlight?.set(sp.strength, this.player.position.x, this.player.position.z, this.player.bodyAimYaw);
    const c = this.supplyCrate;
    if (kind === 'supply' && c?.active) {
      c.update(SIMULATION.fixedTimeStep);
      const p = this.player.position;
      if (this.player.isAlive() && Math.hypot(p.x - c.group.position.x, p.z - c.group.position.z) <= SPECIAL_EVENTS.supply.pickRadius) this.pickSupply();
    }
  }

  /**
   * 보급 상자 위치: 플레이어에서 6~13m, 길찾기 칸이 비어 있고 실제 경로로 갈 수 있는 곳 (장애물 안 · 막힌 곳 제외).
   * 못 찾으면 false (이벤트 취소)
   */
  private placeSupply(): boolean {
    const S = SPECIAL_EVENTS.supply, nav = this.zombies.nav, p = this.player.position;
    nav.update(p.x, p.z, true);
    for (let i = 0; i < 80; i++) {
      const a = Math.random() * Math.PI * 2, d = S.minDist + Math.random() * (S.maxDist - S.minDist);
      const x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d;
      if (!this.supplySpotOk(x, z, S.maxDist * 2.2)) continue;
      this.supplyCrate ??= new SupplyCrate(this.scene);
      this.supplyCrate.place(x, z);
      return true;
    }
    return false;
  }

  /** 보급 상자를 둘 수 있는 자리인지 (테스트에서도 사용) */
  supplySpotOk(x: number, z: number, maxPath = Infinity): boolean {
    const nav = this.zombies.nav;
    if (!nav.isFree(x, z) || this.collision.overlapsCircle(x, z, 0.75)) return false;
    // 주변 칸도 비어 있어야 함 (벽에 붙어 반쯤 묻히지 않게) + 플레이어까지 실제 경로 거리
    for (const [dx, dz] of [[0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]]) if (!nav.isFree(x + dx, z + dz)) return false;
    const pd = nav.pathDistance(x, z);
    return Number.isFinite(pd) && pd <= maxPath;
  }

  /** 보급 상자 위치 (테스트) */
  get supplyPos(): { x: number; z: number } | null {
    const c = this.supplyCrate;
    return c?.active ? { x: c.group.position.x, z: c.group.position.z } : null;
  }

  private pickSupply(): void {
    const R = supplyReward(this.waves.wave, this.player.maxHealth);
    const healed = this.player.heal(R.heal * this.rules.eliteHealMul);
    for (const id of this.weapons.slots) { const g = this.weapons.gun(id); if (!g.reloading) g.ammo = g.stats.magazineSize; }
    const c = this.supplyCrate!;
    this.orbs.spawn(c.group.position.x, c.group.position.z, R.xp);
    if (this.runId) this.eventCredits += R.credits;
    this.supplyPicked++;
    for (let i = 0; i < TACTICAL_DROP.supplyReward; i++) this.grantTactical(L('보급품', 'supplies'));
    this.effects.dustBurst(c.group.position, 1);
    this.audio.pickup();
    this.ui.toast(L(`보급품 획득 — 체력 +${Math.round(healed)} · 탄창 보충 · 경험치 ${R.xp} · +${R.credits} CR`, `Supplies collected — +${Math.round(healed)} health · ammo refilled · ${R.xp} XP · +${R.credits} CR`));
    this.specials.end('time');
  }

  /** 위험 보너스 장부에 지금까지 번 기본 크레딧 반영 (늘어난 만큼만, 지금 웨이브 배율) */
  private accrueRisk(waveDone: boolean): void {
    if (!this.runId || !this.extractionMode) return;
    const base = computeReward({ kills: this.zombies.kills, waves: this.wavesDone(waveDone), bosses: this.bossKills, time: this.waves.time, mul: this.creditMul }).total;
    this.risk.accrue(base, this.waves.wave);
  }

  /** 탈출 선택 화면 (게임 로직은 levelup 상태라 멈춰 있음: 좀비 · 피해 · 투사체 · 웨이브 시간 · 이벤트 모두 정지) */
  private showExtract(): void {
    this.levelUp.hide();
    const base = computeReward({ kills: this.zombies.kills, waves: this.wavesDone(true), bosses: this.bossKills, time: this.waves.time, mul: this.creditMul }).total;
    this.updateContract();
    const contract = this.contractRun.done && this.contractRun.def ? this.contractRun.def.reward : 0;
    const risk = riskPayout(this.risk.snapshot(), true).paid;
    const w = this.waves.wave;
    const event = this.eventCredits;
    this.extractUI.show({
      wave: w, time: this.waves.time, kills: this.zombies.kills, credits: base + contract + risk + event, base, contract, risk, event,
      runFragments: this.runFragments, fragments: this.profile.fragments, mul: riskMultiplier(w), nextMul: riskMultiplier(w + 1),
    });
  }

  /** 탈출 선택 확정 (버튼 · 테스트 공통). 지금 화면이 탈출 선택일 때 한 번만 처리 */
  chooseExtraction(extract: boolean): void {
    if (this.state !== 'levelup' || this.rewards.current?.kind !== 'extract' || this.player.dead) return;
    this.rewards.complete();
    this.extractUI.hide();
    if (extract) { this.triggerExtraction(); return; }
    this.ui.toast(L(`생존 계속 — 다음 웨이브 위험 보너스 ×${riskMultiplier(this.waves.wave + 1).toFixed(1)}`, `Surviving on — next wave risk bonus ×${riskMultiplier(this.waves.wave + 1).toFixed(1)}`));
    this.showNextReward();
  }

  /** 안전 탈출: 판 종료 · 보상 전부 지급 (기본 + 계약 + 조각 + 위험 보너스 전부) */
  private triggerExtraction(): void {
    this.state = 'gameover';
    this.input.reset();
    this.weapon.releaseTrigger();
    this.rewards.clear();
    this.levelUp.hide();
    const run: RecordSet = { time: this.waves.time, wave: this.waves.wave, kills: this.zombies.kills, level: this.experience.levels.level };
    this.lastRun = { run, result: this.records.submit(run), victory: false, extracted: true };
    this.settleRun(false, true);
    this.gameOverDelay = 1.6;
    this.ui.hideWaveBanner();
    this.ui.showAlert('EXTRACTED', L(`${this.world.def.title} · WAVE ${this.waves.wave} 안전 탈출`, `${this.world.def.title} · extracted at wave ${this.waves.wave}`), 'defeat');
    this.audio.setMood('calm');
    this.audio.levelUp();
  }

  /** 10웨이브 도전 승리: 최종 보스 처치 → 남은 보상 버리고 결과 화면 */
  private triggerVictory(): void {
    this.state = 'gameover';
    this.input.reset();
    this.weapon.releaseTrigger();
    this.rewards.clear();
    this.levelUp.hide();
    const run: RecordSet = { time: this.waves.time, wave: this.waves.wave, kills: this.zombies.kills, level: this.experience.levels.level };
    this.lastRun = { run, result: this.records.submit(run, true), victory: true };
    this.settleRun(true);
    this.gameOverDelay = 2.2;
    this.ui.hideWaveBanner();
    this.ui.showAlert('MISSION COMPLETE', L(`${this.world.def.title} · 최종 보스 처치`, `${this.world.def.title} · Final boss defeated`), 'defeat');
    this.audio.setMood('calm');
    this.audio.levelUp();
  }

  /** 가장 많이 쓴 총 (숙련도 경험치 기준) */
  private mainWeapon(): string {
    const w = this.weapons;
    let best: GunId = w.slots[0];
    let bp = -1;
    for (const id of Object.keys(GUNS) as GunId[]) { const pts = w.gunMastery.points(id); if (pts > bp) { bp = pts; best = id; } }
    return GUNS[best].name;
  }

  /** 생존 목표 패널: 다음 웨이브까지 · 다음 보스 · 현재 목표 · 최고 기록 */
  private updateObjective(bossAlive: boolean): void {
    const w = this.waves.wave;
    const c = BOSS_CONFIG;
    const nextBoss = w < c.firstWave ? c.firstWave : c.firstWave + Math.ceil((w + 1 - c.firstWave) / c.every) * c.every;
    const fw = this.rules.finalWave;
    let goal = bossAlive ? L(`보스 처치 — ${this.zombies.boss?.stats.name ?? ''}`, `Kill the boss — ${this.zombies.boss?.stats.name ?? ''}`) : this.waves.time < 120 ? L('조작에 익숙해지며 레벨을 올리세요', 'Get used to the controls and level up') : L(`WAVE ${nextBoss} 보스에 대비하세요`, `Prepare for the wave ${nextBoss} boss`);
    if (fw !== null) goal = this.finalBossId >= 0 ? L('최종 보스를 처치하면 승리!', 'Kill the final boss to win!') : L(`목표: WAVE ${fw} 최종 보스 처치 (${Math.max(0, fw - w)}웨이브 남음)`, `Goal: kill the wave ${fw} final boss (${Math.max(0, fw - w)} waves left)`);
    if (this.env.phase !== 'idle') goal = L(`⚠ ${this.world.def.event.name} — 표시된 범위를 피하세요`, `⚠ ${this.world.def.event.name} — avoid the marked area`);
    this.ui.setObjective({
      next: formatTime(this.waves.remaining),
      boss: bossAlive ? L('보스 전투 중', 'Boss fight') : L(`WAVE ${nextBoss} (${nextBoss - w}웨이브 후)`, `WAVE ${nextBoss} (in ${nextBoss - w})`),
      goal,
      best: formatTime(this.records.best.time),
      difficulty: `${this.world.def.title} · ${this.rules.label}`,
    });
  }

  /** 처치 경험치: 일반 경험치 결정으로 떨어뜨림. 큰 경험치(엘리트 · 보스)는 여러 개로 나눠 흩뿌림 */
  private dropXp(z: Zombie): void {
    const xp = z.stats.xp;
    if (xp <= 30) { this.orbs.spawn(z.position.x, z.position.z, xp); return; }
    const n = Math.min(10, Math.ceil(xp / 30));
    const r = 0.5 + z.stats.radius;
    let left = xp;
    for (let i = 0; i < n; i++) {
      const v = i === n - 1 ? left : Math.floor(xp / n);
      left -= v;
      const a = (i / n) * Math.PI * 2 + z.variant * 6;
      this.orbs.spawn(z.position.x + Math.sin(a) * r * (0.6 + (i % 2) * 0.4), z.position.z + Math.cos(a) * r * (0.6 + (i % 2) * 0.4), v);
    }
  }

  /** 엘리트 처치 추가 보상: 체력 조금 + 탄창 채움 (쿨다운 동안은 경험치만) */
  private rewardElite(z: Zombie): void {
    if (this.time - this.lastEliteReward < ELITE_REWARD.cooldown || this.player.dead) {
      this.ui.toast(L(`${z.stats.name} 처치 — 경험치 ${z.stats.xp}`, `${z.stats.name} killed — ${z.stats.xp} XP`));
      return;
    }
    this.lastEliteReward = this.time;
    this.eliteRewards++;
    const healed = this.player.heal(ELITE_REWARD.heal * this.rules.eliteHealMul);
    if (ELITE_REWARD.refillAmmo) for (const id of this.weapons.slots) { const g = this.weapons.gun(id); if (!g.reloading) g.ammo = g.stats.magazineSize; }
    this.ui.toast(L(`${z.stats.name} 처치 — 경험치 ${z.stats.xp} · 체력 +${Math.round(healed)} · 탄창 보충`, `${z.stats.name} killed — ${z.stats.xp} XP · +${Math.round(healed)} health · ammo refilled`));
    this.audio.pickup();
  }

  /** 보스 처치 보상: 경험치(결정으로 이미 떨어짐) + 체력 회복(최대 체력까지) + 알림 + 확장 훅 */
  private rewardBoss(z: Zombie): void {
    this.bossKills++;
    this.hazards.cancelPending(z.id);
    // 보스 특별 보상: 보급품 조각 (보스 개체마다 한 번, 처치 즉시 저장). 2번째 이후 보스 = 강화 보스 → 2개
    const idx = this.bossIndexById.get(z.id) ?? 1;
    const n = idx > 1 ? BOSS_FRAGMENTS.empowered : BOSS_FRAGMENTS.normal;
    const got = this.profile.awardBoss(this.runId, z.id, n);
    // 저장 실패: 대기열에 넣고 정산 때 다시 시도 (같은 보스 키라 두 번 지급되지 않음)
    if (got < 0 && this.runId) this.pendingBoss.push({ runId: this.runId, bossId: z.id, n });
    if (got > 0) {
      this.runFragments += got;
      this.ui.toast(L(`보스 특별 보상 — 보급품 조각 +${got} (보유 ${this.profile.fragments})`, `Boss bonus — supply fragments +${got} (have ${this.profile.fragments})`));
    }
    this.recordBossKill(z);
    this.audio.bossDeath();
    const healed = this.player.heal(BOSS_REWARD.heal * this.rules.bossHealMul);
    const reward: BossReward = { xp: z.stats.xp, heal: healed, items: [...BOSS_REWARD.items] };
    // 10웨이브 도전: 최종 보스 처치 = 승리 (도달만으로는 승리하지 않음)
    if (isVictoryKill(z.id, this.finalBossId, this.player.dead)) {
      this.lastBossReward = reward;
      this.triggerVictory();
      return;
    }
    // 추가 선택 보상: 통합 보상 대기열에 1회 (레벨업 · 무기 보상과 같은 화면 흐름)
    if (!this.player.dead) this.rewards.addBoss(this.experience.levels.level);
    // 3차 선택적 탈출: 보스 웨이브(5 · 10 · 15 …)에 등장한 보스를 실제로 처치했을 때만, 그 웨이브에 한 번
    const bossWave = this.bossWaveById.get(z.id) ?? 0;
    if (this.runId && canOfferExtraction(this.rules.mode.id, bossWave, this.extractOffered, this.player.dead)) {
      this.extractOffered.add(bossWave);
      this.accrueRisk(false);
      this.risk.secure(); // 탈출 기회가 왔다 → 지금까지의 위험 보너스 확보
      this.rewards.addExtract(this.experience.levels.level, bossWave);
    }
    this.lastBossReward = reward;
    this.ui.showAlert('BOSS DEFEATED', L(`${z.stats.name} 처치 · 경험치 +${reward.xp} · 체력 +${Math.round(healed)}`, `${z.stats.name} defeated · +${reward.xp} XP · +${Math.round(healed)} health`), 'defeat');
    this.effects.bossRoar(z.position, 0xffc060);
    this.onBossDefeated?.(reward);
  }

  /** 보스 처치 기록 → 업적 판정 · 보상 (처치 즉시 저장, 실패하면 정산 때 다시) */
  private recordBossKill(z: Zombie): void {
    const f = this.bossFight.get(z.id);
    const rec: BossKillRecord = {
      type: z.stats.boss?.type ?? 'brute',
      duration: f ? this.time - f.t0 : 999,
      damageTaken: f ? Math.max(0, this.player.damageTaken - f.dmg0) : 1,
      hardcore: this.rules.mode.id === 'hardcore',
      phase2: (f?.p2 ?? false) || z.phaseShifts > 0,
    };
    this.bossFight.delete(z.id);
    if (!this.runId) return;
    const r = this.profile.recordBossKill(this.runId, z.id, rec);
    if (!r) { this.pendingAch.push({ runId: this.runId, bossId: z.id, rec }); return; }
    this.announceAchievements(r.unlocked);
  }

  private announceAchievements(ids: readonly string[]): void {
    for (const id of ids) {
      const a = ACHIEVEMENT_BY_ID[id as keyof typeof ACHIEVEMENT_BY_ID];
      if (!a) continue;
      this.runAchievements.push(id);
      const cr = a.reward.kind === 'credits' ? a.reward.amount : 0;
      this.ui.toast(L(`업적 달성 ${a.medal} ${a.name} — +${cr.toLocaleString()} CR`, `Achievement ${a.medal} ${a.name} — +${cr.toLocaleString()} CR`));
    }
  }

  /** 업적 기록 저장 실패분 다시 시도 (같은 처치 키라 두 번 세지 않음) */
  private flushAchievements(): void {
    for (let i = this.pendingAch.length - 1; i >= 0; i--) {
      const p = this.pendingAch[i];
      const r = this.profile.recordBossKill(p.runId, p.bossId, p.rec);
      if (r) { this.pendingAch.splice(i, 1); this.announceAchievements(r.unlocked); }
    }
  }

  /** 전술 보급품 하나 획득 (고른 2종 중 덜 찬 쪽) */
  private grantTactical(why: string): void {
    const id = this.tactical.kit.addRandom();
    if (!id) return;
    const d = TACTICAL[id];
    this.ui.toast(L(`전술 보급품 +1 ${d.name} (${why})`, `Tactical +1 ${d.nameEn} (${why})`));
  }

  /** 전술 보급품 사용 (Q · E · 터치 버튼) */
  actTactical(slot: 0 | 1): void {
    if (this.state !== 'playing') return;
    const r = this.tactical.use(slot, this.player);
    const d = TACTICAL[r.id as TacticalId];
    if (!r.ok) {
      const why = r.reason === 'empty' ? L('남은 수량 없음', 'none left') : r.reason === 'full' ? L('체력이 가득함', 'health is full') : r.reason === 'active' ? (r.id === 'drone' ? L('드론 작동 중', 'drone already active') : r.id === 'sentry' ? L('센트리건 작동 중', 'sentry already deployed') : r.id === 'shield' ? L('보호막 작동 중', 'shield already active') : L('이미 작동 중', 'already active')) : r.reason === 'state' && r.id === 'claymore' ? L('지뢰는 동시에 2개까지', 'up to 2 mines at once') : L('지금은 쓸 수 없음', 'cannot use now');
      this.ui.toast(`${L(d.name, d.nameEn)} — ${why}`);
      return;
    }
    if (r.id === 'medkit') { this.audio.pickup(); this.effects.shockwave(this.player.position.x, this.player.position.z, 1.6, 0x6dff8e, 0.4, 0.7); }
    else if (r.id === 'rpg') { this.audio.gunshot('rpg'); this.gameCamera.shake(0.08); }
    else if (r.id === 'sentry' || r.id === 'barricade' || r.id === 'claymore') this.audio.weaponSwitch();
    else if (r.id === 'adrenaline') { this.audio.pickup(); this.applyStats(this.upgrades.stats); this.ui.toast(L('아드레날린! 8초 동안 이동 · 발사 속도 +30%', 'Adrenaline! +30% speed and fire rate for 8s')); }
    else if (r.id === 'flamer') this.audio.gunshot('rpg');
    else if (r.id === 'airstrike') { this.audio.eliteStinger(); this.ui.toast(L('포격 요청 — 표시 지점에서 벗어나 있지 않아도 됩니다', 'Strike inbound')); }
    else if (r.id === 'drone') { this.audio.pickup(); this.effects.shockwave(this.player.position.x, this.player.position.z, 1.4, 0x9ff0c8, 0.4, 0.6); }
    else if (r.id === 'shield') { this.audio.pickup(); this.effects.shockwave(this.player.position.x, this.player.position.z, 1.8, 0x8fb4ff, 0.5, 0.8); }
    else this.audio.weaponSwitch();
  }

  /** 적 특수 행동 사건 → 이펙트 · 사운드 · 화면 흔들림 */
  private onEnemyEvent(type: string, z: Zombie, value: number): void {
    const d = Math.hypot(z.position.x - this.player.position.x, z.position.z - this.player.position.z);
    const near = Math.max(0, 1 - d / 28);
    switch (type) {
      case 'prime': this.audio.primeWarning(z.stats.explode?.primeTime ?? 1.2); break;
      case 'dash': if (near > 0.3) this.audio.runnerScreech(); break;
      case 'spitWindup': if (near > 0.2) this.audio.spitterCharge(); break;
      case 'chargePrep': this.audio.bossChargePrep(z.stats.boss?.chargeWindup ?? 1.2); break;
      case 'explode':
        this.effects.explosion(z.position, z.stats.explode?.radius ?? 4);
        this.audio.explosion();
        if (near > 0.35) haptic('explosion');
        this.gameCamera.shake(0.4 * near);
        break;
      case 'slam':
        this.effects.groundSlam(z.position, slamRadius(z), z.phase >= 2 ? 0xff2a40 : 0xff5a30);
        this.audio.thud(1.2);
        this.gameCamera.shake(0.45 * near);
        break;
      case 'bossSwing':
        this.effects.groundSlash(z.position.x + Math.sin(z.yaw) * 2, z.position.z + Math.cos(z.yaw) * 2, z.yaw, 2.2, 0xffa060, 0.3);
        this.audio.thud(0.6);
        this.gameCamera.shake((value ? 0.3 : 0.15) * near);
        break;
      case 'roar': this.audio.roar(false); break;
      case 'chargeStart': this.audio.thud(0.5); break;
      case 'chargeHit': this.gameCamera.shake(0.35); break;
      case 'chargeWall':
        this.effects.dustBurst(z.position, z.stats.radius * 2);
        this.effects.shockwave(z.position.x, z.position.z, 3, 0xffc080, 0.35, 0.5);
        this.effects.decals.add('crack', z.position.x + Math.sin(z.yaw) * 1.5, z.position.z + Math.cos(z.yaw) * 1.5, 3, 12, 0.06);
        this.audio.thud(1);
        this.gameCamera.shake(0.3 * near);
        break;
      case 'slash':
        // REAPER 베기: value = 단계(0~2) + 명중 시 10
        this.effects.groundSlash(z.position.x + Math.sin(z.yaw) * 2.2, z.position.z + Math.cos(z.yaw) * 2.2, z.yaw + ((value % 10) === 1 ? Math.PI * 0.15 : (value % 10) === 0 ? -Math.PI * 0.15 : 0), (value % 10) === 2 ? 3 : 2, 0xc0a0ff, 0.28);
        this.audio.thud((value % 10) === 2 ? 0.9 : 0.5);
        this.gameCamera.shake(((value % 10) === 2 ? 0.25 : 0.12) * near);
        break;
      case 'leapPrep': this.audio.bossChargePrep(z.stats.boss?.reaper?.leapWindup ?? 1); break;
      case 'leap': this.effects.dustBurst(z.position, 2); this.audio.thud(0.4); break;
      case 'land':
        this.effects.groundSlam(z.position, z.stats.boss?.reaper?.leapRadius ?? 3, z.phase >= 2 ? 0xff2a40 : 0xb080ff);
        this.audio.thud(1.1);
        this.gameCamera.shake(0.4 * near);
        break;
      case 'toxicSpit': this.audio.spit(); break;
      case 'poolPrep': this.audio.spitterCharge(); break;
      case 'pools':
        this.effects.bossRoar(z.position, 0x6cff3a);
        this.audio.thud(0.5);
        break;
      case 'phase2': {
        const f = this.bossFight.get(z.id);
        if (f) f.p2 = true;
        this.effects.bossRoar(z.position, 0xff2a40);
        this.audio.roar(true);
        this.ui.showAlert('PHASE 2', L(`${z.stats.name} 분노 — 더 빨라지고 새 공격을 씁니다`, `${z.stats.name} enraged — faster, with a new attack`), 'phase');
        this.gameCamera.shake(0.3);
        break;
      }
    }
  }

  /** 시각 계층 갱신 + 렌더 (로직 상태는 읽기만 한다) */
  private renderFrame(dt: number, alpha: number, draw = true): void {
    if (draw) this.syncViewport();
    const p = this.player;
    const pos = p.interpolatedPosition(alpha, this.renderPos);
    const yaw = p.interpolatedYaw(alpha);
    const w = this.weapons;
    const m = this.melee;
    // 메뉴(타이틀 · 상점 · 장비 관리)에서는 판에서 쓰던 무기 · 조준 · 재장전 상태와 상관없이
    // 첫 번째 총(소총)을 내려 든 기본 자세로 보여 준다
    const menu = this.state === 'start';
    const aiming = !menu && (this.controller.fire || this.time - this.lastShotTime < 1.2);
    this.model.update(dt, {
      position: pos, aimYaw: yaw, velocity: p.velocity, aiming,
      reloading: !menu && this.weapon.reloading, reloadProgress: menu ? 0 : this.weapon.reloadProgress, reloadTime: this.weapon.stats.reloadTime, aimPoint: menu || !this.controller.command.hasAim ? undefined : this.controller.command.aimPoint,
      gunId: menu ? w.slots[0] : w.currentId, switchFrom: w.switchFrom, switchProgress: menu ? -1 : w.switchProgress,
      meleeId: w.meleeId, meleeProgress: menu ? -1 : m.progress, swingId: m.swingId,
      swingHitFraction: m.swingDuration > 0 ? m.swingHitTime / m.swingDuration : 0.35,
      rest: menu,
    });
    // 총구 불꽃: 반동으로 총이 밀려도 총구에 붙어 있게
    if (this.model.muzzleWorld(this.muzzleVis)) this.effects.followMuzzle(this.muzzleVis);

    if (dt > 0) {
      const strength = Math.min(1, Math.max(0, (p.aimDistance - 2) / 8));
      this.gameCamera.update(dt, pos, Math.sin(yaw), Math.cos(yaw), strength);
    }
    this.model.showMarker = this.state !== 'start';
    if (this.state !== 'start') this.world.setShowcase(0);
    if (this.state === 'start') {
      this.menuTime += dt;
      // 타이틀은 로고 오른쪽, 메인 메뉴는 메뉴 판 오른쪽 가장자리에 캐릭터가 오도록
      const portrait = this.gameCamera.framing.portrait;
      // 세로 화면: 로고 · 메뉴는 위, 캐릭터는 화면 아래쪽
      const stage = this.equipUI?.stageRect;
      this.world.setShowcase(stage && this.ui.inMenuView ? 1 : 0);
      if (stage && this.ui.inMenuView) this.gameCamera.showcase(pos, yaw + this.equipUI.stageYaw, this.menuTime, stage, this.renderer.domElement.getBoundingClientRect(), this.equipUI.stageZoom);
      else this.gameCamera.cinematic(pos, yaw, this.menuTime, portrait ? 0 : this.ui.inMenuView ? 2.1 : 1.55, portrait ? 2.2 : 1.2);
    }
    this.gameCamera.updateOcclusion(dt > 0 ? dt : 1, pos, this.world.occluders);
    this.world.updateShadow(this.gameCamera.focus);
    this.world.update(dt, this.gameCamera.focus);

    this.projectiles.render(alpha);
    // 모델이 먼저 (피격 반동 값을 ZombieRenderer 가 읽은 뒤 지운다)
    this.zombieModels.update(dt, this.zombies.zombies, alpha, this.gameCamera.camera);
    this.zombieRenderer.update(dt, this.zombies.zombies, alpha, this.gameCamera.camera);
    this.updateBlobs(alpha);
    this.enemyShots.render(alpha);
    this.envZones.length = 0;
    this.env.activeZone(this.envZones);
    this.hazards.zones(this.envZones);
    this.hazards.render();
    this.tactical.render(alpha, dt);
    this.tacHud.update(this.tactical.kit.slots, this.tactical.kit.counts, this.player.shieldTime, this.state === 'playing' || this.state === 'paused' || this.state === 'levelup');
    this.telegraphs.update(dt, this.zombies.zombies, this.zombies.context, this.envZones);
    const boss = this.zombies.boss;
    this.ui.setBoss(boss ? { name: boss.stats.name, health: boss.health, maxHealth: boss.maxHealth, phase: boss.phase, weak: boss.exposed, mark: boss.stats.boss?.phase2.threshold } : null);
    this.updateObjective(boss !== null);
    if (this.state === 'playing') this.threats.update(this.zombies.zombies, this.gameCamera.camera, window.innerWidth, window.innerHeight);
    else this.threats.clear();
    // 달릴 때 발밑 흙먼지
    if (this.state === 'playing') {
      const v = this.player.velocity, sp = Math.hypot(v.x, v.z);
      this.dustTimer -= dt * Math.min(1.4, sp / 4);
      if (sp > 2.5 && this.dustTimer <= 0) {
        this.dustTimer = 0.24;
        this.effects.footDust(this.player.position.x, this.player.position.z, v.x, v.z);
      }
    }
    this.effects.update(dt, this.gameCamera.camera);

    this.ui.setWaveStatus(this.waves.wave, this.waves.time, this.zombies.aliveCount);
    const lv = this.experience.levels;
    this.ui.setXp(lv.level, lv.xp, lv.required);
    this.ui.setUpgrades(this.upgradeSummary());
    this.orbs.render();
    this.spread *= Math.exp(-6 * dt);
    const cur = this.weapon;
    this.ui.update(dt, {
      health: p.health, maxHealth: p.maxHealth, ammo: cur.ammo, magazineSize: cur.stats.magazineSize, weaponName: cur.stats.name,
      reloading: cur.reloading, reloadProgress: cur.reloadProgress, spread: this.spread,
    });
    const slots = this.loadoutSlots();
    const meleeSlot = this.meleeSlot();
    this.ui.setLoadout(slots, meleeSlot);
    this.touch.setVisible(this.state === 'playing');
    if (this.touchMode && this.state === 'playing') {
      // 재장전 버튼 강조: 탄창이 1/4 이하로 남았을 때
      this.touch.setLoadout(slots, meleeSlot, !cur.reloading && cur.ammo <= cur.stats.magazineSize * 0.25);
      // 터치: 조준점(플레이어 앞)을 화면에 십자선으로 표시
      this.aimScreen.copy(this.controller.command.aimPoint).project(this.gameCamera.camera);
      this.ui.moveCursor((this.aimScreen.x + 1) * 0.5 * window.innerWidth, (1 - this.aimScreen.y) * 0.5 * window.innerHeight);
    }

    this.damageNumbers.update(dt, this.gameCamera.camera, window.innerWidth, window.innerHeight);
    if (draw && !this.contextLost) {
      this.gameCamera.applyShake();
      this.hideEmptyInstances();
      this.postfx.render(this.scene, this.gameCamera.camera);
      this.gameCamera.restoreShake();
      if (this.retiredFrames > 0 && --this.retiredFrames === 0) { for (const t of this.retiredTextures) t.dispose(); this.retiredTextures = []; }
    }
  }

  /** HUD 총기 슬롯 2칸 */
  private loadoutSlots(): LoadoutSlot[] {
    const w = this.weapons;
    return w.slots.map((id, i) => {
      const g = w.gun(id);
      const lv = w.gunMastery.level(id);
      const active = i === w.active;
      return {
        name: GUNS[id].name, ammo: g.reloading ? L('재장전', 'Reload') : `${g.ammo}/${g.stats.magazineSize}`,
        mastery: `${L('숙련', 'Mastery')} Lv${lv}${lv > 1 ? ` (+${(lv - 1) * 5}%)` : ''}`, active,
        state: g.reloading ? 'reloading' : 'idle',
        bar: g.reloading ? g.reloadProgress : active && w.switching ? 1 - (w.switchProgress < 0 ? 1 : w.switchProgress) : w.gunMastery.progress(id) * (lv < MASTERY.maxLevel ? 1 : 0),
      };
    });
  }

  /** HUD 근접 칸 */
  private meleeSlot(): LoadoutSlot {
    const w = this.weapons;
    const m = this.melee;
    const lv = w.meleeMastery.level(w.meleeId);
    const ready = m.cooldown <= 0 && !m.busy;
    return {
      name: MELEE[w.meleeId].name, ammo: m.busy ? L('공격 중', 'Attacking') : ready ? L('준비', 'Ready') : `${m.cooldown.toFixed(1)}${L('초', 's')}`,
      mastery: `${L('숙련', 'Mastery')} Lv${lv}${lv > 1 ? ` (+${(lv - 1) * 5}%)` : ''}`, active: false,
      state: ready ? 'ready' : 'cooldown', bar: ready ? 1 : 1 - m.cooldownRatio,
    };
  }

  private debugRows(): [string, string][] {
    const p = this.player;
    const info = this.renderer.info;
    return [
      ['FPS', `${this.debug.fps.toFixed(0)} (${this.debug.frameMs.toFixed(1)}ms, 최악 ${this.debug.worstMs.toFixed(0)}ms)`],
      ['CPU 시간', `${this.cpuMs.toFixed(2)}ms / 프레임`],
      ['그래픽', `${QUALITY_PRESETS[this.quality].label} · 그림자 ${this.renderer.shadowMap.enabled ? 'ON' : 'OFF'}${this.resLock ? ' · 해상도 고정' : ''}`],
      ['GPU', this.gpuName],
      ['상태', `${this.state} · 난이도 ${DIFFICULTIES[this.settings.difficulty].label} · 보상 대기 ${this.rewards.length}`],
      ['맵 · 모드', `${this.world.def.name} · ${this.rules.label} · 환경 이벤트 ${this.env.kind} ${this.env.phase} (지점 ${this.env.siteCount}, 발생 ${this.env.stats.started}) · 맵 로드 ${this.mapLoads}`],
      ['무기', `${GUNS[this.weapons.currentId].name} (${this.weapons.slots.map((id) => GUNS[id].name).join(' / ')}) · ${MELEE[this.weapons.meleeId].name}`],
      ['위치', `${p.position.x.toFixed(2)}, ${p.position.z.toFixed(2)}`],
      ['속도', `${p.speed.toFixed(2)} / 벽 ${p.touchingWall ? '접촉' : '-'}`],
      ['조준 각도', `${THREE.MathUtils.radToDeg(p.aimYaw).toFixed(1)}° (${p.aimDistance.toFixed(1)}m)`],
      ['탄약', `${this.weapon.ammo}/${this.weapon.stats.magazineSize}${this.weapon.reloading ? ' 재장전' : ''}`],
      ['발사 누적', String(this.weapon.shotsFired)],
      ['투사체', `${this.projectiles.activeCount} / 풀 ${this.projectiles.capacity}`],
      ['파티클', String(this.effects.particleCount)],
      ['체력', `${p.health}/${p.maxHealth}${p.invulnerable > 0 ? ' 무적' : ''} · 받은 피해 ${p.damageTaken} · 막힘 ${p.blockedHits}`],
      ['레벨', `${this.experience.levels.level} · ${this.experience.levels.xp}/${this.experience.levels.required} XP · 대기 ${this.experience.levels.pending} · 결정 ${this.orbs.count}개(${this.orbs.totalValue}XP)`],
      ['총기 능력치', (() => { const st = this.weapon.stats; return `${st.name}: 피해 ${st.damage.toFixed(1)}${st.pellets > 1 ? `×${st.pellets}` : ''} · 연사 ${st.fireRate.toFixed(1)} · 탄창 ${st.magazineSize} · 장전 ${st.reloadTime.toFixed(2)}s · 관통 ${st.pierce} · 치명 ${Math.round(this.weapons.mods.critChance * 100)}%`; })()],
      ['근접 능력치', (() => { const st = this.weapons.meleeStats; return `${MELEE[this.weapons.meleeId].name}: 피해 ${st.damage.toFixed(1)} · 간격 ${st.interval.toFixed(2)}s · 사거리 ${st.range.toFixed(2)} · ${st.arcDeg}° · ${st.maxTargets}마리 · 넉백 ${st.knockback.toFixed(1)}`; })()],
      ['웨이브', `${this.waves.wave} (${formatTime(this.waves.time)}) · 간격 ${this.zombies.difficulty.spawnInterval}s · 상한 ${this.zombies.difficulty.maxAlive} · 체력 ×${this.zombies.difficulty.healthMultiplier}`],
      ['좀비', `생존 ${this.zombies.aliveCount} · 시체 ${this.zombies.corpseCount} · 처치 ${this.zombies.kills} · 생성 ${this.zombies.spawned} · 화면 밖 ${this.zombieRenderer.culled} · 모델 ${this.zombieModels.ready ? this.zombieModels.count : this.zombieModels.failed ? '실패' : '로딩'}`],
      ['적 종류', (['runner', 'spitter', 'tank', 'exploder'] as const).map((k) => `${k} ${this.zombies.aliveOf(k)}`).join(' · ') + ` · 엘리트 ${this.zombies.eliteAlive} · 보스 ${this.zombies.boss ? `${Math.ceil(this.zombies.boss.health)} P${this.zombies.boss.phase}` : '-'}`],
      ['적 투사체', `${this.enemyShots.activeCount} (발사 ${this.enemyShots.stats.fired} · 명중 ${this.enemyShots.stats.hitPlayer} · 벽 ${this.enemyShots.stats.hitWall})`],
      ['분리 검사', `${this.zombies.separationPairs}쌍 / 스텝 (격자)`],
      ['AI 시간', `${this.zombies.aiMs.toFixed(3)}ms / 스텝 · 경로 ${this.zombies.nav.lastBuildMs.toFixed(2)}ms (${this.zombies.nav.builds}회)`],
      ['렌더 배율', `${this.pixelRatio.toFixed(2)} (${this.renderer.domElement.width}×${this.renderer.domElement.height})`],
      ['드로우콜', String(info.render.calls)],
      ['삼각형', info.render.triangles.toLocaleString()],
      ['카메라', `${CAMERA_CONFIG.pitchDeg}° / ${CAMERA_CONFIG.distance}m`],
    ];
  }
}

const QUALITY_KEY = 'project-dead-zone.quality';
/** 흡혈 초당 최대 회복량 */
const LIFESTEAL_PER_SEC = 12;

/** 저장된 그래픽 품질. 없으면 PC 는 '보통', 모바일(터치)은 '낮음' 으로 시작 */
function loadQuality(touch: boolean): QualityLevel {
  try {
    const v = localStorage.getItem(QUALITY_KEY);
    if (v && v in QUALITY_PRESETS) return v as QualityLevel;
  } catch { /* 저장소 접근 불가 */ }
  return touch ? MOBILE_DEFAULT_QUALITY : DEFAULT_QUALITY;
}

/** 브라우저가 실제로 쓰는 그래픽 장치 이름 (소프트웨어 렌더링 여부 진단용) */
function detectGpu(renderer: THREE.WebGLRenderer): string {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return String(name).replace(/^ANGLE \((.*)\)$/, '$1').slice(0, 48);
  } catch {
    return '알 수 없음';
  }
}

function round1(v: number): string {
  return String(Math.round(v * 10) / 10);
}
