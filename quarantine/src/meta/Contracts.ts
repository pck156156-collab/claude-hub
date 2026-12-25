/**
 * 출격 계약 (2차): 판을 시작하기 전에 고르는 한 판짜리 특별 목표.
 * 달성하면 판 정산 때 일반 보상과 따로 계약 보상 크레딧을 한 번 더 준다.
 * 밸런스 수치(목표 · 보상 · 난이도)는 모두 아래 CONTRACTS 데이터에서 바꾼다. 화면 · 저장과 무관한 순수 계산만 둔다.
 */
import { L } from '../ui/i18n';

export type ContractKind = 'kills' | 'time' | 'wave' | 'bosses' | 'nohit';

export interface ContractDef {
  id: string;
  ko: string;
  en: string;
  kind: ContractKind;
  /** 목표 값: 처치 수 · 초 · 웨이브 번호 · 보스 수 · 피해 없이 버틴 초 */
  target: number;
  /** 계약 보상 크레딧 */
  reward: number;
  /** 예상 난이도 1 ~ 3 */
  difficulty: 1 | 2 | 3;
}

const C = (id: string, ko: string, en: string, kind: ContractKind, target: number, reward: number, difficulty: 1 | 2 | 3): ContractDef =>
  ({ id, ko, en, kind, target, reward, difficulty });

export const CONTRACTS: ContractDef[] = [
  C('sweep_first', '첫 번째 소탕', 'First Sweep', 'kills', 50, 300, 1),
  C('contain', '감염 억제', 'Containment', 'kills', 100, 600, 1),
  C('sweep_large', '대규모 소탕', 'Mass Purge', 'kills', 200, 1200, 2),
  C('survive_5', '생존 훈련', 'Survival Drill', 'time', 300, 400, 1),
  C('survive_10', '장기 생존', 'Long Haul', 'time', 600, 900, 2),
  C('hold_line', '방어선 유지', 'Hold the Line', 'wave', 5, 600, 1),
  C('last_stand', '최후의 저항', 'Last Stand', 'wave', 10, 1500, 3),
  C('boss_hunt', '보스 사냥', 'Boss Hunt', 'bosses', 1, 1000, 2),
  C('boss_slayer', '보스 학살자', 'Boss Slayer', 'bosses', 2, 2500, 3),
  C('untouched', '무피격 생존', 'Untouchable', 'nohit', 180, 1200, 3),
];
export const CONTRACT_BY_ID: Record<string, ContractDef> = Object.fromEntries(CONTRACTS.map((c) => [c.id, c]));
export const contractName = (c: ContractDef) => L(c.ko, c.en);

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** 목표 설명 (예: "좀비 100마리 처치") */
export function contractGoal(c: ContractDef): string {
  switch (c.kind) {
    case 'kills': return L(`좀비 ${c.target}마리 처치`, `Kill ${c.target} zombies`);
    case 'time': return L(`${c.target / 60}분 생존`, `Survive ${c.target / 60} min`);
    case 'wave': return L(`웨이브 ${c.target} 도달`, `Reach wave ${c.target}`);
    case 'bosses': return L(`보스 ${c.target}마리 처치`, `Kill ${c.target} boss${c.target > 1 ? 'es' : ''}`);
    case 'nohit': return L(`${c.target / 60}분 동안 피해 없이 생존`, `Survive ${c.target / 60} min without taking damage`);
  }
}

/** 달성 조건 (한 줄) */
export function contractRule(c: ContractDef): string {
  switch (c.kind) {
    case 'kills': return L('이번 판에서 처치한 좀비 수 (보스 · 엘리트 포함)', 'Zombies killed this run (bosses · elites count)');
    case 'time': return L('이번 판 생존 시간', 'Time survived this run');
    case 'wave': return L('도달한 웨이브 번호', 'Highest wave reached');
    case 'bosses': return L('이번 판에서 처치한 보스 수', 'Bosses killed this run');
    case 'nohit': return L('한 번도 피해를 받지 않고 연속으로 버틴 시간 (맞으면 처음부터)', 'Continuous time without being hit (resets on hit)');
  }
}

/** 판 진행 기록 (게임의 기존 기록에서 읽어 옴) */
export interface RunProgress {
  kills: number;
  /** 생존 시간 (초) */
  time: number;
  /** 지금 웨이브 번호 (도달) */
  wave: number;
  bosses: number;
  /** 마지막으로 피해를 받은 뒤 지난 시간 (초) */
  noHit: number;
}

/** 진행 값 (목표와 같은 단위) */
export function contractValue(c: ContractDef, p: RunProgress): number {
  switch (c.kind) {
    case 'kills': return p.kills;
    case 'time': return p.time;
    case 'wave': return p.wave;
    case 'bosses': return p.bosses;
    case 'nohit': return p.noHit;
  }
}

/** HUD · 화면용 진행 표시 (예: "73 / 100", "2:15 / 5:00") */
export function contractProgressText(c: ContractDef, value: number): string {
  const v = Math.min(c.target, Math.max(0, value));
  return c.kind === 'time' || c.kind === 'nohit' ? `${mmss(v)} / ${mmss(c.target)}` : `${Math.floor(v)} / ${c.target}`;
}

/** 모드 정보 (보스 웨이브 간격 · 마지막 웨이브) */
export interface ContractModeInfo {
  /** 이 웨이브에서 판이 끝남 (10웨이브 도전 = 10). 끝이 없으면 null */
  finalWave: number | null;
  bossFirstWave: number;
  bossEvery: number;
}

/** 이 모드에서 달성할 수 있는 계약인지 (판이 그 전에 끝나 버리면 고를 수 없음) */
export function contractAvailable(c: ContractDef, m: ContractModeInfo): boolean {
  if (m.finalWave === null) return true;
  if (c.kind === 'wave') return c.target <= m.finalWave;
  if (c.kind === 'bosses') {
    const bosses = m.finalWave >= m.bossFirstWave ? Math.floor((m.finalWave - m.bossFirstWave) / m.bossEvery) + 1 : 0;
    return c.target <= bosses;
  }
  return true;
}

/**
 * 한 판의 계약 진행. 완료는 한 번만 (완료 뒤 값이 내려가도 — 예: 무피격 기록이 끊겨도 — 완료 유지).
 * update 가 true 를 돌려주는 것은 처음 완료된 그 순간 한 번뿐이다.
 */
export class ContractRun {
  done = false;
  /** 완료한 순간의 생존 시간 (초), 미완료면 -1 */
  doneAt = -1;
  value = 0;
  /** 무피격: 이번 판 최고 연속 기록 */
  best = 0;

  constructor(readonly def: ContractDef | null) {}

  update(p: RunProgress): boolean {
    const c = this.def;
    if (!c) return false;
    this.value = contractValue(c, p);
    this.best = Math.max(this.best, this.value);
    if (this.done || this.value < c.target) return false;
    this.done = true;
    this.doneAt = p.time;
    return true;
  }

  /** 정산에 넘길 결과 (완료한 계약만) */
  get completedId(): string | null { return this.def && this.done ? this.def.id : null; }
}
