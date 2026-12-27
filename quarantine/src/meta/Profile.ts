/**
 * 영구 저장 프로필: 크레딧 · 보유 장비 · 착용 장비 · 보급 상자 천장 · 누적 통계 · 정산한 판 기록.
 *
 * 저장 방식
 * - localStorage 키 하나(KEY)에 JSON 한 덩어리로 저장한다. setItem 한 번은 통째로 쓰이거나 실패하므로,
 *   "크레딧 차감 + 장비 지급" 처럼 함께 바뀌어야 하는 값은 항상 같은 한 번의 저장으로 처리한다 (반쪽 저장 없음).
 * - 거래 직전에 저장소를 다시 읽어 다른 탭 · 이전 실행의 최신 값 위에서 계산한다.
 * - 저장에 실패하면(용량 초과 등) 거래를 되돌리고 실패로 알린다. 저장소를 아예 쓸 수 없는 환경이면 이번 실행 동안만 기억한다.
 * - 판 보상은 판마다 고유 id 로 한 번만 지급한다 (정산한 id 를 함께 저장).
 * - 기존 저장 데이터(최고 기록 · 설정)는 건드리지 않는다. 프로필이 없으면 새로 만들고 기존 최고 웨이브를 옮겨 온다.
 * - 2차(v2): 보급품 조각 · 선택한 출격 계약 · 계약 완료 기록 · 보스별 조각 지급 기록 · 누적 처치 등.
 *   v1 저장은 지우지 않고 그대로 읽어 새 항목만 기본값으로 채운다 (같은 키, 크레딧 · 장비 · 천장 유지).
 * - 3차(v3): 장비 도감 수집 기록(collected) · 탈출 성공 횟수 · 위험 보너스 누적. v2 이하 저장은 그대로 읽고,
 *   이미 보유한 장비는 수집 완료로 인정한다 (collected = 이전 collected ∪ owned).
 * - 4차(v4): 보스 전투 기록(bossRecord) · 업적 달성/보상 지급 기록(achievements) · 처치 기록 키(bossLog) ·
 *   전술 보급품 슬롯 선택(tactical). v3 이하 저장은 그대로 읽고 새 항목만 기본값 (크레딧 · 장비 · 조각 · 도감 유지).
 *   기존 누적 보스 처치 수(stats.bosses)는 판 정산 통계라 업적 판정에 쓰지 않는다 (4차부터 실제 처치 사건으로만 집계)
 * - 로컬 저장 게임이므로 기기 안 데이터 조작을 완전히 막을 수는 없다.
 */
import { CRATE, CrateRoll, ITEM_BY_ID, RARITY, RunReward, RunSummary, SLOTS, STARTER_IDS, SlotId, computeReward, gearAbilities, rollCrate, totalDefense, type GearAbilities } from './Equipment';
import { CONTRACT_BY_ID } from './Contracts';
import { riskPayout, type RiskPayout } from './Extraction';
import { ACHIEVEMENTS, ACHIEVEMENT_BY_ID, addKill, freshBossStats, type AchievementId, type BossKillRecord, type BossRecordStats } from './Achievements';
import { isPaidTactical, isTacticalId, normalizeLoadout, TACTICAL, type TacticalId } from './Tactical';
import { isGunId, isMeleeId, isPaidWeapon, isWeaponId, normalizeGunLoadout, normalizeMeleeLoadout, normalizeWeaponLevels, normalizeWeaponsOwned, STARTER_WEAPONS } from './Armory';
import { ARMORY, upgradeCost, weaponPrice, type GunId, type MeleeId } from '../weapons/WeaponData';

export const PROFILE_KEY = 'quarantine.profile.v1';
export const VERSION = 4;
/** 다른 탭과 거래를 차례로 처리하는 잠금 이름 */
const PROFILE_LOCK = 'quarantine.profile';
/** 정산한 판 id 를 최근 몇 개까지 기억할지 */
const SETTLED_KEEP = 40;
/** 보스 조각을 지급한 보스 개체 키를 최근 몇 개까지 기억할지 */
const BOSS_KEEP = 80;

export interface ProfileData {
  v: number;
  credits: number;
  owned: string[];
  equipped: Record<SlotId, string | null>;
  /** 연속으로 전설이 안 나온 보급 상자 횟수 */
  pity: number;
  stats: ProfileStats;
  settled: string[];
  /** 보급품 조각 (보스 처치 보상) */
  fragments: number;
  /** 다음 출격에 쓸 계약 (없으면 null) */
  contract: string | null;
  /** 계약별 완료 횟수 */
  contracts: Record<string, number>;
  /** 조각을 지급한 보스 개체 ("판id#보스id") — 같은 보스에 두 번 지급하지 않음 */
  bossKeys: string[];
  /** 장비 도감: 한 번이라도 얻은 장비 (착용 해제 · 보관과 무관하게 영구 기록) */
  collected: string[];
  /** 4차: 보스 전투 누적 기록 */
  bossRecord: BossRecordStats;
  /** 4차: 업적 — 달성 시각(ms) · 보상 지급 여부 */
  achievements: Partial<Record<AchievementId, { at: number; claimed: boolean }>>;
  /** 4차: 기록한 보스 처치 ("판id#보스id") — 같은 처치를 두 번 세지 않음 */
  bossLog: string[];
  /** 4차: 전술 보급품 슬롯 2칸에 넣을 종류 */
  tactical: [TacticalId, TacticalId];
  /** 상점에서 산 유료 전술 보급품 (드론 · 센트리건 · RPG) — 한 번 사면 계속 고를 수 있음 */
  tacticalOwned: TacticalId[];
  /** 5차 무기고: 보유 무기 (기본 3종 포함) · 무기별 강화 단계 · 출격 장착 */
  weaponsOwned: string[];
  weaponLevels: Record<string, number>;
  gunLoadout: [GunId, GunId];
  meleeLoadout: MeleeId;
}

/** 보스 처치 기록 결과: 이번에 새로 달성한 업적 · 지급한 크레딧 */
export interface BossKillResult { unlocked: AchievementId[]; credits: number }

export interface ProfileStats {
  totalEarned: number; bestWave: number; plays: number; crates: number;
  /** 누적 처치 · 보스 처치 · 최장 생존(초) · 완료한 계약 수 · 얻은 조각 · 조각으로 연 상자 */
  totalKills: number; bosses: number; bestTime: number; contractsDone: number; fragmentsEarned: number; fragmentCrates: number;
  /** 3차: 안전 탈출 성공 횟수 · 지급된 위험 보너스 누적 */
  extractions: number; riskEarned: number;
}

/** 판 정산 결과: 일반 보상 + 계약 보상 + 이번 판 보스 조각 */
export interface RunSettlement {
  base: RunReward;
  contractId: string | null;
  contract: number;
  /** 크레딧 합계 (일반 + 계약) */
  total: number;
  fragments: number;
  /** 위험 보너스 (탈출 모드만. 없으면 paid 0) — total 에 포함 */
  risk: RiskPayout;
  /** 특수 이벤트 보상 (보급품 · 생존 보상) — total 에 포함, 배율 없음 */
  event: number;
}

/** 판 정산 때 넘기는 위험 보너스 장부 스냅숏 */
export interface RiskInput { secured: number; atRisk: number; extracted: boolean }

export type BuyResult = { ok: true } | { ok: false; reason: 'owned' | 'credits' | 'not-for-sale' | 'save' | 'max' | 'not-owned' };
export type CratePay = 'credits' | 'fragments';
export type CrateResult = { ok: true; roll: CrateRoll; creditsAfter: number; pay: CratePay } | { ok: false; reason: 'credits' | 'fragments' | 'save' };

function fresh(bestWave = 0): ProfileData {
  const equipped = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
  for (const id of STARTER_IDS) equipped[ITEM_BY_ID[id].slot] = id;
  return {
    v: VERSION, credits: 0, owned: [...STARTER_IDS], equipped, pity: 0,
    stats: { totalEarned: 0, bestWave, plays: 0, crates: 0, totalKills: 0, bosses: 0, bestTime: 0, contractsDone: 0, fragmentsEarned: 0, fragmentCrates: 0, extractions: 0, riskEarned: 0 },
    settled: [], fragments: 0, contract: null, contracts: {}, bossKeys: [], collected: [...STARTER_IDS],
    bossRecord: freshBossStats(), achievements: {}, bossLog: [], tactical: normalizeLoadout(null), tacticalOwned: [],
    weaponsOwned: [...STARTER_WEAPONS], weaponLevels: {}, gunLoadout: normalizeGunLoadout(null, STARTER_WEAPONS), meleeLoadout: normalizeMeleeLoadout(null, STARTER_WEAPONS),
  };
}

const int = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : d);

/** 읽은 값 정리 (모르는 장비 id 제거 · 착용은 보유한 같은 슬롯 장비만 · 숫자는 0 이상 정수) */
export function normalize(raw: unknown, bestWave = 0): ProfileData {
  const base = fresh(bestWave);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<ProfileData>;
  const owned = Array.from(new Set([...(Array.isArray(r.owned) ? r.owned : []), ...STARTER_IDS])).filter((id) => typeof id === 'string' && ITEM_BY_ID[id]);
  const equipped = { ...base.equipped };
  if (r.equipped && typeof r.equipped === 'object') {
    for (const s of SLOTS) {
      const id = (r.equipped as Record<string, unknown>)[s];
      equipped[s] = typeof id === 'string' && owned.includes(id) && ITEM_BY_ID[id].slot === s ? id : id === null ? null : base.equipped[s];
    }
  }
  const st = (r.stats ?? {}) as Partial<ProfileData['stats']>;
  // 산 유료 전술 보급품 (이전 저장에는 없음 → 없음. 이전에 무료로 고를 수 있던 드론도 이제는 사야 함)
  const wOwned = normalizeWeaponsOwned(r.weaponsOwned);
  const tacOwned = Array.isArray(r.tacticalOwned) ? Array.from(new Set(r.tacticalOwned.filter((x): x is TacticalId => isTacticalId(x) && isPaidTactical(x)))) : [];
  return {
    v: VERSION,
    credits: int(r.credits),
    owned,
    equipped,
    pity: Math.min(CRATE.pity, int(r.pity)),
    stats: {
      totalEarned: int(st.totalEarned), bestWave: Math.max(int(st.bestWave), bestWave), plays: int(st.plays), crates: int(st.crates),
      totalKills: int(st.totalKills), bosses: int(st.bosses), bestTime: int(st.bestTime), contractsDone: int(st.contractsDone),
      fragmentsEarned: int(st.fragmentsEarned), fragmentCrates: int(st.fragmentCrates),
      extractions: int(st.extractions), riskEarned: int(st.riskEarned),
    },
    settled: Array.isArray(r.settled) ? r.settled.filter((x) => typeof x === 'string').slice(-SETTLED_KEEP) : [],
    // v2 항목 (v1 저장에는 없음 → 기본값)
    fragments: int(r.fragments),
    contract: typeof r.contract === 'string' && CONTRACT_BY_ID[r.contract] ? r.contract : null,
    contracts: r.contracts && typeof r.contracts === 'object'
      ? Object.fromEntries(Object.entries(r.contracts as Record<string, unknown>).filter(([k]) => CONTRACT_BY_ID[k]).map(([k, v]) => [k, int(v)]))
      : {},
    bossKeys: Array.isArray(r.bossKeys) ? r.bossKeys.filter((x) => typeof x === 'string').slice(-BOSS_KEEP) : [],
    // v3: 도감 기록. 이전 저장에는 없으므로 보유 장비를 수집 완료로 인정 (기록이 있어도 보유 장비는 항상 포함)
    collected: Array.from(new Set([...(Array.isArray(r.collected) ? r.collected : []), ...owned])).filter((id) => typeof id === 'string' && !!ITEM_BY_ID[id]),
    // v4 항목 (v3 이하 저장에는 없음 → 기본값)
    bossRecord: normalizeBossRecord(r.bossRecord),
    achievements: normalizeAchievements(r.achievements),
    bossLog: Array.isArray(r.bossLog) ? r.bossLog.filter((x) => typeof x === 'string').slice(-BOSS_KEEP) : [],
    tactical: normalizeLoadout(r.tactical, tacOwned),
    tacticalOwned: tacOwned,
    // 5차 무기고 (이전 저장에는 없음 → 기본 3종만)
    weaponsOwned: wOwned,
    weaponLevels: normalizeWeaponLevels(r.weaponLevels),
    gunLoadout: normalizeGunLoadout(r.gunLoadout, wOwned),
    meleeLoadout: normalizeMeleeLoadout(r.meleeLoadout, wOwned),
  };
}

function normalizeBossRecord(v: unknown): BossRecordStats {
  const b = freshBossStats();
  if (!v || typeof v !== 'object') return b;
  const r = v as Partial<BossRecordStats>;
  const bt = (r.byType ?? {}) as Partial<BossRecordStats['byType']>;
  return {
    kills: int(r.kills), phase2Kills: int(r.phase2Kills), noHitKills: int(r.noHitKills), hardcoreKills: int(r.hardcoreKills),
    fastest: typeof r.fastest === 'number' && Number.isFinite(r.fastest) && r.fastest > 0 ? r.fastest : 0,
    byType: { brute: int(bt.brute), reaper: int(bt.reaper), plague: int(bt.plague) },
  };
}

function normalizeAchievements(v: unknown): ProfileData['achievements'] {
  const out: ProfileData['achievements'] = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
    if (!ACHIEVEMENT_BY_ID[k as AchievementId] || !e || typeof e !== 'object') continue;
    const x = e as { at?: unknown; claimed?: unknown };
    out[k as AchievementId] = { at: int(x.at), claimed: x.claimed === true };
  }
  return out;
}

export class Profile {
  data: ProfileData;
  /** 저장소를 쓸 수 없으면 false (이번 실행 동안만 기억) */
  persistent = true;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: Storage | null = safeStorage(), private readonly legacyBestWave = 0) {
    const saved = this.read();
    // 저장값이 있는데 읽을 수 없으면(손상) 지우지 않고 별도 키로 그대로 보관한 뒤 새 프로필로 시작
    if (!saved) this.backupUnreadable();
    this.data = saved ?? fresh(legacyBestWave);
    // 처음 실행(또는 이전 버전): 시작 장비 · 기존 최고 웨이브로 새 프로필 저장. 기존 기록 · 설정 키는 그대로 둔다
    if (!saved) this.write(this.data);
    // 다른 탭(같은 기기)에서 저장하면 화면에 보이는 값도 최신으로. 거래 자체는 항상 저장소의 최신 값 위에서 계산(commit)
    if (typeof window !== 'undefined' && storage) {
      window.addEventListener('storage', (e) => {
        if (e.key !== PROFILE_KEY && e.key !== null) return;
        const latest = this.read();
        if (latest && JSON.stringify(latest) !== JSON.stringify(this.data)) { this.data = latest; for (const l of this.listeners) l(); }
      });
    }
  }

  /**
   * 다른 탭과 겹치지 않게 차례로 실행 (브라우저 Web Locks — 같은 기기의 모든 탭이 같은 잠금을 기다림).
   * 거래(구매 · 상자 · 착용 · 정산)는 이 안에서 "최신 값 읽기 → 바꾸기 → 저장" 하므로 두 탭이 동시에 사도 한쪽 결과가 덮어써지지 않는다.
   * Web Locks 가 없는 환경(아주 오래된 WebView · 테스트)은 바로 실행.
   */
  run<T>(fn: () => T): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
    if (!locks?.request) { try { return Promise.resolve(fn()); } catch (e) { return Promise.reject(e); } }
    return locks.request(PROFILE_LOCK, () => fn()) as Promise<T>;
  }

  onChange(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  get credits(): number { return this.data.credits; }
  get pity(): number { return this.data.pity; }
  get fragments(): number { return this.data.fragments; }
  get contract(): string | null { return this.data.contract; }
  /** 착용한 장비의 고유 능력 합 (상한 적용) */
  abilities(): GearAbilities { return gearAbilities(this.data.equipped); }
  owns(id: string): boolean { return this.data.owned.includes(id); }
  /** 도감: 한 번이라도 얻은 장비인지 */
  hasCollected(id: string): boolean { return this.data.collected.includes(id); }
  equippedIn(slot: SlotId): string | null { return this.data.equipped[slot]; }
  isEquipped(id: string): boolean { const it = ITEM_BY_ID[id]; return !!it && this.data.equipped[it.slot] === id; }
  /** 착용한 장비의 방어력 합 */
  defense(): number { return totalDefense(this.data.equipped); }

  /** 상점 구매: 크레딧 차감과 보관함 추가를 한 번에 저장 */
  buy(id: string): BuyResult {
    const it = ITEM_BY_ID[id];
    if (!it || RARITY[it.rarity].source !== 'shop' || it.starter) return { ok: false, reason: 'not-for-sale' };
    return this.commit<BuyResult>((d) => {
      if (d.owned.includes(id)) return { ok: false, reason: 'owned' };
      if (d.credits < it.price) return { ok: false, reason: 'credits' };
      d.credits -= it.price;
      d.owned.push(id);
      if (!d.collected.includes(id)) d.collected.push(id);
      return { ok: true };
    });
  }

  /** 특수 보급 상자: 결과를 먼저 정하고 (차감 · 지급 · 환급 · 천장) 한 번에 저장한 뒤 돌려준다. 연출은 그다음 */
  openCrate(rng: () => number = Math.random, pay: CratePay = 'credits'): CrateResult {
    return this.commit<CrateResult>((d) => {
      // 크레딧 15,000 또는 조각 10개 — 같은 상자 (같은 확률표 · 같은 천장). 조각으로 열면 크레딧은 차감하지 않음
      if (pay === 'credits' && d.credits < CRATE.price) return { ok: false, reason: 'credits' };
      if (pay === 'fragments' && d.fragments < CRATE.fragments) return { ok: false, reason: 'fragments' };
      const roll = rollCrate(d.pity, new Set(d.owned), rng);
      if (pay === 'credits') d.credits -= CRATE.price;
      else { d.fragments -= CRATE.fragments; d.stats.fragmentCrates++; }
      if (roll.duplicate) d.credits += roll.refund;
      else d.owned.push(roll.item.id);
      if (!d.collected.includes(roll.item.id)) d.collected.push(roll.item.id);
      d.pity = roll.pityAfter;
      d.stats.crates++;
      return { ok: true, roll, creditsAfter: d.credits, pay };
    });
  }

  /** 다음 출격 계약 선택 (null = 계약 없이 출격) */
  selectContract(id: string | null): boolean {
    if (id !== null && !CONTRACT_BY_ID[id]) return false;
    return this.commit((d) => { d.contract = id; return true; });
  }

  /**
   * 보스 특별 보상: 보스 개체 하나당 한 번만 조각 지급 (처치 즉시 저장 — 그 뒤 죽거나 앱이 꺼져도 유지).
   * 이미 지급한 보스면 0, 저장에 실패하면 -1 (지급 안 됨 · 다시 시도 가능).
   */
  awardBoss(runId: string, bossId: number, amount: number): number {
    const key = `${runId}#${bossId}`;
    const n = Math.max(0, Math.floor(amount));
    if (!runId || n <= 0) return 0;
    const r = this.commit<number>((d) => {
      if (d.bossKeys.includes(key)) return 0;
      d.fragments += n;
      d.stats.fragmentsEarned += n;
      d.bossKeys = [...d.bossKeys, key].slice(-BOSS_KEEP);
      return n;
    });
    return typeof r === 'number' ? r : -1;
  }

  /**
   * 보스 처치 기록 + 업적 판정 + 업적 보상(크레딧)을 한 번에 저장.
   * 같은 처치(판id#보스id)는 한 번만 센다. 업적 보상은 업적마다 한 번 (claimed).
   * 저장 실패 시 null (기록 · 보상 모두 반영 안 됨 → 다시 시도 가능)
   */
  recordBossKill(runId: string, bossId: number, rec: BossKillRecord, now = Date.now()): BossKillResult | null {
    const key = `${runId}#${bossId}`;
    if (!runId) return { unlocked: [], credits: 0 };
    const r = this.commit<BossKillResult | false | 0>((d) => {
      if (d.bossLog.includes(key)) return { unlocked: [], credits: 0 };
      addKill(d.bossRecord, rec);
      d.bossLog = [...d.bossLog, key].slice(-BOSS_KEEP);
      const unlocked: AchievementId[] = [];
      let credits = 0;
      for (const a of ACHIEVEMENTS) {
        if (d.achievements[a.id]) continue;
        if (!a.check(rec, d.bossRecord)) continue;
        // 보상: 지금은 크레딧만 (외형 보상은 reward.kind 로 확장)
        if (a.reward.kind === 'credits') { d.credits += a.reward.amount; d.stats.totalEarned += a.reward.amount; credits += a.reward.amount; }
        d.achievements[a.id] = { at: now, claimed: true };
        unlocked.push(a.id);
      }
      return { unlocked, credits };
    });
    return r && typeof r === 'object' ? r : null;
  }

  /** 전술 보급품 슬롯 선택 (서로 다른 2종) */
  setTactical(loadout: [TacticalId, TacticalId]): boolean {
    return this.commit((d) => {
      if (loadout.some((id) => isPaidTactical(id) && !d.tacticalOwned.includes(id))) return false;
      d.tactical = normalizeLoadout(loadout, d.tacticalOwned);
      return true;
    });
  }

  /** 유료 전술 보급품 구매 (한 번 사면 영구). 크레딧 차감과 보유 기록을 한 번에 저장 */
  buyTactical(id: TacticalId): BuyResult {
    const price = TACTICAL[id]?.price ?? 0;
    if (!(price > 0)) return { ok: false, reason: 'not-for-sale' };
    return this.commit<BuyResult>((d) => {
      if (d.tacticalOwned.includes(id)) return { ok: false, reason: 'owned' };
      if (d.credits < price) return { ok: false, reason: 'credits' };
      d.credits -= price;
      d.tacticalOwned = [...d.tacticalOwned, id];
      return { ok: true };
    });
  }

  // ── 무기고
  ownsWeapon(id: string): boolean { return this.data.weaponsOwned.includes(id); }
  weaponLevel(id: string): number { return this.data.weaponLevels[id] ?? 0; }

  /** 무기 구매 (한 번 사면 영구) */
  buyWeapon(id: string): BuyResult {
    if (!isWeaponId(id) || !isPaidWeapon(id)) return { ok: false, reason: 'not-for-sale' };
    const price = weaponPrice(id);
    return this.commit<BuyResult>((d) => {
      if (d.weaponsOwned.includes(id)) return { ok: false, reason: 'owned' };
      if (d.credits < price) return { ok: false, reason: 'credits' };
      d.credits -= price;
      d.weaponsOwned = [...d.weaponsOwned, id];
      return { ok: true };
    });
  }

  /** 무기 강화 한 단계 (보유한 무기만 · 최대 ARMORY.maxLevel) */
  upgradeWeapon(id: string): BuyResult {
    if (!isWeaponId(id)) return { ok: false, reason: 'not-for-sale' };
    return this.commit<BuyResult>((d) => {
      if (!d.weaponsOwned.includes(id)) return { ok: false, reason: 'not-owned' };
      const lv = d.weaponLevels[id] ?? 0;
      if (lv >= ARMORY.maxLevel) return { ok: false, reason: 'max' };
      const cost = upgradeCost(id, lv);
      if (d.credits < cost) return { ok: false, reason: 'credits' };
      d.credits -= cost;
      d.weaponLevels = { ...d.weaponLevels, [id]: lv + 1 };
      return { ok: true };
    });
  }

  /** 출격 총 2정 (보유 · 서로 다름) */
  setGuns(guns: [GunId, GunId]): boolean {
    return this.commit((d) => {
      if (!guns.every((g) => isGunId(g) && d.weaponsOwned.includes(g)) || guns[0] === guns[1]) return false;
      d.gunLoadout = [guns[0], guns[1]];
      return true;
    });
  }

  setMelee(id: MeleeId): boolean {
    return this.commit((d) => {
      if (!isMeleeId(id) || !d.weaponsOwned.includes(id)) return false;
      d.meleeLoadout = id;
      return true;
    });
  }

  ownsTactical(id: TacticalId): boolean { return !isPaidTactical(id) || this.data.tacticalOwned.includes(id); }

  /** 착용 (같은 슬롯의 이전 장비는 보관함으로) */
  equip(id: string): boolean {
    const it = ITEM_BY_ID[id];
    if (!it) return false;
    return this.commit((d) => {
      if (!d.owned.includes(id)) return false;
      d.equipped[it.slot] = id;
      return true;
    });
  }

  unequip(slot: SlotId): boolean {
    return this.commit((d) => { d.equipped[slot] = null; return true; });
  }

  /**
   * 판 정산: 같은 runId 는 한 번만 지급. 지급했으면 보상 내역, 이미 정산한 판이면 null.
   * 통계(누적 크레딧 · 최고 웨이브 · 플레이 횟수)도 같은 저장에서 갱신한다.
   */
  settleRun(runId: string, s: RunSummary, reachedWave: number, contractId: string | null = null, fragments = 0, risk: RiskInput | null = null, eventCredits = 0): RunSettlement | null {
    return this.commit<RunSettlement | null>((d) => {
      if (d.settled.includes(runId)) return null;
      const base = computeReward(s);
      // 계약: 판 중에 완료한 계약만 (완료 뒤 죽어도 지급), 판마다 한 번
      const c = contractId ? CONTRACT_BY_ID[contractId] : undefined;
      const contract = c ? c.reward : 0;
      // 위험 보너스: 탈출이면 전부, 아니면 확보분 + 미확보분 50% (기본 · 계약 · 조각과 별개, 한 번만)
      const rp = riskPayout(risk, !!risk?.extracted);
      const event = Math.max(0, Math.floor(Number.isFinite(eventCredits) ? eventCredits : 0));
      const total = base.total + contract + rp.paid + event;
      d.credits += total;
      d.stats.totalEarned += total;
      d.stats.bestWave = Math.max(d.stats.bestWave, Math.floor(reachedWave));
      d.stats.bestTime = Math.max(d.stats.bestTime, Math.floor(s.time || 0));
      d.stats.totalKills += Math.max(0, Math.floor(s.kills || 0));
      d.stats.bosses += Math.max(0, Math.floor(s.bosses || 0));
      d.stats.plays++;
      if (c) { d.contracts[c.id] = (d.contracts[c.id] ?? 0) + 1; d.stats.contractsDone++; }
      if (rp.extracted) d.stats.extractions++;
      d.stats.riskEarned += rp.paid;
      d.settled = [...d.settled, runId].slice(-SETTLED_KEEP);
      return { base, contractId: c ? c.id : null, contract, total, fragments: Math.max(0, Math.floor(fragments)), risk: rp, event };
    });
  }

  /** 이미 정산한 판인지 (저장소의 최신 값 기준 — 다른 탭에서 정산했어도 true) */
  isSettled(runId: string): boolean { return (this.read() ?? this.data).settled.includes(runId); }

  // ── 내부

  /** 최신 저장 값 위에서 바꾸고, 바뀐 게 있으면 저장. 저장 실패 시 되돌림 */
  private commit<T>(f: (d: ProfileData) => T): T {
    const latest = this.read() ?? this.data;
    const next = structuredCloneSafe(latest);
    const before = JSON.stringify(next);
    const result = f(next);
    const failed = (result as unknown) === false || (result as unknown) === 0 || (typeof result === 'object' && result !== null && (result as { ok?: boolean }).ok === false);
    if (failed || JSON.stringify(next) === before) { this.data = latest; return result; }
    if (!this.write(next)) {
      this.data = latest;
      if (typeof result === 'object' && result !== null && 'ok' in (result as object)) return { ok: false, reason: 'save' } as T;
      return (typeof result === 'boolean' ? false : null) as T;
    }
    this.data = next;
    for (const l of this.listeners) l();
    return result;
  }

  private backupUnreadable(): void {
    try {
      const raw = this.storage?.getItem(PROFILE_KEY);
      if (raw) this.storage!.setItem(`${PROFILE_KEY}.unreadable-${Date.now()}`, raw);
    } catch { /* 보관 실패해도 게임은 진행 */ }
  }

  private read(): ProfileData | null {
    if (!this.storage || !this.persistent) return null;
    try {
      const s = this.storage.getItem(PROFILE_KEY);
      return s ? normalize(JSON.parse(s), this.legacyBestWave) : null;
    } catch {
      return null;
    }
  }

  private write(d: ProfileData): boolean {
    if (!this.storage) { this.persistent = false; return true; }
    try {
      const json = JSON.stringify(d);
      this.storage.setItem(PROFILE_KEY, json);
      // 다시 읽어 확인: 그 사이 다른 탭이 덮어썼거나 일부만 저장됐으면 실패로 처리 (거래 되돌림 · 다시 시도 가능)
      if (this.storage.getItem(PROFILE_KEY) !== json) { console.warn('프로필 저장 확인 실패 (다른 탭과 충돌?)'); return false; }
      return true;
    } catch (err) {
      // 저장소 자체를 쓸 수 없는 환경(차단)이면 이번 실행 동안만 기억, 용량 초과 등은 실패
      if (this.persistent && isBlocked(this.storage)) { this.persistent = false; return true; }
      console.warn('프로필 저장 실패:', err);
      return false;
    }
  }
}

function structuredCloneSafe(d: ProfileData): ProfileData {
  return JSON.parse(JSON.stringify(d)) as ProfileData;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function isBlocked(s: Storage): boolean {
  try {
    s.getItem('__q');
    return false;
  } catch {
    return true;
  }
}
