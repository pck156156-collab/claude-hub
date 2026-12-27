import { describe, expect, it } from 'vitest';
import { computeStats } from '../../src/upgrades/StatCalculator';
import { UPGRADE_BY_ID } from '../../src/upgrades/UpgradeData';
import { UpgradeManager } from '../../src/upgrades/UpgradeManager';

describe('레벨업 특수 능력', () => {
  it('기본값은 모두 꺼짐', () => {
    const s = computeStats(new Map());
    expect([s.killBlastChance, s.chainChance, s.orbitCount, s.droneRatePct, s.streakPct, s.gunLifesteal]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(s.waveSentry).toBe(false);
  });
  it('레벨에 따라 누적 · 상한', () => {
    const s = computeStats(new Map([['kill-blast', 3], ['chain-shock', 2], ['orbit-guard', 3], ['wave-sentry', 1], ['drone-overclock', 2], ['kill-streak', 3], ['gun-leech', 2]]));
    expect(s.killBlastChance).toBeCloseTo(0.45);
    expect(s.chainChance).toBeCloseTo(0.3);
    expect(s.orbitCount).toBe(3);
    expect(s.waveSentry).toBe(true);
    expect(s.droneRatePct).toBeCloseTo(0.5);
    expect(s.streakPct).toBeCloseTo(0.06);
    expect(s.gunLifesteal).toBe(4);
  });
  it('드론 과급은 드론을 들고 출격했을 때만 등장', () => {
    const m = new UpgradeManager();
    const base = { health: 50, maxHealth: 100, level: (id: string) => m.level(id) };
    expect(m.isAvailable(UPGRADE_BY_ID['drone-overclock'], { ...base, tacticalSlots: ['medkit', 'emp'] })).toBe(false);
    expect(m.isAvailable(UPGRADE_BY_ID['drone-overclock'], { ...base, tacticalSlots: ['medkit', 'drone'] })).toBe(true);
    expect(m.isAvailable(UPGRADE_BY_ID['drone-overclock'], base)).toBe(false);
  });
  it('지원 포탑은 한 번만', () => {
    const m = new UpgradeManager();
    m.apply('wave-sentry');
    expect(m.isAvailable(UPGRADE_BY_ID['wave-sentry'], { health: 1, maxHealth: 1, level: (id) => m.level(id) })).toBe(false);
  });
});
