import { describe, expect, it } from 'vitest';
import { SPECIAL_EVENTS, SPECIAL_KINDS, SpecialEvents, canStartSpecial, isBossWave, pickSpecial, type SpecialKind } from '../../src/world/SpecialEvents';
import { BOSS_CONFIG } from '../../src/enemies/EnemyData';

function make() {
  const log: string[] = [];
  const applied: Record<string, number> = {};
  const ev = new SpecialEvents({
    apply: (k, v) => { applied[k] = v; },
    onStart: (k) => log.push(`start:${k}`),
    onEnd: (k, why) => log.push(`end:${k}:${why}`),
  });
  return { ev, log, applied };
}

describe('지역 특수 이벤트', () => {
  it('보스 웨이브 판정은 보스 설정과 같다 (5 · 10 · 15 …)', () => {
    const bw = [1, 2, 3, 4, 5, 6, 10, 11, 15].filter((w) => isBossWave(w, BOSS_CONFIG.firstWave, BOSS_CONFIG.every));
    expect(bw).toEqual([5, 10, 15]);
  });

  it('웨이브 3 미만 · 보스 웨이브 · 이미 진행 중이면 시작하지 않음', () => {
    expect(canStartSpecial(2, false, false)).toBe(false);
    expect(canStartSpecial(3, false, false)).toBe(true);
    expect(canStartSpecial(5, true, false)).toBe(false);
    expect(canStartSpecial(6, false, true)).toBe(false);
  });

  it('확률 25%: 난수 0.24 면 시작, 0.25 면 시작 안 함', () => {
    const a = make(); a.ev.rng = () => 0.24; a.ev.onWave(3, false);
    expect(a.ev.active).toBe(true);
    // 웨이브 알림과 겹치지 않게 startDelay 뒤에 실제로 시작
    expect(a.ev.kind).toBeNull();
    for (let i = 0; i < Math.ceil(SPECIAL_EVENTS.startDelay * 60) + 1; i++) a.ev.step(1 / 60);
    expect(a.ev.kind).not.toBeNull();
    const b = make(); b.ev.rng = () => 0.25; b.ev.onWave(3, false);
    expect(b.ev.active).toBe(false);
    expect(SPECIAL_EVENTS.chance).toBe(0.25);
  });

  it('동시에 1개만: 진행 중 start · onWave 는 무시', () => {
    const { ev, log } = make();
    expect(ev.start('fog')).toBe(true);
    expect(ev.start('horde')).toBe(false);
    ev.rng = () => 0; ev.onWave(4, false);
    expect(ev.kind).toBe('fog');
    expect(ev.pending).toBeNull();
    expect(log.filter((l) => l.startsWith('start')).length).toBe(1);
  });

  it('step 으로만 시간이 줄고(일시정지 중에는 호출 안 됨), 끝나면 효과 0 으로 복구', () => {
    const { ev, log, applied } = make();
    ev.start('blackout');
    const d = SPECIAL_EVENTS.defs.blackout.duration;
    for (let i = 0; i < 60; i++) ev.step(1 / 60);
    expect(ev.remaining).toBeCloseTo(d - 1, 5);
    expect(applied.blackout).toBeCloseTo(0.5, 5); // 페이드 2초 중 1초
    // (일시정지: step 을 부르지 않음 → 남은 시간 그대로)
    const r = ev.remaining;
    expect(ev.remaining).toBe(r);
    for (let i = 0; i < Math.ceil(d * 60) + 5; i++) ev.step(1 / 60);
    expect(ev.active).toBe(false);
    expect(applied.blackout).toBe(0);
    expect(log).toEqual(['start:blackout', 'end:blackout:time']);
  });

  it('보스 웨이브가 시작되면 남은 이벤트를 끝내고 새로 시작하지 않음', () => {
    const { ev, log } = make();
    ev.start('mutation');
    ev.rng = () => 0;
    ev.onWave(5, true);
    expect(ev.active).toBe(false);
    expect(log).toEqual(['start:mutation', 'end:mutation:boss']);
  });

  it('종류 선택: 가중치 · 직전 종류는 덜 나옴 · 허용 안 된 종류 제외', () => {
    const seen = new Set<SpecialKind>();
    for (let i = 0; i < 50; i++) seen.add(pickSpecial(() => i / 50, null)!);
    expect([...seen].sort()).toEqual([...SPECIAL_KINDS].sort());
    let fog = 0;
    for (let i = 0; i < 1000; i++) if (pickSpecial(() => (i + 0.5) / 1000, 'fog') === 'fog') fog++;
    expect(fog).toBeLessThan(100);
    for (let i = 0; i < 20; i++) expect(['horde', 'mutation']).not.toContain(pickSpecial(() => i / 20, null, (k) => k !== 'horde' && k !== 'mutation'));
    expect(pickSpecial(() => 0.5, null, () => false)).toBeNull();
  });

  it('reset: 진행 중 이벤트를 끝내고 기록 초기화', () => {
    const { ev, log } = make();
    ev.start('supply');
    ev.reset();
    expect(ev.active).toBe(false);
    expect(log).toEqual(['start:supply', 'end:supply:reset']);
    expect(ev.stats.started).toBe(0);
  });
});

describe('특수 이벤트 밸런스 (보상 · 배율)', () => {
  it('생존 보상: 위험 이벤트만, 웨이브 비례 · 보급품은 0', async () => {
    const { specialClearCredits } = await import('../../src/world/SpecialEvents');
    expect(specialClearCredits('supply', 8)).toBe(0);
    expect(specialClearCredits('horde', 3)).toBe(SPECIAL_EVENTS.clear.horde + 3 * SPECIAL_EVENTS.clear.perWave);
    expect(specialClearCredits('horde', 12)).toBeGreaterThan(specialClearCredits('horde', 3));
    // 웨이브 하나 기본 보상(≈200 CR)보다 작게
    for (const k of ['fog', 'horde', 'blackout', 'mutation'] as const) expect(specialClearCredits(k, 14)).toBeLessThan(120);
  });
  it('보급품: 회복은 최대 체력 30% (최소 30), 경험치 · 크레딧은 웨이브 비례', async () => {
    const { supplyReward } = await import('../../src/world/SpecialEvents');
    expect(supplyReward(3, 100).heal).toBe(30);
    expect(supplyReward(3, 200).heal).toBe(60);
    const a = supplyReward(3, 100), b = supplyReward(12, 100);
    expect(b.xp).toBeGreaterThan(a.xp);
    expect(b.credits).toBeGreaterThan(a.credits);
    expect(b.credits).toBeLessThan(100);
  });
  it('폭주는 조정 전보다 완화 (생성 ×1.67 이하), 변이는 상한 · 엘리트까지 올림', () => {
    expect(1 / SPECIAL_EVENTS.horde.intervalMul).toBeLessThanOrEqual(1.7);
    expect(SPECIAL_EVENTS.horde.maxAliveMul).toBeLessThanOrEqual(1.3);
    expect(SPECIAL_EVENTS.mutation.capBonus).toBeGreaterThan(0);
    expect(SPECIAL_EVENTS.mutation.eliteMul).toBeGreaterThan(1);
  });
});
