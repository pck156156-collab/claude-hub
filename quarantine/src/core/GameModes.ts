import { L } from '../ui/i18n';
import { DIFFICULTIES, DifficultyDef, DifficultyId } from '../config/GameConfig';

/** 게임 모드 (9단계) */
export type ModeId = 'endless' | 'challenge' | 'hardcore';

export interface ModeDef {
  id: ModeId;
  name: string;
  title: string;
  desc: string;
  rules: string[];
  /** 고정 난이도 (null = 선택 가능) */
  difficultyLocked: DifficultyId | null;
  /** 시작 체력 비율 (최대 체력은 그대로) */
  startHealth: number;
  /** 적 피해 배율: 난이도 배율을 "대체"한다 (null = 난이도 값 사용) → 배율이 두 번 곱해지지 않음 */
  enemyDamageOverride: number | null;
  /** 특수 좀비 비율: 난이도 값에 곱함 */
  specialWeightMul: number;
  /** 보스 처치 회복 · 보스 선택 보상(회복) 배율 */
  bossHealMul: number;
  /** 엘리트 처치 추가 회복 배율 */
  eliteHealMul: number;
  /** 승리 조건: 이 웨이브에 등장한 보스를 처치 (null = 승리 없음) */
  finalWave: number | null;
  /** 크레딧 배율: 난이도 배율을 "대체" (null = 난이도 값 사용) */
  creditOverride?: number | null;
}

export const MODES: Record<ModeId, ModeDef> = {
  endless: {
    id: 'endless', name: 'Endless Survival', title: '무한 생존',
    desc: '60초 웨이브 · 5웨이브마다 보스 · 최대한 오래 살아남기',
    rules: ['승리 조건 없음', '난이도 선택 가능', '생존 시간 · 웨이브 · 처치 기록'],
    difficultyLocked: null, startHealth: 1, enemyDamageOverride: null, specialWeightMul: 1, bossHealMul: 1, eliteHealMul: 1, finalWave: null,
  },
  challenge: {
    id: 'challenge', name: 'Wave Challenge', title: '10웨이브 도전',
    desc: '웨이브 10 최종 보스를 처치하면 승리',
    rules: ['웨이브 5 보스 · 웨이브 10 최종 보스', '최종 보스를 실제로 처치해야 승리', '클리어 여부 · 최단 클리어 시간 기록'],
    difficultyLocked: null, startHealth: 1, enemyDamageOverride: null, specialWeightMul: 1, bossHealMul: 1, eliteHealMul: 1, finalWave: 10,
  },
  hardcore: {
    id: 'hardcore', name: 'Hardcore', title: '하드코어',
    desc: '무한 생존 + 시작 체력 70% · 적 피해 ×1.25 · 회복 감소 · 크레딧 ×3',
    rules: ['난이도 "어려움" 고정 (생성 · 특수 비율)', '시작 체력 70% · 적 피해 ×1.25', '보스 회복 50% · 엘리트 회복 40%', '크레딧 ×3 (어려움 ×1.8)'],
    difficultyLocked: 'hard', startHealth: 0.7, enemyDamageOverride: 1.25, specialWeightMul: 1.15, bossHealMul: 0.5, eliteHealMul: 0.4, finalWave: null, creditOverride: 3,
  },
};

export const MODE_IDS: ModeId[] = ['endless', 'challenge', 'hardcore'];

/** 이번 판에 실제로 쓰는 규칙 (모드 + 난이도를 한 곳에서 합침) */
export interface RunRules {
  mode: ModeDef;
  /** 실제 적용 난이도 (하드코어는 고정값) */
  difficultyId: DifficultyId;
  /** ZombieManager 에 넘기는 최종 배율 (적 피해 · 생성 · 특수 · 엘리트) */
  enemy: DifficultyDef;
  startHealth: number;
  bossHealMul: number;
  eliteHealMul: number;
  finalWave: number | null;
  /** 화면 표시용 "모드 · 난이도" */
  label: string;
}

/**
 * 모드와 난이도를 합쳐 최종 규칙 하나로 만든다. 다른 곳에서는 배율을 따로 곱하지 않는다.
 * - 적 피해: 모드 대체값이 있으면 그것만 (하드코어 1.25, 어려움 1.3 과 겹쳐 곱하지 않음)
 * - 특수 좀비 비율: 난이도 × 모드
 */
export function resolveRules(modeId: ModeId, chosen: DifficultyId): RunRules {
  const mode = MODES[modeId];
  const difficultyId = mode.difficultyLocked ?? chosen;
  const d = DIFFICULTIES[difficultyId];
  const enemy: DifficultyDef = {
    ...d,
    label: mode.id === 'hardcore' ? mode.title : d.label,
    enemyDamage: mode.enemyDamageOverride ?? d.enemyDamage,
    specialWeight: +(d.specialWeight * mode.specialWeightMul).toFixed(3),
  };
  return {
    mode, difficultyId, enemy,
    startHealth: mode.startHealth,
    bossHealMul: mode.bossHealMul,
    eliteHealMul: mode.eliteHealMul,
    finalWave: mode.finalWave,
    get label() { return `${mode.title} · ${mode.difficultyLocked ? L(`${d.label} 고정`, `${d.label} locked`) : d.label}`; },
  };
}

/**
 * 10웨이브 도전: 방금 등장한 보스가 최종 보스인지 (최종 웨이브 이상에서 처음 등장한 보스 1마리).
 * @param finalBossId 이미 정해진 최종 보스 ID (-1 = 아직 없음)
 */
export function isFinalBossSpawn(finalWave: number | null, wave: number, finalBossId: number): boolean {
  return finalWave !== null && wave >= finalWave && finalBossId < 0;
}

/** 승리 판정: 최종 보스를 "실제로 처치" 했고 플레이어가 살아 있을 때만 (웨이브 도달만으로는 승리 아님) */
export function isVictoryKill(killedId: number, finalBossId: number, playerDead: boolean): boolean {
  return finalBossId >= 0 && killedId === finalBossId && !playerDead;
}
