import { describe, expect, it } from 'vitest';
import { normalizeGunLoadout, normalizeMeleeLoadout, normalizeWeaponLevels, normalizeWeaponsOwned } from '../../src/meta/Armory';
import { normalize } from '../../src/meta/Profile';
import { computeGunStats, computeMeleeStats, computeStats } from '../../src/upgrades/StatCalculator';
import { ARMORY, GUNS, GUN_ORDER, MELEE, MELEE_ORDER, upgradeCost, weaponPrice } from '../../src/weapons/WeaponData';

describe('무기고', () => {
  it('총 8종 · 근접 6종, 기본 지급 3종만 무료', () => {
    expect(GUN_ORDER.length).toBe(8);
    expect(MELEE_ORDER.length).toBe(6);
    const free = [...GUN_ORDER, ...MELEE_ORDER].filter((id) => weaponPrice(id) === 0).sort();
    expect(free).toEqual(['ar12', 'knife', 'p9']);
  });
  it('이전 저장 → 기본 3종 · 장착 기본값 (산 적 없는 무기는 장착 불가)', () => {
    const d = normalize({ credits: 100, gunLoadout: ['titan', 'hawk'], meleeLoadout: 'katana' });
    expect(d.weaponsOwned.sort()).toEqual(['ar12', 'knife', 'p9']);
    expect(d.gunLoadout).toEqual(['ar12', 'p9']);
    expect(d.meleeLoadout).toBe('knife');
    expect(normalizeGunLoadout(['hawk', 'hawk'], ['ar12', 'p9', 'hawk'])).toEqual(['hawk', 'ar12']);
    expect(normalizeMeleeLoadout('sledge', ['knife', 'sledge'])).toBe('sledge');
    expect(normalizeWeaponsOwned(['bogus', 'hawk'])).toContain('hawk');
    expect(normalizeWeaponLevels({ hawk: 9, ar12: 2.7, x: 3, p9: -1 })).toEqual({ hawk: 5, ar12: 2 });
  });
  it('강화 비용: 단계마다 오르고 최대에서 0', () => {
    const c = [0, 1, 2, 3, 4].map((l) => upgradeCost('hawk', l));
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThan(c[i - 1]);
    expect(upgradeCost('hawk', ARMORY.maxLevel)).toBe(0);
    expect(upgradeCost('ar12', 0)).toBeGreaterThan(0);
  });
  it('강화 단계 → 피해 · 탄창 · 근접 간격', () => {
    const m = computeStats(new Map());
    const a = computeGunStats(GUNS.ar12, m, 0, 0), b = computeGunStats(GUNS.ar12, m, 0, 5);
    expect(b.damage / a.damage).toBeCloseTo(1.5);
    expect(b.magazineSize).toBe(Math.round(30 * 1.4));
    const k0 = computeMeleeStats(MELEE.katana, m, 0, 0), k5 = computeMeleeStats(MELEE.katana, m, 0, 5);
    expect(k5.damage / k0.damage).toBeCloseTo(1.5);
    expect(k5.interval).toBeLessThan(k0.interval);
  });
});

import { computeReward } from '../../src/meta/Equipment';
import { DIFFICULTIES } from '../../src/config/GameConfig';
describe('어려움 크레딧', () => {
  it('어려움은 기본 크레딧 ×1.8, 보통 · 쉬움은 그대로', () => {
    const s = { kills: 100, waves: 5, bosses: 1, time: 600 };
    const n = computeReward(s).total, h = computeReward({ ...s, mul: DIFFICULTIES.hard.creditMul }).total;
    expect(DIFFICULTIES.normal.creditMul).toBe(1);
    expect(h / n).toBeGreaterThan(1.75);
    expect(h / n).toBeLessThan(1.85);
  });
});
