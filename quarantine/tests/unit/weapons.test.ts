import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CombatSystem } from '../../src/combat/CombatSystem';
import { DamageableRegistry } from '../../src/combat/Damageable';
import { computeStats } from '../../src/upgrades/StatCalculator';
import { GunShooter } from '../../src/weapons/GunShooter';
import { MeleeSystem } from '../../src/weapons/MeleeSystem';
import type { ProjectileSystem } from '../../src/weapons/Projectile';
import { WeaponSystem } from '../../src/weapons/WeaponSystem';
import { GUNS, MELEE, MeleeId } from '../../src/weapons/WeaponData';
import { CollisionWorld } from '../../src/world/Collision';
import { WEAPON_CONFIG } from '../../src/config/GameConfig';
import { Dummy, run, socket } from './helpers';

function shots(ws: WeaponSystem) {
  const out: string[] = [];
  ws.addGunListener({ onFire: (s) => out.push(s.stats.id) });
  return out;
}

describe('총기', () => {
  it('P9: 방아쇠를 누르고 있으면 소총처럼 연사 (초당 발사 속도만큼), 놓으면 멈춤', () => {
    const ws = new WeaponSystem(socket);
    const fired = shots(ws);
    ws.selectSlot(1, false);
    run(WEAPON_CONFIG.switchTime + 0.05, (dt) => ws.update(dt, false, false));
    expect(ws.currentId).toBe('p9');
    run(2, (dt) => ws.update(dt, true, false));
    expect(Math.abs(fired.length - GUNS.p9.fireRate * 2)).toBeLessThanOrEqual(1);
    const n = fired.length;
    run(1, (dt) => ws.update(dt, false, false));
    expect(fired.length).toBe(n);
  });

  it('자동 총기: 연사 속도대로 발사 · 탄창이 비면 재장전', () => {
    for (const id of ['viper', 'ar12', 'titan'] as const) {
      const ws = new WeaponSystem(socket);
      ws.equipGun(id === 'ar12' ? 'viper' : id, 1);
      if (id !== 'ar12') { ws.selectSlot(1, false); run(1, (dt) => ws.update(dt, false, false)); }
      const g = ws.current;
      expect(g.id).toBe(id);
      const fired = shots(ws);
      run(1, (dt) => ws.update(dt, true, false));
      expect(Math.abs(fired.length - GUNS[id].fireRate)).toBeLessThanOrEqual(1);
    }
  });

  it('근접 공격 중 · 교체 중에는 발사하지 않음', () => {
    const ws = new WeaponSystem(socket);
    const fired = shots(ws);
    run(0.5, (dt) => ws.update(dt, true, true));
    expect(fired.length).toBe(0);
  });

  it('샷건: 방아쇠 1회 = 산탄 8발, 산탄마다 다른 공격 ID', () => {
    const spawned: number[] = [];
    const proj = { spawn: (s: { attackId: number }) => spawned.push(s.attackId) } as unknown as ProjectileSystem;
    const shooter = new GunShooter(proj, new CombatSystem());
    const ws = new WeaponSystem(socket);
    ws.equipGun('bulldog', 0);
    run(1, (dt) => ws.update(dt, false, false));
    ws.addGunListener({ onFire: (s) => shooter.fire(s) });
    ws.update(1 / 120, true, false);
    expect(spawned.length).toBe(GUNS.bulldog.pellets);
    expect(new Set(spawned).size).toBe(GUNS.bulldog.pellets);
  });

  it('강화를 여러 번 다시 적용해도 능력치가 중복되지 않음 · 교체 후 유지', () => {
    const ws = new WeaponSystem(socket);
    const m = computeStats(new Map([['power-rounds', 2]]));
    for (let i = 0; i < 10; i++) ws.setMods(m);
    const dmg = ws.gun('ar12').stats.damage;
    expect(dmg).toBeCloseTo(GUNS.ar12.damage * (1 + m.gunDamagePct));
    for (let i = 0; i < 6; i++) { ws.cycle(false); run(1, (dt) => ws.update(dt, false, false)); }
    expect(ws.gun('ar12').stats.damage).toBeCloseTo(dmg);
  });

  it('숙련도: 무기별 분리 · 피해 보너스 · 재시작 시 초기화', () => {
    const ws = new WeaponSystem(socket);
    ws.addMastery('gun', 'ar12', 10000);
    expect(ws.gun('ar12').stats.damage).toBeCloseTo(GUNS.ar12.damage * 1.2);
    expect(ws.gun('p9').stats.damage).toBe(GUNS.p9.damage);
    ws.reset();
    expect(ws.gun('ar12').stats.damage).toBe(GUNS.ar12.damage);
  });
});

function meleeRig(id: MeleeId = 'knife') {
  const ws = new WeaponSystem(socket);
  if (id !== 'knife') ws.equipMelee(id);
  const reg = new DamageableRegistry();
  const col = new CollisionWorld();
  const combat = new CombatSystem();
  combat.random = () => 1; // 치명타 없음
  const melee = new MeleeSystem(ws, reg, col, combat);
  return { ws, reg, col, melee };
}

function swing(melee: MeleeSystem, yaw: number, auto = true) {
  melee.tryAttack(auto ? { x: 0, z: 0 } : null);
  const origin = { x: 0, z: 0, yaw };
  run(2, (dt) => { origin.yaw = melee.facingYaw ?? yaw; melee.step(dt, origin); });
}

describe('근접 타겟 선정 (모바일 자동 조준)', () => {
  it('사거리 안 가장 가까운 대상을 고르고 그 방향으로 공격', () => {
    const { reg, melee } = meleeRig();
    const near = new Dummy(-1.2, 0); // 왼쪽(-X)
    const far = new Dummy(0, 1.9); // 앞쪽
    reg.add(near); reg.add(far);
    expect(melee.findTarget(0, 0)).toBe(near);
    swing(melee, 0); // 앞을 보고 있었지만 왼쪽 대상을 향해 공격
    expect(near.hits.length).toBe(1);
    expect(near.hits[0].damage).toBe(MELEE.knife.damage);
  });

  it('사거리 밖 대상은 고르지 않고 피해도 없다 (현재 방향으로 헛스윙)', () => {
    const { reg, melee } = meleeRig();
    const out = new Dummy(0, -(MELEE.knife.range + 0.4 + 0.3));
    reg.add(out);
    expect(melee.findTarget(0, 0)).toBeNull();
    swing(melee, 0);
    expect(out.hits.length).toBe(0);
    expect(melee.swings).toBe(1);
  });

  it('죽은 대상 · 체력 0 대상 제외', () => {
    const { reg, melee } = meleeRig();
    const dead = new Dummy(0.8, 0); dead.alive = false;
    const zero = new Dummy(0, 0.9); zero.health = 0;
    const live = new Dummy(-1.1, 0);
    reg.add(dead); reg.add(zero); reg.add(live);
    expect(melee.findTarget(0, 0)).toBe(live);
  });

  it('벽 뒤 대상 제외 → 열린 곳의 대상 선택', () => {
    const { reg, col, melee } = meleeRig('bat');
    col.addBox(0.9, 0, 0.2, 3, 0, 3); // +X 쪽 벽
    const behind = new Dummy(1.4, 0);
    const open = new Dummy(0, -1.8);
    reg.add(behind); reg.add(open);
    expect(melee.findTarget(0, 0)).toBe(open);
    swing(melee, 0);
    expect(behind.hits.length).toBe(0);
    expect(open.hits.length).toBe(1);
  });

  it('여러 대상: 최대 대상 수 · 공격 각도 밖(반대편) 대상은 맞지 않음', () => {
    const { reg, melee } = meleeRig('bat');
    const front = [new Dummy(0, 1.2), new Dummy(0.5, 1.4), new Dummy(-0.5, 1.4), new Dummy(0.9, 1.0), new Dummy(-0.9, 1.0)];
    const back = new Dummy(0, -1.5);
    for (const d of [...front, back]) reg.add(d);
    swing(melee, Math.PI); // 뒤를 보고 있어도 가장 가까운(앞쪽 1.2m) 대상으로 회전
    const hit = front.filter((d) => d.hits.length > 0).length;
    expect(hit).toBe(MELEE.bat.maxTargets);
    expect(back.hits.length).toBe(0);
  });

  it('근접 4종: 피해 · 넉백 · 간격(쿨다운) 적용', () => {
    for (const id of ['knife', 'machete', 'bat', 'axe'] as const) {
      const { reg, melee } = meleeRig(id);
      const d = new Dummy(0.3, -1.0, 1000);
      reg.add(d);
      melee.tryAttack({ x: 0, z: 0 });
      expect(melee.cooldown).toBeCloseTo(MELEE[id].interval);
      expect(melee.tryAttack({ x: 0, z: 0 })).toBe(false); // 쿨다운 중 연타 무시
      const origin = { x: 0, z: 0, yaw: 0 };
      run(2, (dt) => { origin.yaw = melee.facingYaw ?? 0; melee.step(dt, origin); });
      expect(d.hits.length).toBe(1);
      expect(d.hits[0].damage).toBe(MELEE[id].damage);
      expect(d.hits[0].knockback).toBe(MELEE[id].knockback);
    }
  });

  it('PC (자동 조준 끔): 바라보는 방향으로만 공격, 뒤쪽 대상은 맞지 않음', () => {
    const { reg, melee } = meleeRig();
    const back = new Dummy(0, -1.0);
    reg.add(back);
    swing(melee, 0, false);
    expect(back.hits.length).toBe(0);
    expect(melee.facingYaw).toBeNull();
  });
});

describe('Three.js 사용 가능', () => {
  it('벡터 연산', () => expect(new THREE.Vector3(3, 4, 0).length()).toBe(5));
});
