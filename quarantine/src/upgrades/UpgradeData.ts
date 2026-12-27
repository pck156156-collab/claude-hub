import { L } from '../ui/i18n';
/**
 * 강화(업그레이드) 데이터. 새 강화는 이 목록에 항목을 추가하고,
 * 능력치에 영향을 주면 StatCalculator 의 effect 처리에 한 줄을 더하면 된다.
 */

export type Rarity = 'common' | 'rare' | 'epic';

export const RARITY_INFO: Record<Rarity, { label: string; color: string; weight: number }> = {
  common: { label: '일반', color: '#9aa0a6', weight: 70 },
  rare: { label: '희귀', color: '#3d8bff', weight: 25 },
  epic: { label: '영웅', color: '#a855f7', weight: 5 },
};

/** 강화가 바꾸는 대상 */
export type EffectKind =
  | 'damagePct' | 'fireRatePct' | 'magazinePct' | 'reloadTimePct' | 'pierce' | 'critChance'
  | 'moveSpeedPct' | 'maxHealth' | 'heal' | 'damageReduction' | 'pickupRadiusPct' | 'xpGainPct'
  | 'meleeDamagePct' | 'meleeRangePct' | 'meleeSpeedPct' | 'meleeKnockbackPct' | 'meleeLifesteal'
  // 특수 (판 안에서 계속 유지되는 능력)
  | 'killBlast' | 'chainShock' | 'orbitGuard' | 'waveSentry' | 'droneRate' | 'killStreak' | 'gunLifesteal';

export type UpgradeCategory = 'attack' | 'melee' | 'survival' | 'utility' | 'special';

/** 선택 가능 조건 판단에 쓰는 현재 상황 */
export interface UpgradeContext {
  health: number;
  maxHealth: number;
  level(id: string): number;
  /** 이번 판 전술 보급품 슬롯 (드론 강화는 드론을 들고 나왔을 때만) */
  tacticalSlots?: readonly string[];
}

export interface UpgradeDef {
  id: string;
  name: string;
  /** 카드에 표시하는 한 줄 설명 */
  description: string;
  /** 짧은 기호 (카드 · HUD 아이콘) */
  icon: string;
  category: UpgradeCategory;
  rarity: Rarity;
  /** Infinity = 반복 획득 가능 */
  maxLevel: number;
  effect: EffectKind;
  /** 레벨당 효과 수치 (% 는 0.15 = 15%) */
  value: number;
  /** 즉시 효과(회복 등)만 있고 레벨이 능력치에 누적되지 않는 강화 */
  instant?: boolean;
  /** 선택 가능 조건 (없으면 항상 가능, 최대 레벨 검사는 별도) */
  condition?: (ctx: UpgradeContext) => boolean;
  /** 레벨 n 의 누적 효과 표시 (카드의 "현재 → 획득 후") */
  format: (level: number) => string;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export const UPGRADES: UpgradeDef[] = [
  // ── 공격
  {
    id: 'power-rounds', name: '강화 탄환', description: '모든 총기의 공격력이 증가합니다.', icon: '✦', category: 'attack',
    rarity: 'common', maxLevel: 5, effect: 'damagePct', value: 0.15, format: (l) => L(`공격력 +${pct(0.15 * l)}`, `Damage +${pct(0.15 * l)}`),
  },
  {
    id: 'rapid-fire', name: '속사', description: '모든 총기의 발사 속도가 빨라집니다.', icon: '»', category: 'attack',
    rarity: 'common', maxLevel: 5, effect: 'fireRatePct', value: 0.12, format: (l) => L(`발사 속도 +${pct(0.12 * l)}`, `Fire rate +${pct(0.12 * l)}`),
  },
  {
    id: 'extended-mag', name: '대용량 탄창', description: '모든 총기의 탄창 용량이 늘어납니다.', icon: '▥', category: 'attack',
    rarity: 'common', maxLevel: 5, effect: 'magazinePct', value: 0.2, format: (l) => L(`탄창 +${pct(0.2 * l)}`, `Magazine +${pct(0.2 * l)}`),
  },
  {
    id: 'quick-reload', name: '신속 재장전', description: '모든 총기의 재장전 시간이 줄어듭니다.', icon: '↻', category: 'attack',
    rarity: 'common', maxLevel: 5, effect: 'reloadTimePct', value: 0.12, format: (l) => L(`재장전 시간 -${pct(0.12 * l)}`, `Reload time -${pct(0.12 * l)}`),
  },
  {
    id: 'piercing', name: '관통 탄환', description: '총알이 좀비를 추가로 관통합니다. 관통할 때마다 피해 -30%.', icon: '⇶', category: 'attack',
    rarity: 'epic', maxLevel: 3, effect: 'pierce', value: 1, format: (l) => L(`관통 +${l}마리`, `Pierce +${l}`),
  },
  {
    id: 'critical', name: '치명타 강화', description: '총기 · 근접 공격의 치명타(피해 2배) 확률이 증가합니다.', icon: '✸', category: 'attack',
    rarity: 'rare', maxLevel: 5, effect: 'critChance', value: 0.05, format: (l) => L(`치명타 확률 ${Math.round(5 * l)}%`, `Crit chance ${Math.round(5 * l)}%`),
  },
  // ── 근접 (근접 무기에만 적용, 총기 강화와 별개)
  {
    id: 'melee-power', name: '근접 공격력 강화', description: '근접 무기 공격력이 증가합니다.', icon: '‡', category: 'melee',
    rarity: 'common', maxLevel: 5, effect: 'meleeDamagePct', value: 0.15, format: (l) => L(`근접 공격력 +${pct(0.15 * l)}`, `Melee damage +${pct(0.15 * l)}`),
  },
  {
    id: 'melee-area', name: '광역 타격', description: '근접 공격 범위(사거리)가 넓어집니다.', icon: '◠', category: 'melee',
    rarity: 'rare', maxLevel: 5, effect: 'meleeRangePct', value: 0.1, format: (l) => L(`근접 범위 +${pct(0.1 * l)}`, `Melee reach +${pct(0.1 * l)}`),
  },
  {
    id: 'melee-speed', name: '신속 타격', description: '근접 공격 간격이 줄어듭니다.', icon: '↯', category: 'melee',
    rarity: 'common', maxLevel: 5, effect: 'meleeSpeedPct', value: 0.1, format: (l) => L(`근접 간격 -${pct(0.1 * l)}`, `Melee interval -${pct(0.1 * l)}`),
  },
  {
    id: 'melee-impact', name: '충격 강화', description: '근접 공격 넉백이 강해집니다.', icon: '⇥', category: 'melee',
    rarity: 'common', maxLevel: 5, effect: 'meleeKnockbackPct', value: 0.2, format: (l) => L(`근접 넉백 +${pct(0.2 * l)}`, `Melee knockback +${pct(0.2 * l)}`),
  },
  {
    id: 'melee-leech', name: '흡혈 타격', description: '근접 공격으로 좀비를 처치하면 체력을 회복합니다 (초당 최대 12).', icon: '♰', category: 'melee',
    rarity: 'rare', maxLevel: 3, effect: 'meleeLifesteal', value: 5, format: (l) => L(`근접 처치 시 체력 +${5 * l}`, `+${5 * l} health per melee kill`),
  },
  // ── 생존
  {
    id: 'swift', name: '신속', description: '이동 속도가 증가합니다.', icon: '➟', category: 'survival',
    rarity: 'common', maxLevel: 5, effect: 'moveSpeedPct', value: 0.1, format: (l) => L(`이동 속도 +${pct(0.1 * l)}`, `Move speed +${pct(0.1 * l)}`),
  },
  {
    id: 'toughness', name: '강인함', description: '최대 체력 +20, 현재 체력도 20 회복합니다.', icon: '♥', category: 'survival',
    rarity: 'rare', maxLevel: 5, effect: 'maxHealth', value: 20, format: (l) => L(`최대 체력 +${20 * l}`, `Max health +${20 * l}`),
  },
  {
    id: 'first-aid', name: '응급 치료', description: '체력을 30 회복합니다. 반복 획득 가능.', icon: '✚', category: 'survival',
    rarity: 'common', maxLevel: Infinity, effect: 'heal', value: 30, instant: true,
    // 체력이 가득 차 있으면 등장하지 않음
    condition: (c) => c.health < c.maxHealth,
    format: () => L('체력 30 회복', 'Heal 30'),
  },
  {
    id: 'armor', name: '방탄 장비', description: '받는 피해가 줄어듭니다.', icon: '◈', category: 'survival',
    rarity: 'rare', maxLevel: 5, effect: 'damageReduction', value: 0.08,
    // 곱셈 누적: 1 - 0.92^레벨 (5레벨 34%) → 신속 + 방탄 조합이 무적에 가까워지지 않게
    format: (l) => L(`받는 피해 -${pct(1 - Math.pow(0.92, l))}`, `Damage taken -${pct(1 - Math.pow(0.92, l))}`),
  },
  // ── 유틸리티
  {
    id: 'magnet', name: '자석', description: '경험치 획득 범위가 넓어집니다.', icon: '⊛', category: 'utility',
    rarity: 'common', maxLevel: 5, effect: 'pickupRadiusPct', value: 0.25, format: (l) => L(`획득 범위 +${pct(0.25 * l)}`, `Pickup range +${pct(0.25 * l)}`),
  },
  {
    id: 'xp-boost', name: '경험치 증폭', description: '획득 경험치가 증가합니다.', icon: '✧', category: 'utility',
    rarity: 'rare', maxLevel: 5, effect: 'xpGainPct', value: 0.15, format: (l) => L(`경험치 +${pct(0.15 * l)}`, `XP +${pct(0.15 * l)}`),
  },
  // ── 특수 (판 안에서 계속 유지되는 능력)
  {
    id: 'kill-blast', name: '시체 폭발', description: '처치한 좀비가 확률로 터져 주변 2.5m 안 적에게 45 피해 (폭발로 죽은 좀비는 다시 터지지 않음 · 보스 제외).', icon: '✺', category: 'special',
    rarity: 'rare', maxLevel: 3, effect: 'killBlast', value: 0.15, format: (l) => L(`처치 시 ${Math.round(15 * l)}% 확률 폭발`, `${Math.round(15 * l)}% chance to explode on kill`),
  },
  {
    id: 'chain-shock', name: '전격 탄', description: '총알이 맞힌 적 주변 4m 안 2마리에게 전기가 튀어 그 피해의 40%를 줍니다.', icon: 'ϟ', category: 'special',
    rarity: 'rare', maxLevel: 3, effect: 'chainShock', value: 0.15, format: (l) => L(`명중 시 ${Math.round(15 * l)}% 확률 전기`, `${Math.round(15 * l)}% chance to arc on hit`),
  },
  {
    id: 'orbit-guard', name: '방어 구체', description: '몸 주위를 도는 빛 구체. 닿은 적에게 20 피해를 주고 밀쳐냅니다 (같은 적은 0.5초마다).', icon: '◎', category: 'special',
    rarity: 'epic', maxLevel: 3, effect: 'orbitGuard', value: 1, format: (l) => L(`구체 ${l}개`, `${l} orb${l > 1 ? 's' : ''}`),
  },
  {
    id: 'wave-sentry', name: '지원 포탑', description: '웨이브가 시작될 때마다 옆에 센트리건이 자동으로 설치됩니다 (25초, 구매 여부와 무관).', icon: '⊥', category: 'special',
    rarity: 'epic', maxLevel: 1, effect: 'waveSentry', value: 1, format: () => L('웨이브마다 센트리건', 'Sentry every wave'),
  },
  {
    id: 'drone-overclock', name: '드론 과급', description: '전투 드론의 발사 속도가 빨라집니다 (드론을 들고 출격했을 때만 등장).', icon: '⌖', category: 'special',
    rarity: 'rare', maxLevel: 3, effect: 'droneRate', value: 0.25, condition: (c) => !!c.tacticalSlots?.includes('drone'),
    format: (l) => L(`드론 발사 속도 +${pct(0.25 * l)}`, `Drone fire rate +${pct(0.25 * l)}`),
  },
  {
    id: 'kill-streak', name: '연속 처치', description: '3초 안에 이어서 처치할 때마다 총기 공격력이 쌓입니다 (최대 10번, 3초 동안 처치가 없으면 초기화).', icon: '⋙', category: 'special',
    rarity: 'rare', maxLevel: 3, effect: 'killStreak', value: 0.02, format: (l) => L(`처치당 공격력 +${pct(0.02 * l)} (최대 +${pct(0.2 * l)})`, `+${pct(0.02 * l)} damage per kill (max +${pct(0.2 * l)})`),
  },
  {
    id: 'gun-leech', name: '흡혈 탄', description: '총으로 좀비를 처치하면 체력을 회복합니다 (초당 최대 10).', icon: '♡', category: 'special',
    rarity: 'rare', maxLevel: 3, effect: 'gunLifesteal', value: 2, format: (l) => L(`총 처치 시 체력 +${2 * l}`, `+${2 * l} health per gun kill`),
  },
];

export const UPGRADE_BY_ID: Record<string, UpgradeDef> = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));
