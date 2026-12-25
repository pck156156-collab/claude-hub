/**
 * 선택적 탈출 (3차): 보스 웨이브(5 · 10 · 15 …)의 보스를 실제로 처치하면 "안전 탈출 / 생존 계속" 을 고른다.
 * 화면 · 저장과 무관한 순수 계산만 둔다 (단위 테스트 대상). 수치는 모두 이 파일의 데이터로 관리한다.
 *
 * 위험 보너스
 * - 새로 버는 "기본 전투 크레딧"(처치 · 웨이브 · 보스 · 생존 시간)에만 붙는 추가 크레딧이다. 계약 보상 · 보급품 조각에는 붙지 않는다.
 * - 버는 순간의 웨이브 구간 배율로 한 번만 계산해 쌓는다 (이미 번 크레딧을 웨이브마다 다시 곱하지 않음).
 *   보너스 = 새로 번 기본 크레딧 × (배율 − 1). 웨이브 1~5 는 1.0배 → 보너스 0
 * - 탈출 기회(보스 처치)가 올 때마다 그때까지의 보너스는 "확보" 된다.
 * - 안전 탈출: 확보 + 미확보 보너스 전부 지급. 계속하다 사망(또는 판 포기): 확보분 전부 + 마지막 탈출 기회 이후 보너스의 50%
 * - 기본 크레딧 · 계약 보상 · 조각은 어떤 경우에도 줄지 않는다.
 */
import type { ModeId } from '../core/GameModes';

export const EXTRACTION = {
  /** 탈출 선택을 주는 모드 (10웨이브 도전은 기존 승리 조건 그대로) */
  modes: ['endless', 'hardcore'] as ModeId[],
  /** 이 간격의 웨이브(보스 웨이브)에서만 */
  every: 5,
  /** 웨이브 구간별 배율: wave ≤ upTo 이면 mul */
  bands: [
    { upTo: 5, mul: 1.0 },
    { upTo: 10, mul: 1.2 },
    { upTo: 15, mul: 1.5 },
    { upTo: 20, mul: 1.8 },
  ],
  /** 웨이브 21 이상 (최대) */
  maxMul: 2.0,
  /** 계속하다 사망하면 마지막 탈출 기회 이후 보너스의 이 비율만 지급 */
  deathKeep: 0.5,
};

/** 웨이브 구간 배율 (1.0 ~ 2.0) */
export function riskMultiplier(wave: number): number {
  const w = Math.max(1, Math.floor(wave));
  for (const b of EXTRACTION.bands) if (w <= b.upTo) return b.mul;
  return EXTRACTION.maxMul;
}

/**
 * 탈출 선택을 보여 줄지: 탈출 모드 · 보스 웨이브(5의 배수)에 등장한 보스 · 그 웨이브에서 아직 안 보여 줌 · 플레이어 생존.
 * 웨이브 도달만으로는 보여 주지 않는다 — 보스 처치 순간에만 부른다.
 */
export function canOfferExtraction(mode: ModeId, bossWave: number, offered: ReadonlySet<number>, playerDead: boolean): boolean {
  return EXTRACTION.modes.includes(mode) && !playerDead && bossWave >= EXTRACTION.every && bossWave % EXTRACTION.every === 0 && !offered.has(bossWave);
}

export interface RiskPayout {
  /** 지급하는 위험 보너스 */
  paid: number;
  /** 사망으로 잃은 위험 보너스 */
  lost: number;
  extracted: boolean;
}

/** 이번 판의 위험 보너스 장부 */
export class RiskLedger {
  /** 탈출 기회 때 확보된 보너스 (사망해도 100%) */
  secured = 0;
  /** 마지막 탈출 기회 이후 쌓인 보너스 (사망하면 50%) */
  atRisk = 0;
  /** 지금까지 장부에 반영한 기본 크레딧 */
  private counted = 0;

  reset(): void {
    this.secured = 0;
    this.atRisk = 0;
    this.counted = 0;
  }

  /**
   * 기본 크레딧 합계가 늘어난 만큼만 지금 웨이브 배율로 보너스를 쌓는다.
   * 같은 합계로 여러 번 불러도 한 번만 계산된다 (늘어난 부분만).
   */
  accrue(baseTotal: number, wave: number): void {
    const d = baseTotal - this.counted;
    if (!(d > 0)) return;
    this.counted = baseTotal;
    // 배율 − 1 을 소수 둘째 자리로 맞춤 (1.2 − 1 = 0.1999… 같은 부동소수 오차로 1 CR 씩 덜 주지 않게)
    this.atRisk += d * (Math.round((riskMultiplier(wave) - 1) * 100) / 100);
  }

  /** 탈출 기회가 왔다 (보스 처치): 지금까지의 보너스 확보 */
  secure(): void {
    this.secured += this.atRisk;
    this.atRisk = 0;
  }

  get total(): number {
    return this.secured + this.atRisk;
  }

  snapshot(): { secured: number; atRisk: number } {
    return { secured: this.secured, atRisk: this.atRisk };
  }
}

/** 판 종료 때 지급할 위험 보너스 (정수 · 내림) */
export function riskPayout(r: { secured: number; atRisk: number } | null | undefined, extracted: boolean): RiskPayout {
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const secured = n(r?.secured ?? 0), atRisk = n(r?.atRisk ?? 0);
  const fl = (v: number) => Math.floor(v + 1e-6);
  const full = fl(secured + atRisk);
  const paid = extracted ? full : fl(secured + atRisk * EXTRACTION.deathKeep);
  return { paid, lost: full - paid, extracted };
}
