/**
 * 4차: 전투 업적. 실제 게임 사건(보스 처치 기록)으로만 판정한다.
 * - 보상은 업적마다 한 번 (Profile 에 달성 · 지급 기록 저장 → 다시 받지 않음)
 * - 보상 종류는 지금은 크레딧만. reward.kind 로 외형(칭호 · 장식) 보상을 나중에 추가할 수 있게 구조만 열어 둠
 */
import type { BossType } from '../config/GameConfig';

export type AchievementId = 'first_blood' | 'boss_hunter' | 'untouchable' | 'speed_killer' | 'hardcore_slayer' | 'phase_breaker';

/** 보스 처치 한 번의 기록 (Game 이 처치 순간 만든다) */
export interface BossKillRecord {
  type: BossType;
  /** 보스 등장 ~ 처치 (게임 시간, 초) */
  duration: number;
  /** 보스가 살아 있는 동안 플레이어가 받은 피해 (감소 적용 후) */
  damageTaken: number;
  hardcore: boolean;
  /** 이 보스가 2페이즈에 들어갔는지 */
  phase2: boolean;
}

/** 누적 보스 전투 기록 (Profile 에 저장) */
export interface BossRecordStats {
  kills: number;
  byType: Record<BossType, number>;
  phase2Kills: number;
  noHitKills: number;
  hardcoreKills: number;
  /** 가장 빠른 처치 (초, 없으면 0) */
  fastest: number;
}

export type AchievementReward = { kind: 'credits'; amount: number } /* | { kind: 'cosmetic'; id: string } — 나중에 */;

export interface AchievementDef {
  id: AchievementId;
  name: string;
  medal: string;
  cond: string; condEn: string;
  reward: AchievementReward;
  /** 진행도: [현재, 목표] */
  progress(s: BossRecordStats): [number, number];
  /** 이번 처치로 달성했는지 (누적 기록은 이번 처치까지 반영된 값) */
  check(r: BossKillRecord, s: BossRecordStats): boolean;
}

export const SPEED_LIMIT = 60;

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first_blood', name: 'FIRST BLOOD', medal: '🩸',
    cond: '첫 보스 처치', condEn: 'Kill your first boss',
    reward: { kind: 'credits', amount: 1500 },
    progress: (s) => [Math.min(1, s.kills), 1],
    check: (_r, s) => s.kills >= 1,
  },
  {
    id: 'boss_hunter', name: 'BOSS HUNTER', medal: '🎯',
    cond: '보스 누적 10회 처치', condEn: 'Kill 10 bosses in total',
    reward: { kind: 'credits', amount: 6000 },
    progress: (s) => [Math.min(10, s.kills), 10],
    check: (_r, s) => s.kills >= 10,
  },
  {
    id: 'untouchable', name: 'UNTOUCHABLE', medal: '🛡',
    cond: '피해를 한 번도 받지 않고 보스 처치', condEn: 'Kill a boss without taking any damage',
    reward: { kind: 'credits', amount: 5000 },
    progress: (s) => [Math.min(1, s.noHitKills), 1],
    check: (r) => r.damageTaken <= 0,
  },
  {
    id: 'speed_killer', name: 'SPEED KILLER', medal: '⚡',
    cond: `보스 등장 후 ${SPEED_LIMIT}초 안에 처치`, condEn: `Kill a boss within ${SPEED_LIMIT}s of it appearing`,
    reward: { kind: 'credits', amount: 4000 },
    progress: (s) => [s.fastest > 0 && s.fastest <= SPEED_LIMIT ? 1 : 0, 1],
    check: (r) => r.duration <= SPEED_LIMIT,
  },
  {
    id: 'hardcore_slayer', name: 'HARDCORE SLAYER', medal: '💀',
    cond: '하드코어 모드에서 보스 처치', condEn: 'Kill a boss in Hardcore mode',
    reward: { kind: 'credits', amount: 5000 },
    progress: (s) => [Math.min(1, s.hardcoreKills), 1],
    check: (r) => r.hardcore,
  },
  {
    id: 'phase_breaker', name: 'PHASE BREAKER', medal: '🔥',
    cond: '2페이즈에 들어간 보스를 처음 처치', condEn: 'Kill a boss that reached phase 2',
    reward: { kind: 'credits', amount: 2500 },
    progress: (s) => [Math.min(1, s.phase2Kills), 1],
    check: (r) => r.phase2,
  },
];

export const ACHIEVEMENT_BY_ID = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a])) as Record<AchievementId, AchievementDef>;

export function freshBossStats(): BossRecordStats {
  return { kills: 0, byType: { brute: 0, reaper: 0, plague: 0 }, phase2Kills: 0, noHitKills: 0, hardcoreKills: 0, fastest: 0 };
}

/** 기록 하나를 누적 기록에 더함 (제자리 변경) */
export function addKill(s: BossRecordStats, r: BossKillRecord): void {
  s.kills++;
  s.byType[r.type] = (s.byType[r.type] ?? 0) + 1;
  if (r.phase2) s.phase2Kills++;
  if (r.damageTaken <= 0) s.noHitKills++;
  if (r.hardcore) s.hardcoreKills++;
  const d = Math.max(0, Math.round(r.duration * 10) / 10);
  s.fastest = s.fastest > 0 ? Math.min(s.fastest, d) : d;
}
