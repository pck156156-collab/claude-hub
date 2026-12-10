import { describe, expect, it } from 'vitest';
import { PROGRESSION_CONFIG, xpToNextLevel } from '../../src/config/GameConfig';
import { ExperienceSystem } from '../../src/progression/ExperienceSystem';
import { LevelSystem } from '../../src/progression/LevelSystem';
import { Mastery } from '../../src/progression/Mastery';
import { RewardQueue } from '../../src/progression/RewardQueue';
import { UpgradeManager } from '../../src/upgrades/UpgradeManager';
import { UPGRADES } from '../../src/upgrades/UpgradeData';
import { MASTERY } from '../../src/weapons/WeaponData';

describe('레벨업 경험치 계산', () => {
  it('요구 경험치: 표 → 표 이후 증가 곡선 (항상 증가)', () => {
    const t = PROGRESSION_CONFIG.xpTable;
    for (let l = 1; l <= t.length; l++) expect(xpToNextLevel(l)).toBe(t[l - 1]);
    for (let l = 1; l < 40; l++) expect(xpToNextLevel(l + 1)).toBeGreaterThan(xpToNextLevel(l));
  });

  it('초과분은 다음 레벨로 이월, 한 번에 여러 레벨 상승', () => {
    const L = new LevelSystem();
    const need = xpToNextLevel(1) + xpToNextLevel(2) + 7;
    expect(L.add(need)).toBe(2);
    expect(L.level).toBe(3);
    expect(L.xp).toBe(7);
    expect(L.pending).toBe(2);
    expect(L.totalXp).toBe(need);
  });

  it('0 이하 경험치는 무시', () => {
    const L = new LevelSystem();
    expect(L.add(0)).toBe(0);
    expect(L.add(-5)).toBe(0);
    expect(L.xp).toBe(0);
  });

  it('경험치 배율의 끝수를 버리지 않는다 (1.15배 × 20회 = 23)', () => {
    const e = new ExperienceSystem();
    e.multiplier = 1.15;
    for (let i = 0; i < 20; i++) e.collect(1);
    expect(e.levels.totalXp).toBe(23);
  });

  it('레벨업 이벤트는 오른 레벨 수와 함께 한 번 발생', () => {
    const e = new ExperienceSystem();
    const calls: number[] = [];
    e.onLevelUp = (n) => calls.push(n);
    e.collect(xpToNextLevel(1) + xpToNextLevel(2));
    expect(calls).toEqual([2]);
  });
});

describe('강화 선택 · 적용 (UpgradeManager)', () => {
  const ctx = (m: UpgradeManager, health = 50) => ({ health, maxHealth: 100, level: (id: string) => m.level(id) });

  it('카드 3장은 서로 다르다', () => {
    const m = new UpgradeManager();
    for (let i = 0; i < 200; i++) {
      const ids = m.rollChoices(ctx(m)).map((c) => c.def.id);
      expect(ids.length).toBe(3);
      expect(new Set(ids).size).toBe(3);
    }
  });

  it('최대 레벨에 도달한 강화는 다시 나오지 않고, 더 적용해도 레벨이 오르지 않는다', () => {
    const m = new UpgradeManager();
    const def = UPGRADES.find((u) => u.id === 'piercing')!;
    for (let i = 0; i < def.maxLevel + 3; i++) m.apply(def.id);
    expect(m.level(def.id)).toBe(def.maxLevel);
    for (let i = 0; i < 200; i++) expect(m.rollChoices(ctx(m)).some((c) => c.def.id === def.id)).toBe(false);
  });

  it('조건부 강화 (응급 치료): 체력이 가득이면 나오지 않음', () => {
    const m = new UpgradeManager();
    for (let i = 0; i < 200; i++) expect(m.rollChoices(ctx(m, 100)).some((c) => c.def.id === 'first-aid')).toBe(false);
  });

  it('적용하면 능력치 변경 이벤트 · 재시작하면 초기화', () => {
    const m = new UpgradeManager();
    let last = m.stats;
    m.onStatsChanged = (s) => (last = s);
    m.apply('power-rounds');
    expect(last.gunDamagePct).toBeGreaterThan(0);
    m.reset();
    expect(m.ownedCount).toBe(0);
    expect(last.gunDamagePct).toBe(0);
  });
});

describe('무기 숙련도', () => {
  it('무기별로 분리 · 레벨당 +5% · 최대 Lv5', () => {
    const m = new Mastery(() => MASTERY.gunXp);
    m.add('ar12', MASTERY.gunXp[1]);
    expect(m.level('ar12')).toBe(2);
    expect(m.level('p9')).toBe(1);
    expect(m.bonus('ar12')).toBeCloseTo(MASTERY.bonusPerLevel);
    m.add('ar12', 1e9);
    expect(m.level('ar12')).toBe(MASTERY.maxLevel);
    expect(m.progress('ar12')).toBe(1);
  });
});

describe('보상 대기열', () => {
  it('같은 레벨: 강화 → 총기 → 근접, 여러 레벨: 낮은 레벨부터', () => {
    const q = new RewardQueue();
    q.addLevel(3); // 강화 + 총기
    q.addLevel(2); // 강화 + 근접
    expect(q.items.map((r) => `${r.level}${r.kind}`)).toEqual(['2upgrade', '2melee', '3upgrade', '3gun']);
  });

  it('보스 보상은 다음 순서로 끼어들지만 지금 화면에 떠 있는 보상은 그대로', () => {
    const q = new RewardQueue();
    q.addLevel(4);
    q.addLevel(5);
    const head = q.current;
    q.addBoss(5);
    expect(q.current).toBe(head);
    expect(q.items[1].kind).toBe('boss');
  });

  it('complete 로 하나씩 처리 · clear 로 모두 비움 (중복 지급 없음)', () => {
    const q = new RewardQueue();
    q.addLevel(2);
    expect(q.complete()?.kind).toBe('upgrade');
    expect(q.complete()?.kind).toBe('melee');
    expect(q.complete()).toBeUndefined();
    q.addLevel(3);
    q.clear();
    expect(q.length).toBe(0);
  });
});
