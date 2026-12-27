/**
 * 4차: 전술 보급품 (판 안에서만 쓰는 소모품). 영구 장비 · 가방 능력과 별개.
 * - 출격 전에 6종(드론 추가) 중 2종을 골라 슬롯 2칸에 넣는다 (Profile.tactical 에 저장)
 * - 판 시작 때 각 슬롯 startCount 개, 판 중 획득은 고른 2종에만 (일반 처치 낮은 확률 · 엘리트 추가 확률 · 웨이브 완료 · 보급품 이벤트)
 * - 판이 끝나면 남은 수량은 사라진다 (저장하지 않음). 장비 보급 상자(가챠)에서는 나오지 않는다
 * 확률 · 수량 · 효과 수치는 모두 이 파일의 데이터로 조정한다.
 */
export type TacticalId = 'emp' | 'medkit' | 'shield' | 'decoy' | 'incendiary' | 'drone' | 'sentry' | 'rpg'
  | 'claymore' | 'barricade' | 'adrenaline' | 'smoke' | 'flamer' | 'airstrike';
export const TACTICAL_IDS: TacticalId[] = ['emp', 'medkit', 'shield', 'decoy', 'incendiary', 'claymore', 'barricade', 'adrenaline', 'smoke', 'rpg', 'flamer', 'sentry', 'airstrike', 'drone'];

export interface TacticalDef {
  id: TacticalId;
  name: string; nameEn: string;
  short: string; shortEn: string;
  desc: string; descEn: string;
  /** 한 판에 들고 있을 수 있는 최대 수량 */
  max: number;
  /** 던지는 물건이면 최대 거리 (조준 방향, 장애물 앞에서 멈춤) */
  range?: number;
  /** 효과 반경 */
  radius?: number;
  /** 지속 시간 (보호막 · 유인 장치 · 화염) */
  time?: number;
  /** EMP: 일반 · 특수 좀비 마비 시간 / 보스 감속 배율 · 시간 */
  stun?: number; bossSlow?: number; bossSlowTime?: number;
  /** 메디킷: 최대 체력 대비 회복 비율 */
  heal?: number;
  /** 보호막: 받는 피해 감소율 */
  reduction?: number;
  /** 화염: 초당 피해 */
  dps?: number;
  /** 드론: 한 발 피해 · 초당 발수 · 사거리 · 퍼짐(도) */
  damage?: number; fireRate?: number; spreadDeg?: number;
  /** 로켓 비행 속도 (m/s) */
  speed?: number;
  /** 바리케이드 내구도 */
  hp?: number;
  /** 아드레날린: 이동 · 연사 보너스 */
  boost?: number;
  /** 포격: 포탄 수 · 첫 탄까지 시간 */
  shells?: number; delay?: number;
  /** 화염방사기 · 클레이모어: 부채꼴 반각(도) */
  arcDeg?: number;
  /** 상점에서 크레딧으로 한 번 사야 고를 수 있음 (없으면 기본 지급) */
  price?: number;
  color: string;
}

export const TACTICAL: Record<TacticalId, TacticalDef> = {
  emp: {
    id: 'emp', name: 'EMP 수류탄', nameEn: 'EMP Grenade', short: 'EMP', shortEn: 'EMP',
    desc: '조준 방향으로 던짐. 범위 안 일반 · 특수 좀비 2.5초 마비, 보스는 1.2초 감속만', descEn: 'Thrown where you aim. Stuns infected in range for 2.5s; bosses are only slowed for 1.2s',
    max: 3, range: 11, radius: 5, stun: 2.5, bossSlow: 0.55, bossSlowTime: 1.2, color: '#6cc8ff',
  },
  medkit: {
    id: 'medkit', name: '메디킷', nameEn: 'Medkit', short: '회복', shortEn: 'HEAL',
    desc: '최대 체력의 30% 즉시 회복 (최대 체력 초과 없음 · 체력이 가득하면 쓰지 않음)', descEn: 'Instantly heals 30% of max health (no overheal; not used at full health)',
    max: 2, heal: 0.3, color: '#6dff8e',
  },
  shield: {
    id: 'shield', name: '보호막 생성기', nameEn: 'Shield Generator', short: '보호막', shortEn: 'SHIELD',
    desc: '5초 동안 받는 피해 30% 감소 (지속 중에는 다시 쓸 수 없음)', descEn: '−30% damage taken for 5s (cannot stack while active)',
    max: 2, time: 5, reduction: 0.3, color: '#8fb4ff',
  },
  decoy: {
    id: 'decoy', name: '유인 장치', nameEn: 'Decoy Beacon', short: '유인', shortEn: 'DECOY',
    desc: '조준 방향에 설치. 6초 동안 주변 일반 좀비를 끌어당김 (보스는 무시)', descEn: 'Placed where you aim. Lures nearby infected for 6s (bosses ignore it)',
    max: 2, range: 9, radius: 11, time: 6, color: '#ffd166',
  },
  incendiary: {
    id: 'incendiary', name: '소이탄', nameEn: 'Incendiary Grenade', short: '소이탄', shortEn: 'FIRE',
    desc: '조준 방향으로 던짐. 5초 동안 화염 지대 (안의 적에게 지속 피해)', descEn: 'Thrown where you aim. 5s fire zone that burns enemies inside',
    max: 3, range: 11, radius: 3.2, time: 5, dps: 34, color: '#ff8a3a',
  },
  // 사격 성능은 Viper SMG 기본값과 비슷하게 (한 발 15 · 초당 10발 ≈ 초당 150, Viper 는 17 × 12). 치명타 · 숙련도 · 무기 강화는 받지 않음
  drone: {
    id: 'drone', name: '전투 드론', nameEn: 'Combat Drone', short: '드론', shortEn: 'DRONE',
    desc: '한 번 띄우면 그 판이 끝날 때까지 머리 위를 따라다니며, 캐릭터에게 가까운 적(14m 안)부터 SMG 수준으로 자동 조준 사격', descEn: 'Once deployed, follows you for the rest of the run, auto-aiming SMG-class fire at the enemy closest to you (within 14m)',
    max: 1, time: Infinity, range: 14, damage: 15, fireRate: 10, spreadDeg: 4, price: 9000, color: '#9ff0c8',
  },
  // 자동 포탑: 조준 방향 앞에 설치 → 포탑 주변 12m 안 가장 가까운 적을 소총 수준으로 자동 사격. 25초 뒤 철수
  sentry: {
    id: 'sentry', name: '센트리건', nameEn: 'Sentry Gun', short: '포탑', shortEn: 'SENTRY',
    desc: '조준 방향 앞에 설치하는 자동 포탑. 25초 동안 포탑 주변 12m 안 가장 가까운 적을 소총 수준으로 자동 사격 (한 번에 하나)', descEn: 'Auto turret placed in front of you. For 25s it fires rifle-class rounds at the nearest enemy within 12m of it (one at a time)',
    max: 1, range: 2.6, radius: 12, time: 25, damage: 24, fireRate: 5, spreadDeg: 2.5, price: 7000, color: '#ffb35c',
  },
  // RPG: 조준 방향으로 로켓 발사 → 처음 닿는 적 · 장애물(또는 최대 거리)에서 폭발. 가운데일수록 피해가 큼, 플레이어는 피해 없음
  rpg: {
    id: 'rpg', name: 'RPG 로켓', nameEn: 'RPG Rocket', short: 'RPG', shortEn: 'RPG',
    desc: '조준 방향으로 로켓 발사. 처음 닿는 적이나 벽에서 폭발해 반경 4m 안 적에게 큰 피해 (가운데 260 → 가장자리 절반)', descEn: 'Fires a rocket where you aim. Explodes on the first enemy or wall, dealing heavy damage within 4m (260 at the center, half at the edge)',
    max: 2, range: 24, radius: 4, damage: 260, speed: 28, price: 5000, color: '#ff6a4a',
  },
  // ── 5차 추가
  claymore: {
    id: 'claymore', name: '클레이모어 지뢰', nameEn: 'Claymore Mine', short: '지뢰', shortEn: 'MINE',
    desc: '조준 방향 앞 바닥에 설치. 앞쪽 부채꼴 3m 안에 적이 들어오면 터져 앞으로 6m 안 적에게 큰 피해 (가까울수록 220 → 110, 동시에 2개까지)', descEn: 'Placed on the ground ahead. When an enemy enters the 3m cone in front, it blasts forward, hitting enemies within 6m hard (220 up close → 110)',
    max: 3, range: 1.6, radius: 6, damage: 220, arcDeg: 55, color: '#b8c46a',
  },
  barricade: {
    id: 'barricade', name: '바리케이드', nameEn: 'Barricade', short: '방벽', shortEn: 'WALL',
    desc: '조준 방향 앞에 폭 3.2m 방벽을 세움. 좀비는 지나가지 못하고 때려서 부숨 (내구도 600 · 40초, 플레이어 · 총알은 통과)', descEn: 'Raises a 3.2m wall ahead. Infected cannot pass and must smash it (600 HP · 40s; you and your bullets pass through)',
    max: 2, range: 2.4, hp: 600, time: 40, color: '#c9a46a',
  },
  adrenaline: {
    id: 'adrenaline', name: '아드레날린 주사', nameEn: 'Adrenaline Shot', short: '각성', shortEn: 'RUSH',
    desc: '8초 동안 이동 속도 · 발사 속도 +30% (지속 중에는 다시 쓸 수 없음)', descEn: '+30% move speed and fire rate for 8s (cannot stack while active)',
    max: 2, time: 8, boost: 0.3, color: '#ff5d8f',
  },
  smoke: {
    id: 'smoke', name: '연막탄', nameEn: 'Smoke Grenade', short: '연막', shortEn: 'SMOKE',
    desc: '조준 방향으로 던짐. 8초 동안 반경 4.5m 연막: 안의 좀비 이동 -45%, 플레이어가 안에 있으면 원거리 좀비가 조준하지 못함', descEn: 'Thrown where you aim. 8s smoke (4.5m): infected inside move 45% slower; ranged infected cannot target you while you are inside',
    max: 3, range: 11, radius: 4.5, time: 8, color: '#b9c2cc',
  },
  flamer: {
    id: 'flamer', name: '화염방사기', nameEn: 'Flamethrower', short: '화염', shortEn: 'FLAME',
    desc: '6초 동안 조준 방향 앞 5.5m 부채꼴에 불길을 뿜음 (초당 90 피해, 사격과 같이 쓸 수 있음)', descEn: 'Sprays fire in a 5.5m cone where you aim for 6s (90 damage per second; works while you shoot)',
    max: 2, range: 5.5, time: 6, dps: 90, arcDeg: 24, price: 12000, color: '#ff7a2a',
  },
  airstrike: {
    id: 'airstrike', name: '포격 요청', nameEn: 'Artillery Strike', short: '포격', shortEn: 'STRIKE',
    desc: '조준 지점(최대 18m)을 표시하면 1.8초 뒤 포탄 3발이 떨어짐 (한 발 반경 3.5m · 200 피해, 플레이어 무피해)', descEn: 'Marks the aim point (up to 18m); 1.8s later 3 shells land (3.5m radius · 200 damage each; you take no damage)',
    max: 1, range: 18, radius: 3.5, damage: 200, shells: 3, delay: 1.8, price: 15000, color: '#ff4040',
  },
};

/** 획득 규칙 (확률 · 수량) */
export const TACTICAL_DROP = {
  /** 판 시작 때 각 슬롯 수량 */
  startCount: 1,
  /** 일반 처치 시 획득 확률 (고른 2종 중 하나) */
  killChance: 0.012,
  /** 엘리트 처치 추가 확률 */
  eliteChance: 0.3,
  /** 웨이브 완료(다음 웨이브 시작) 때 고른 2종 중 하나 +1 */
  waveReward: 1,
  /** 특수 이벤트 보급품 상자를 주웠을 때 +1 */
  supplyReward: 1,
};

export const DEFAULT_TACTICAL: [TacticalId, TacticalId] = ['medkit', 'emp'];

/** 상점에서 사야 하는 종류인지 */
export function isPaidTactical(id: TacticalId): boolean {
  return (TACTICAL[id].price ?? 0) > 0;
}

/** 고를 수 있는지 (기본 지급이거나 이미 산 것) */
export function tacticalAvailable(id: TacticalId, owned: readonly string[]): boolean {
  return !isPaidTactical(id) || owned.includes(id);
}

export function isTacticalId(v: unknown): v is TacticalId {
  return typeof v === 'string' && (TACTICAL_IDS as string[]).includes(v);
}

/** 저장 값 정리: 서로 다른 2종 (잘못된 값 · 사지 않은 유료 종류는 기본값으로) */
export function normalizeLoadout(v: unknown, owned: readonly string[] = []): [TacticalId, TacticalId] {
  const a = Array.isArray(v) ? v.filter(isTacticalId) : [];
  const out: TacticalId[] = [];
  for (const id of [...a, ...DEFAULT_TACTICAL, ...TACTICAL_IDS]) if (!out.includes(id) && tacticalAvailable(id, owned)) out.push(id);
  return [out[0], out[1]];
}

export type UseResult = { ok: true } | { ok: false; reason: 'empty' | 'dead' | 'full' | 'active' | 'state' };

/**
 * 판 하나의 전술 보급품 보유 상태 (저장 안 함). 효과 적용은 Game 이 한다 (사용 가능 여부 · 수량만 여기서).
 */
export class TacticalKit {
  slots: [TacticalId, TacticalId] = [...DEFAULT_TACTICAL];
  readonly counts: Record<TacticalId, number> = { emp: 0, medkit: 0, shield: 0, decoy: 0, incendiary: 0, drone: 0, sentry: 0, rpg: 0, claymore: 0, barricade: 0, adrenaline: 0, smoke: 0, flamer: 0, airstrike: 0 };
  /** 통계 (테스트 · 업적 확장) */
  used = 0;
  gained = 0;

  reset(loadout: [TacticalId, TacticalId]): void {
    this.slots = [loadout[0], loadout[1]];
    for (const id of TACTICAL_IDS) this.counts[id] = 0;
    for (const id of this.slots) this.counts[id] = Math.min(TACTICAL[id].max, TACTICAL_DROP.startCount);
    this.used = this.gained = 0;
  }

  /** 슬롯 종류에 n 개 추가 (최대 수량까지). 실제로 늘어난 수 */
  add(id: TacticalId, n = 1): number {
    if (!this.slots.includes(id)) return 0;
    const before = this.counts[id];
    this.counts[id] = Math.min(TACTICAL[id].max, before + n);
    const got = this.counts[id] - before;
    this.gained += got;
    return got;
  }

  /** 고른 2종 중 덜 찬 쪽에 하나 (둘 다 가득이면 0) */
  addRandom(rng: () => number = Math.random): TacticalId | null {
    const open = this.slots.filter((id) => this.counts[id] < TACTICAL[id].max);
    if (!open.length) return null;
    const id = open[Math.floor(rng() * open.length) % open.length];
    return this.add(id) > 0 ? id : null;
  }

  /** 사용 가능 확인 (수량 · 상태). 확인이 끝나면 consume 으로 하나 소모 */
  check(id: TacticalId, s: { dead: boolean; health: number; maxHealth: number; shieldTime: number }): UseResult {
    if (s.dead) return { ok: false, reason: 'dead' };
    if (this.counts[id] <= 0) return { ok: false, reason: 'empty' };
    if (id === 'medkit' && s.health >= s.maxHealth) return { ok: false, reason: 'full' };
    if (id === 'shield' && s.shieldTime > 0) return { ok: false, reason: 'active' };
    return { ok: true };
  }

  consume(id: TacticalId): void {
    this.counts[id] = Math.max(0, this.counts[id] - 1);
    this.used++;
  }
}
