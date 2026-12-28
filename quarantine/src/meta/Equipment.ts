/**
 * 장비 (영구 성장 1차): 슬롯 · 등급 · 장비 목록 · 상점 · 보급 상자 · 방어력 · 판 보상.
 * 밸런스 수치는 모두 이 파일의 데이터로 관리한다. 화면 · 저장과 무관한 순수 계산만 둔다 (단위 테스트 대상).
 */
import { L } from '../ui/i18n';

export type SlotId = 'head' | 'body' | 'armor' | 'hands' | 'legs' | 'feet' | 'back';
export const SLOTS: SlotId[] = ['head', 'body', 'armor', 'hands', 'legs', 'feet', 'back'];

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

export const RARITY: Record<Rarity, { ko: string; en: string; color: string; source: 'shop' | 'crate' }> = {
  common: { ko: '일반', en: 'Common', color: '#9aa0a6', source: 'shop' },
  uncommon: { ko: '고급', en: 'Uncommon', color: '#4fbf5a', source: 'shop' },
  rare: { ko: '희귀', en: 'Rare', color: '#3d8bff', source: 'shop' },
  epic: { ko: '영웅', en: 'Epic', color: '#a855f7', source: 'crate' },
  legendary: { ko: '전설', en: 'Legendary', color: '#ff8a1f', source: 'crate' },
};
export const rarityName = (r: Rarity) => L(RARITY[r].ko, RARITY[r].en);

export const SLOT_NAME: Record<SlotId, { ko: string; en: string }> = {
  head: { ko: '머리', en: 'Head' },
  body: { ko: '상의', en: 'Body' },
  armor: { ko: '방탄조끼', en: 'Armor' },
  hands: { ko: '장갑', en: 'Hands' },
  legs: { ko: '바지', en: 'Legs' },
  feet: { ko: '신발', en: 'Feet' },
  back: { ko: '배낭', en: 'Back' },
};
export const slotName = (s: SlotId) => L(SLOT_NAME[s].ko, SLOT_NAME[s].en);

// ── 외형 (PlayerSkin 이 해석). 색은 0xRRGGBB
export type Pattern = 'solid' | 'camo' | 'check' | 'stripe';
export type HeadKind = 'cap' | 'beanie' | 'hardhat' | 'helmet';
export type ArmorKind = 'soft' | 'plate' | 'heavy';
export type PackKind = 'daypack' | 'hiking' | 'military' | 'radio' | 'tanks';
export type Look =
  | { slot: 'head'; kind: HeadKind; color: number; accent?: number; extra?: 'nvg' | 'visor' | 'goggles'; model?: string }
  | { slot: 'body'; color: number; color2?: number; pattern?: Pattern; bulk: number }
  | { slot: 'armor'; kind: ArmorKind; color: number; accent?: number; model?: string }
  | { slot: 'hands'; color: number; fingerless?: boolean; cuff?: number }
  | { slot: 'legs'; color: number; color2?: number; pattern?: Pattern; bulk: number; kneepads?: number }
  | { slot: 'feet'; color: number; sole?: number; boot: number; bulk?: number }
  | { slot: 'back'; kind: PackKind; color: number; accent?: number; model?: string };

/**
 * art: 외형을 만든 방식 (보고 · 상점 표시)
 * - 'mesh': 주인공 3D 모델의 실제 메시(스킨)를 색 · 무늬 · 굵기로 바꿈 (애니메이션 그대로 따라감)
 * - 'shell': 주인공 메시 표면에서 떼어 낸 껍질 메시 (같은 뼈대로 스킨) — 자체 제작 임시 모델
 * - 'temp': 뼈에 붙인 자체 제작 로우폴리 모델 — 임시 모델
 */
export type Art = 'mesh' | 'shell' | 'temp';

export interface ItemDef {
  id: string;
  slot: SlotId;
  rarity: Rarity;
  ko: string;
  en: string;
  defense: number;
  /** 상점 가격 (보급 상자 전용 · 시작 장비는 0) */
  price: number;
  look: Look;
  art: Art;
  /** 처음부터 가지고 있는 장비 (기존 주인공 외형) */
  starter?: boolean;
  /** 고유 능력 (희귀 이상만). 수치는 ABILITY_VALUES 에서 등급별로 정함 */
  ability?: AbilityKind;
}

const I = (id: string, slot: SlotId, rarity: Rarity, ko: string, en: string, defense: number, price: number, art: Art, look: Look, starter = false): ItemDef =>
  ({ id, slot, rarity, ko, en, defense, price, art, look, starter });

export const ITEMS: ItemDef[] = [
  // HEAD
  I('cap_old', 'head', 'common', '낡은 야구모자', 'Worn Ball Cap', 1, 0, 'shell', { slot: 'head', kind: 'cap', color: 0x7a2a1f, model: 'cap_old' }, true),
  I('beanie', 'head', 'common', '니트 비니', 'Knit Beanie', 2, 400, 'shell', { slot: 'head', kind: 'beanie', color: 0x3b4a5a }),
  I('hardhat', 'head', 'uncommon', '작업용 안전모', 'Hard Hat', 5, 1200, 'shell', { slot: 'head', kind: 'hardhat', color: 0xd9a521, model: 'helmet_hard' }),
  I('helmet_tac', 'head', 'rare', '전술 헬멧', 'Tactical Helmet', 9, 3600, 'shell', { slot: 'head', kind: 'helmet', color: 0x4f5540, extra: 'goggles', accent: 0x1c1c1c, model: 'helmet_tac' }),
  I('helmet_nvg', 'head', 'epic', '야간투시 헬멧', 'Night-Vision Helmet', 14, 0, 'shell', { slot: 'head', kind: 'helmet', color: 0x2b2e2f, extra: 'nvg', accent: 0x55ff99, model: 'helmet_nvg' }),
  I('helmet_hazmat', 'head', 'legendary', '격리부대 방호 헬멧', 'Containment Helmet', 20, 0, 'shell', { slot: 'head', kind: 'helmet', color: 0xd8d6cc, extra: 'visor', accent: 0xff8a1f, model: 'helmet_qrf' }),
  // BODY
  I('jacket_denim', 'body', 'common', '데님 재킷', 'Denim Jacket', 2, 500, 'mesh', { slot: 'body', color: 0x3c5a85, bulk: 1.04 }),
  I('jacket_flannel', 'body', 'uncommon', '사냥꾼 플란넬 셔츠', "Hunter's Flannel", 4, 1500, 'mesh', { slot: 'body', color: 0x8c2a22, color2: 0x1d1a1a, pattern: 'check', bulk: 1.03 }),
  I('jacket_riot', 'body', 'rare', '기동대 전투복', 'Riot Duty Jacket', 7, 4000, 'mesh', { slot: 'body', color: 0x1f2a3a, color2: 0x2c3a4e, pattern: 'stripe', bulk: 1.08 }),
  I('fatigue_camo', 'body', 'epic', '위장 전투복', 'Camo Fatigues', 11, 0, 'mesh', { slot: 'body', color: 0x4a5235, color2: 0x2e3324, pattern: 'camo', bulk: 1.07 }),
  I('suit_hazmat', 'body', 'legendary', '격리 방호복 상의', 'Hazmat Suit Top', 16, 0, 'mesh', { slot: 'body', color: 0xd8b21c, color2: 0x8a6f10, pattern: 'stripe', bulk: 1.12 }),
  // ARMOR
  I('vest_light', 'armor', 'common', '경량 보호조끼', 'Light Vest', 4, 600, 'shell', { slot: 'armor', kind: 'soft', color: 0x2a2d2e, model: 'vest_light' }),
  I('vest_police', 'armor', 'uncommon', '경찰 방탄조끼', 'Police Vest', 8, 1800, 'shell', { slot: 'armor', kind: 'soft', color: 0x1b2433, accent: 0xd9d9d9, model: 'vest_police' }),
  I('carrier_plate', 'armor', 'rare', '플레이트 캐리어', 'Plate Carrier', 13, 5200, 'temp', { slot: 'armor', kind: 'plate', color: 0x545a40, accent: 0x3a3f2c, model: 'vest_plate' }),
  I('carrier_heavy', 'armor', 'epic', '중장갑 캐리어', 'Heavy Carrier', 18, 0, 'temp', { slot: 'armor', kind: 'heavy', color: 0x232526, accent: 0x3a3d3f, model: 'vest_heavy' }),
  I('armor_qrf', 'armor', 'legendary', '격리부대 강화 장갑', 'QRF Exo Armor', 26, 0, 'temp', { slot: 'armor', kind: 'heavy', color: 0x2e3133, accent: 0xff8a1f, model: 'vest_qrf' }),
  // HANDS
  I('gloves_work', 'hands', 'common', '작업 장갑', 'Work Gloves', 1, 300, 'mesh', { slot: 'hands', color: 0xb08a55 }),
  I('gloves_fingerless', 'hands', 'uncommon', '핑거리스 장갑', 'Fingerless Gloves', 2, 900, 'mesh', { slot: 'hands', color: 0x1e1e1e, fingerless: true }),
  I('gloves_tac', 'hands', 'rare', '전술 장갑', 'Tactical Gloves', 4, 2400, 'mesh', { slot: 'hands', color: 0x4a4f3a, cuff: 1.12 }),
  I('gloves_kevlar', 'hands', 'epic', '케블라 강화 장갑', 'Kevlar Gauntlets', 7, 0, 'mesh', { slot: 'hands', color: 0x18191a, cuff: 1.22 }),
  I('gloves_qrf', 'hands', 'legendary', '격리부대 장갑', 'QRF Gauntlets', 10, 0, 'mesh', { slot: 'hands', color: 0xd96a12, cuff: 1.25 }),
  // LEGS
  I('pants_jeans', 'legs', 'common', '청바지', 'Jeans', 2, 500, 'mesh', { slot: 'legs', color: 0x2f4766, bulk: 1.0 }),
  I('pants_cargo', 'legs', 'uncommon', '카고 바지', 'Cargo Pants', 4, 1500, 'mesh', { slot: 'legs', color: 0x6b6248, bulk: 1.08 }),
  I('pants_tac', 'legs', 'rare', '전술 바지', 'Tactical Pants', 7, 4000, 'shell', { slot: 'legs', color: 0x3a3f33, bulk: 1.06, kneepads: 0x1c1d1e }),
  I('pants_camo', 'legs', 'epic', '위장 전투 바지', 'Camo Trousers', 11, 0, 'shell', { slot: 'legs', color: 0x4a5235, color2: 0x2e3324, pattern: 'camo', bulk: 1.07, kneepads: 0x23251c }),
  I('pants_hazmat', 'legs', 'legendary', '격리 방호복 하의', 'Hazmat Suit Bottom', 16, 0, 'mesh', { slot: 'legs', color: 0xd8b21c, color2: 0x8a6f10, pattern: 'stripe', bulk: 1.14 }),
  // FEET
  I('shoes_sneaker', 'feet', 'common', '운동화', 'Sneakers', 1, 300, 'mesh', { slot: 'feet', color: 0xd9d9d6, sole: 0x3a3a3a, boot: 0 }),
  I('boots_work', 'feet', 'uncommon', '작업화', 'Work Boots', 3, 1000, 'mesh', { slot: 'feet', color: 0x8a6239, sole: 0x2a2018, boot: 0.22, bulk: 1.08 }),
  I('boots_tac', 'feet', 'rare', '전술 부츠', 'Combat Boots', 5, 2800, 'mesh', { slot: 'feet', color: 0x1d1d1d, sole: 0x111111, boot: 0.38, bulk: 1.12 }),
  I('boots_jungle', 'feet', 'epic', '정글 부츠', 'Jungle Boots', 8, 0, 'mesh', { slot: 'feet', color: 0x4a5235, sole: 0x151515, boot: 0.45, bulk: 1.14 }),
  I('boots_hazmat', 'feet', 'legendary', '격리 방호 장화', 'Hazmat Boots', 12, 0, 'mesh', { slot: 'feet', color: 0x161616, sole: 0xd8b21c, boot: 0.55, bulk: 1.2 }),
  // BACK
  I('pack_old', 'back', 'common', '낡은 배낭', 'Worn Backpack', 1, 0, 'temp', { slot: 'back', kind: 'daypack', color: 0x6d5c3c, accent: 0x1b1c1c, model: 'pack_old' }, true),
  I('pack_hiking', 'back', 'uncommon', '등산 배낭', 'Hiking Pack', 2, 1200, 'temp', { slot: 'back', kind: 'hiking', color: 0x2f5a7a, accent: 0x7a3f22, model: 'pack_hiking' }),
  I('pack_mil', 'back', 'rare', '군용 배낭', 'Military Rucksack', 4, 3200, 'temp', { slot: 'back', kind: 'military', color: 0x4f5540, accent: 0x353a2a, model: 'pack_mil' }),
  I('pack_radio', 'back', 'epic', '무전 배낭', 'Radio Pack', 6, 0, 'temp', { slot: 'back', kind: 'radio', color: 0x2b2e2f, accent: 0x6fd8ff, model: 'pack_radio' }),
  I('pack_oxygen', 'back', 'legendary', '산소 공급 장치', 'Air Supply Pack', 9, 0, 'temp', { slot: 'back', kind: 'tanks', color: 0xd8d6cc, accent: 0xff8a1f, model: 'pack_qrf' }),
];

// ── 장비 고유 능력 (2차)
/**
 * 부위마다 한 종류. 일반 · 고급은 능력 없음, 희귀 약함 · 영웅 보통 · 전설 강함.
 * - special: 특수 공격(보스 내려찍기 · 돌진, 독 침, 환경 위험) 피해 감소
 * - maxHp: 최대 체력 증가
 * - dr: 최종 피해 감소 (방어력 · 강화 감소 뒤에 곱으로)
 * - reload: 재장전 시간 감소
 * - move: 이동 속도 증가 (바지 · 신발 공용 — 스태미나 시스템이 없어 바지도 이동 속도)
 * - pickup: 경험치 결정 수집 반경 증가 (회복 아이템 · 소지 한도 시스템이 없어 기존 수집 반경으로 대체)
 */
export type AbilityKind = 'special' | 'maxHp' | 'dr' | 'reload' | 'move' | 'pickup';
export const SLOT_ABILITY: Record<SlotId, AbilityKind> = { head: 'special', body: 'maxHp', armor: 'dr', hands: 'reload', legs: 'move', feet: 'move', back: 'pickup' };
/** 등급별 수치 (maxHp 는 체력, 나머지는 비율) */
export const ABILITY_VALUES: Record<AbilityKind, Partial<Record<Rarity, number>>> = {
  special: { rare: 0.05, epic: 0.08, legendary: 0.12 },
  maxHp: { rare: 5, epic: 10, legendary: 15 },
  dr: { rare: 0.03, epic: 0.05, legendary: 0.08 },
  reload: { rare: 0.05, epic: 0.08, legendary: 0.12 },
  move: { rare: 0.02, epic: 0.03, legendary: 0.05 },
  pickup: { rare: 0.1, epic: 0.2, legendary: 0.3 },
};
/** 신발은 이동 속도 주 부위라 바지보다 조금 큼 */
const FEET_MOVE: Partial<Record<Rarity, number>> = { rare: 0.03, epic: 0.05, legendary: 0.07 };
/** 합산 상한 (장비 능력끼리 합친 값) */
export const ABILITY_CAPS: Record<AbilityKind, number> = { special: 0.15, maxHp: 30, dr: 0.1, reload: 0.15, move: 0.1, pickup: 0.4 };

for (const it of ITEMS) if (it.rarity === 'rare' || it.rarity === 'epic' || it.rarity === 'legendary') it.ability = SLOT_ABILITY[it.slot];

/** 장비 한 개의 능력 수치 (없으면 0) */
export function abilityValue(it: ItemDef): number {
  if (!it.ability) return 0;
  const t = it.slot === 'feet' ? FEET_MOVE : ABILITY_VALUES[it.ability];
  return t[it.rarity] ?? 0;
}

export interface GearAbilities { special: number; maxHp: number; dr: number; reload: number; move: number; pickup: number }
export const NO_ABILITIES: GearAbilities = { special: 0, maxHp: 0, dr: 0, reload: 0, move: 0, pickup: 0 };

/** 착용한 장비의 능력 합 (상한 적용). 보관함의 미착용 장비는 제외 */
export function gearAbilities(equipped: Partial<Record<SlotId, string | null>>): GearAbilities {
  const out = { ...NO_ABILITIES };
  for (const s of SLOTS) {
    const id = equipped[s];
    const it = id ? ITEM_BY_ID[id] : undefined;
    if (it && it.slot === s && it.ability) out[it.ability] += abilityValue(it);
  }
  for (const k of Object.keys(out) as AbilityKind[]) out[k] = Math.min(ABILITY_CAPS[k], +out[k].toFixed(4));
  return out;
}

/** 능력 설명 (예: "재장전 속도 +5%") */
export function abilityText(kind: AbilityKind, v: number): string {
  const pct = `${Math.round(v * 100)}%`;
  switch (kind) {
    case 'special': return L(`특수 공격 피해 −${pct}`, `Special attack damage −${pct}`);
    case 'maxHp': return L(`최대 체력 +${v}`, `Max health +${v}`);
    case 'dr': return L(`받는 피해 추가 −${pct}`, `Extra damage reduction −${pct}`);
    case 'reload': return L(`재장전 시간 −${pct}`, `Reload time −${pct}`);
    case 'move': return L(`이동 속도 +${pct}`, `Move speed +${pct}`);
    case 'pickup': return L(`경험치 수집 반경 +${pct}`, `XP pickup radius +${pct}`);
  }
}
export const itemAbilityText = (it: ItemDef): string => (it.ability ? abilityText(it.ability, abilityValue(it)) : '');

export const ITEM_BY_ID: Record<string, ItemDef> = Object.fromEntries(ITEMS.map((i) => [i.id, i]));
export const itemName = (i: ItemDef) => L(i.ko, i.en);
export const STARTER_IDS = ITEMS.filter((i) => i.starter).map((i) => i.id);

/** 상점에서 직접 살 수 있는 장비 (일반 ~ 희귀, 시작 장비 제외) */
export const SHOP_ITEMS = ITEMS.filter((i) => RARITY[i.rarity].source === 'shop' && !i.starter);

// ── 특수 보급 상자
export const CRATE = {
  price: 15000,
  /** 등급 확률 (합 1) */
  odds: { epic: 0.9, legendary: 0.1 } as Record<'epic' | 'legendary', number>,
  /** 연속으로 전설이 안 나온 횟수가 이 값이면 다음 뽑기는 전설 확정 (20회 실패 → 21번째 확정) */
  pity: 20,
  /** 보급품 조각으로 여는 비용 (보스 처치로 얻음). 크레딧 개봉과 같은 확률 · 같은 천장 */
  fragments: 10,
  /** 이미 가진 장비가 나오면 환급 */
  refund: { epic: 3000, legendary: 8000 } as Record<'epic' | 'legendary', number>,
};
export const CRATE_POOL = {
  epic: ITEMS.filter((i) => i.rarity === 'epic'),
  legendary: ITEMS.filter((i) => i.rarity === 'legendary'),
};

export interface CrateRoll {
  item: ItemDef;
  rarity: 'epic' | 'legendary';
  /** 천장으로 확정된 전설 */
  pityHit: boolean;
  duplicate: boolean;
  refund: number;
  /** 뽑기 후 천장 카운터 */
  pityAfter: number;
}

/**
 * 보급 상자 한 번. rng 는 [0,1) 두 번 사용 (등급 · 장비).
 * pity = 지금까지 연속으로 전설이 안 나온 횟수.
 */
export function rollCrate(pity: number, owned: ReadonlySet<string>, rng: () => number): CrateRoll {
  const pityHit = pity >= CRATE.pity;
  const legendary = pityHit || rng() < CRATE.odds.legendary;
  const rarity = legendary ? 'legendary' : 'epic';
  const pool = CRATE_POOL[rarity];
  const item = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
  const duplicate = owned.has(item.id);
  return { item, rarity, pityHit, duplicate, refund: duplicate ? CRATE.refund[rarity] : 0, pityAfter: legendary ? 0 : pity + 1 };
}

// ── 방어력
/** 피해 감소율 = 방어력 / (방어력 + 100) */
export function armorReduction(defense: number): number {
  const d = Math.max(0, defense);
  return d / (d + 100);
}

/** 착용한 장비만 합산 (보관함의 미착용 장비는 제외) */
export function totalDefense(equipped: Partial<Record<SlotId, string | null>>): number {
  let sum = 0;
  for (const s of SLOTS) {
    const id = equipped[s];
    const it = id ? ITEM_BY_ID[id] : undefined;
    if (it && it.slot === s) sum += it.defense;
  }
  return sum;
}

// ── 판 보상
export const REWARD = { perKill: 2, perWave: 50, perBoss: 200, perMinute: 20 };
/** 보스 특별 보상: 보스 1마리당 보급품 조각 (강화 보스 = 같은 판 2번째 이후 보스는 2개) */
export const BOSS_FRAGMENTS = { normal: 1, empowered: 2 };

export interface RunSummary {
  kills: number;
  /** 완료한 웨이브 수 */
  waves: number;
  bosses: number;
  /** 생존 시간 (초) */
  time: number;
  /** 난이도 크레딧 배율 (어려움 1.8, 없으면 1) */
  mul?: number;
}
export interface RunReward {
  kills: number;
  waves: number;
  bosses: number;
  time: number;
  total: number;
}

/** 항목별 크레딧 (정수). 생존 시간은 초 단위 비례 (1분 = 20) 후 내림 */
export function computeReward(s: RunSummary): RunReward {
  const n = (v: number) => Math.max(0, Math.floor(Number.isFinite(v) ? v : 0));
  const m = typeof s.mul === 'number' && Number.isFinite(s.mul) ? Math.max(0, Math.min(3, s.mul)) : 1;
  const kills = n(n(s.kills) * REWARD.perKill * m);
  const waves = n(n(s.waves) * REWARD.perWave * m);
  const bosses = n(n(s.bosses) * REWARD.perBoss * m);
  const time = n((Math.max(0, s.time || 0) / 60) * REWARD.perMinute * m);
  return { kills, waves, bosses, time, total: kills + waves + bosses + time };
}
