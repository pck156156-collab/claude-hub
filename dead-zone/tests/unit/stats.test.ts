import { describe, expect, it } from 'vitest';
import { PLAYER_CONFIG } from '../../src/config/GameConfig';
import { STAT_LIMITS, computeGunStats, computeMeleeStats, computeStats } from '../../src/upgrades/StatCalculator';
import { UPGRADES } from '../../src/upgrades/UpgradeData';
import { GUNS, MELEE } from '../../src/weapons/WeaponData';

const lv = (o: Record<string, number>) => new Map(Object.entries(o));
const val = (id: string) => UPGRADES.find((u) => u.id === id)!.value;

describe('강화 능력치 계산 (computeStats)', () => {
  it('강화 없음 = 기본 능력치', () => {
    const s = computeStats(new Map());
    expect(s.gunDamagePct).toBe(0);
    expect(s.maxHealth).toBe(PLAYER_CONFIG.maxHealth);
    expect(s.moveSpeed).toBe(PLAYER_CONFIG.moveSpeed);
    expect(s.damageReduction).toBe(0);
  });

  it('같은 강화는 레벨 × 수치로 가산 (거듭 곱하지 않음)', () => {
    const s = computeStats(lv({ 'power-rounds': 3 }));
    expect(s.gunDamagePct).toBeCloseTo(val('power-rounds') * 3);
  });

  it('같은 레벨이면 몇 번을 다시 계산해도 결과가 같다 (중복 적용 없음)', () => {
    const m = lv({ 'power-rounds': 2, 'rapid-fire': 2, armor: 3 });
    expect(computeStats(m)).toEqual(computeStats(m));
  });

  it('상한: 방어 0.5 · 치명타 0.5 · 이동 속도 1.45배', () => {
    const s = computeStats(lv({ armor: 50, critical: 50, swift: 50 }));
    expect(s.damageReduction).toBeLessThanOrEqual(STAT_LIMITS.damageReductionMax);
    expect(s.critChance).toBeLessThanOrEqual(STAT_LIMITS.critChanceMax);
    expect(s.moveSpeed).toBeCloseTo(PLAYER_CONFIG.moveSpeed * STAT_LIMITS.moveSpeedMaxMultiplier);
  });
});

describe('무기 최종 능력치', () => {
  it('총기: 기본 피해 × (1 + 강화 + 숙련도)', () => {
    const m = computeStats(lv({ 'power-rounds': 2 }));
    const st = computeGunStats(GUNS.ar12, m, 0.1);
    expect(st.damage).toBeCloseTo(GUNS.ar12.damage * (1 + m.gunDamagePct + 0.1));
  });

  it('총기: 연사 상한 · 재장전 하한', () => {
    const m = computeStats(lv({ 'rapid-fire': 99, 'quick-reload': 99 }));
    const st = computeGunStats(GUNS.ar12, m, 0);
    expect(st.fireRate).toBeLessThanOrEqual(GUNS.ar12.fireRate * STAT_LIMITS.fireRateMaxMultiplier + 1e-9);
    expect(st.reloadTime).toBeGreaterThanOrEqual(GUNS.ar12.reloadTime * STAT_LIMITS.reloadTimeMinMultiplier - 1e-9);
  });

  it('총기 강화는 근접에, 근접 강화는 총기에 적용되지 않는다', () => {
    const gunOnly = computeStats(lv({ 'power-rounds': 5 }));
    const meleeOnly = computeStats(lv({ 'melee-power': 5 }));
    expect(computeMeleeStats(MELEE.knife, gunOnly, 0).damage).toBe(MELEE.knife.damage);
    expect(computeGunStats(GUNS.p9, meleeOnly, 0).damage).toBe(GUNS.p9.damage);
  });

  it('근접: 간격 하한 · 사거리 상한 · 공격 각도와 최대 대상은 강화로 바뀌지 않음', () => {
    const m = computeStats(lv({ 'melee-speed': 99, 'melee-area': 99 }));
    const st = computeMeleeStats(MELEE.bat, m, 0);
    expect(st.interval).toBeCloseTo(MELEE.bat.interval * STAT_LIMITS.meleeIntervalMinMultiplier);
    expect(st.range).toBeCloseTo(MELEE.bat.range * STAT_LIMITS.meleeRangeMaxMultiplier);
    expect(st.arcDeg).toBe(MELEE.bat.arcDeg);
    expect(st.maxTargets).toBe(MELEE.bat.maxTargets);
  });

  it('근접 4종 기본 능력치 (공격력 · 간격 · 사거리 · 각도 · 넉백)', () => {
    const base = computeStats(new Map());
    for (const id of ['knife', 'machete', 'bat', 'axe'] as const) {
      const st = computeMeleeStats(MELEE[id], base, 0);
      const d = MELEE[id];
      expect([st.damage, st.interval, st.range, st.arcDeg, st.knockback, st.maxTargets]).toEqual([d.damage, d.interval, d.range, d.arcDeg, d.knockback, d.maxTargets]);
    }
  });
});
