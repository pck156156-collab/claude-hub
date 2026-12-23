import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AttackSpec, CombatSystem } from '../../src/combat/CombatSystem';
import { Dummy } from './helpers';

const spec = (c: CombatSystem, damage: number, critChance = 0): AttackSpec => ({
  attackId: c.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage, critChance, critMultiplier: 2, knockback: 0,
  point: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, 1),
});

describe('피해량 계산 (CombatSystem)', () => {
  it('기본 피해를 그대로 적용하고 실제로 깎인 양을 돌려준다', () => {
    const c = new CombatSystem();
    const d = new Dummy(0, 0, 100);
    const r = c.apply(d, spec(c, 25));
    expect(r?.dealt).toBe(25);
    expect(d.health).toBe(75);
    expect(r?.killed).toBe(false);
  });

  it('남은 체력보다 큰 피해는 남은 체력만큼만 계산되고 처치로 표시된다', () => {
    const c = new CombatSystem();
    const d = new Dummy(0, 0, 10);
    const r = c.apply(d, spec(c, 85));
    expect(r?.dealt).toBe(10);
    expect(r?.killed).toBe(true);
  });

  it('같은 공격 ID 로는 한 번만 피해가 들어간다', () => {
    const c = new CombatSystem();
    const d = new Dummy(0, 0, 100);
    const s = spec(c, 20);
    expect(c.apply(d, s)).not.toBeNull();
    expect(c.apply(d, s)).toBeNull();
    expect(d.health).toBe(80);
  });

  it('죽은 대상에는 피해 · 이벤트가 없다', () => {
    const c = new CombatSystem();
    const d = new Dummy(0, 0, 100);
    d.alive = false;
    let events = 0;
    c.onHit = () => events++;
    expect(c.apply(d, spec(c, 20))).toBeNull();
    expect(events).toBe(0);
  });
});

describe('치명타 계산', () => {
  it('난수 < 확률이면 피해 × 치명타 배율', () => {
    const c = new CombatSystem();
    c.random = () => 0.05;
    const d = new Dummy(0, 0, 1000);
    const r = c.apply(d, spec(c, 30, 0.1));
    expect(r?.crit).toBe(true);
    expect(r?.dealt).toBe(60);
    expect(c.stats.crits).toBe(1);
  });

  it('난수 ≥ 확률이면 일반 피해, 확률 0 이면 난수를 쓰지 않는다', () => {
    const c = new CombatSystem();
    let calls = 0;
    c.random = () => { calls++; return 0.5; };
    const d = new Dummy(0, 0, 1000);
    expect(c.apply(d, spec(c, 30, 0.1))?.crit).toBe(false);
    expect(c.apply(d, spec(c, 30, 0))?.dealt).toBe(30);
    expect(calls).toBe(1);
  });

  it('확률 통계: 25% 확률이면 약 25% 가 치명타', () => {
    const c = new CombatSystem();
    let seed = 7;
    c.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const d = new Dummy(0, 0, 1e9);
    for (let i = 0; i < 4000; i++) c.apply(d, spec(c, 1, 0.25));
    expect(c.stats.crits / c.stats.hits).toBeGreaterThan(0.22);
    expect(c.stats.crits / c.stats.hits).toBeLessThan(0.28);
  });
});
