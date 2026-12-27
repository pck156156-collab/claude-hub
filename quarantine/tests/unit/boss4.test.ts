import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BOSS_ORDER, ENEMY_TYPES, bossStats, bossTypeFor } from '../../src/enemies/EnemyData';
import { GroundHazards, TOXIC_TICK } from '../../src/combat/GroundHazards';
import { TACTICAL, TacticalKit, normalizeLoadout } from '../../src/meta/Tactical';
import { ACHIEVEMENTS, freshBossStats, addKill } from '../../src/meta/Achievements';
import { PROFILE_KEY, Profile } from '../../src/meta/Profile';
import type { HitInfo } from '../../src/combat/Damageable';

class MemStorage implements Storage {
  m = new Map<string, string>();
  failWrites = false;
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { if (this.failWrites) throw new Error('QuotaExceeded'); this.m.set(k, v); }
}

describe('보스 3유형 데이터', () => {
  it('순서: BRUTE → REAPER → PLAGUE 반복, 유형별 고유 패턴 데이터', () => {
    expect(BOSS_ORDER).toEqual(['brute', 'reaper', 'plague']);
    expect([1, 2, 3, 4].map((i) => bossTypeFor(i))).toEqual(['brute', 'reaper', 'plague', 'brute']);
    expect(bossStats(1).name).toBe('BRUTE');
    expect(bossStats(2).boss!.reaper!.slashes.length).toBe(3);
    expect(bossStats(3).boss!.plague!.maxPools).toBeGreaterThan(0);
    expect(bossStats(3, 'reaper').boss!.type).toBe('reaper');
  });
  it('2페이즈: 체력 40% · 이동 +10% · 준비 시간 최대 -10% · 빈틈(회복) 값은 그대로', () => {
    for (const t of BOSS_ORDER) {
      const b = bossStats(1, t).boss!;
      expect(b.phase2.threshold).toBe(0.4);
      expect(b.phase2.speedMul).toBeCloseTo(1.1, 6);
      expect(b.phase2.windupMul).toBeGreaterThanOrEqual(0.9);
      expect(b.weakMul).toBeGreaterThan(1);
    }
    expect(ENEMY_TYPES.boss.boss!.chargeRecover).toBeCloseTo(1.5, 6);
    expect(ENEMY_TYPES.boss.boss!.chargeTurnRate).toBe(0); // 돌진 중 방향 고정
  });
  it('REAPER 광폭: 준비 시간 하한 · 마지막 베기만 범위 확대', () => {
    const r = bossStats(2).boss!.reaper!;
    expect(r.frenzyMinWindup).toBeGreaterThan(0.3);
    expect(r.frenzyFinalRangeMul).toBeGreaterThan(1);
  });
});

describe('독성 장판 · 화염 (고정 주기 판정)', () => {
  const mkPlayer = () => {
    const hits: HitInfo[] = [];
    return { hits, position: new THREE.Vector3(0, 0, 0), isAlive: () => true, receiveAttack: (h: HitInfo) => { hits.push({ ...h }); return true; } };
  };
  const run = (fps: number, seconds: number) => {
    const hz = new GroundHazards(new THREE.Scene());
    const p = mkPlayer();
    hz.spawnToxic(1, 0, 0, 2, 0.5, 10, 8, 4);
    const dt = 1 / fps;
    const frames = Math.round(seconds * fps);
    for (let i = 0; i < frames; i++) hz.step(dt, p, []);
    return { hz, p };
  };
  it('경고(delay) 중에는 피해 없음, 그 뒤 주기마다 dps×tick', () => {
    const { p } = run(60, 0.45);
    expect(p.hits.length).toBe(0);
    const r = run(60, 0.5 + TOXIC_TICK * 4 + 0.05);
    expect(r.p.hits.length).toBe(4);
    expect(r.p.hits[0].damage).toBeCloseTo(8 * TOXIC_TICK, 6);
  });
  it('프레임 수와 무관 (30 · 60 · 144 fps 같은 횟수)', () => {
    const n = [30, 60, 144].map((f) => run(f, 4.02).p.hits.length);
    expect(new Set(n).size).toBe(1);
  });
  it('장판 수 상한: 넘치면 오래된 것부터 사라짐 · 주인 보스가 죽으면 경고 중인 장판 취소', () => {
    const hz = new GroundHazards(new THREE.Scene());
    for (let i = 0; i < 6; i++) hz.spawnToxic(7, i * 5, 0, 2, 1, 5, 8, 4);
    expect(hz.activeToxic).toBe(4);
    hz.cancelPending(7);
    expect(hz.activeToxic).toBe(0);
  });
  it('밖에 있으면 피해 없음 (표시 반경 = 판정 반경)', () => {
    const hz = new GroundHazards(new THREE.Scene());
    const p = mkPlayer();
    p.position.set(2.05, 0, 0);
    hz.spawnToxic(1, 0, 0, 2, 0, 5, 8, 4);
    for (let i = 0; i < 120; i++) hz.step(1 / 60, p, []);
    expect(p.hits.length).toBe(0);
    const zs: import('../../src/enemies/Zombie').DangerZone[] = [];
    hz.zones(zs);
    expect(zs[0].radius).toBe(2);
  });
});

describe('전술 보급품', () => {
  const st = (o: Partial<{ dead: boolean; health: number; maxHealth: number; shieldTime: number }> = {}) => ({ dead: false, health: 50, maxHealth: 100, shieldTime: 0, ...o });
  it('슬롯 2종 · 시작 수량 · 최대 수량 · 고른 종류만 획득', () => {
    const k = new TacticalKit();
    k.reset(['emp', 'shield']);
    expect(k.counts.emp).toBe(1);
    expect(k.counts.medkit).toBe(0);
    expect(k.add('medkit')).toBe(0);
    for (let i = 0; i < 10; i++) k.add('emp');
    expect(k.counts.emp).toBe(TACTICAL.emp.max);
  });
  it('메디킷: 죽었거나 체력이 가득하면 사용 불가 · 보호막: 지속 중 중복 불가 · 수량 0 이면 불가', () => {
    const k = new TacticalKit();
    k.reset(['medkit', 'shield']);
    expect(k.check('medkit', st({ dead: true })).ok).toBe(false);
    expect(k.check('medkit', st({ health: 100 }))).toEqual({ ok: false, reason: 'full' });
    expect(k.check('medkit', st()).ok).toBe(true);
    expect(k.check('shield', st({ shieldTime: 2 }))).toEqual({ ok: false, reason: 'active' });
    k.consume('shield');
    expect(k.check('shield', st())).toEqual({ ok: false, reason: 'empty' });
  });
  it('저장 값 정리: 서로 다른 2종', () => {
    expect(normalizeLoadout(['emp', 'emp'])).toEqual(['emp', 'medkit']);
    expect(normalizeLoadout('x')).toEqual(['medkit', 'emp']);
  });
});

describe('업적 · 저장 v4', () => {
  const rec = (o = {}) => ({ type: 'brute' as const, duration: 90, damageTaken: 10, hardcore: false, phase2: false, ...o });
  it('6종 · 판정', () => {
    expect(ACHIEVEMENTS.map((a) => a.id)).toEqual(['first_blood', 'boss_hunter', 'untouchable', 'speed_killer', 'hardcore_slayer', 'phase_breaker']);
    const s = freshBossStats();
    addKill(s, rec());
    const by = (id: string) => ACHIEVEMENTS.find((a) => a.id === id)!;
    expect(by('first_blood').check(rec(), s)).toBe(true);
    expect(by('untouchable').check(rec({ damageTaken: 0 }), s)).toBe(true);
    expect(by('speed_killer').check(rec({ duration: 59 }), s)).toBe(true);
    expect(by('speed_killer').check(rec({ duration: 61 }), s)).toBe(false);
    expect(by('boss_hunter').check(rec(), s)).toBe(false);
  });
  it('v3 저장을 지우지 않고 v4 로 (크레딧 · 장비 · 조각 · 도감 유지, 새 항목 기본값)', () => {
    const m = new MemStorage();
    m.setItem(PROFILE_KEY, JSON.stringify({ v: 3, credits: 12345, owned: ['jacket_field'], fragments: 7, collected: ['jacket_field'], stats: { bosses: 4 } }));
    const p = new Profile(m);
    expect(p.data.v).toBe(4);
    expect(p.credits).toBe(12345);
    expect(p.fragments).toBe(7);
    expect(p.data.bossRecord.kills).toBe(0);
    expect(p.data.achievements).toEqual({});
    expect(p.data.tactical).toEqual(['medkit', 'emp']);
  });
  it('보스 처치 기록: 같은 처치는 한 번만 · 업적 보상은 한 번만 · 저장 실패 시 반영 안 됨', () => {
    const m = new MemStorage();
    const p = new Profile(m);
    const c0 = p.credits;
    const r1 = p.recordBossKill('run1', 5, rec({ damageTaken: 0, duration: 30, phase2: true }))!;
    expect(r1.unlocked.sort()).toEqual(['first_blood', 'phase_breaker', 'speed_killer', 'untouchable'].sort());
    expect(p.credits).toBe(c0 + r1.credits);
    const r2 = p.recordBossKill('run1', 5, rec({ damageTaken: 0 }))!;
    expect(r2).toEqual({ unlocked: [], credits: 0 });
    expect(p.data.bossRecord.kills).toBe(1);
    const r3 = p.recordBossKill('run2', 9, rec({ damageTaken: 0, duration: 10 }))!;
    expect(r3.unlocked).toEqual([]);
    expect(p.data.bossRecord.kills).toBe(2);
    m.failWrites = true;
    const before = p.credits;
    expect(p.recordBossKill('run3', 1, rec({ hardcore: true }))).toBeNull();
    expect(p.credits).toBe(before);
    m.failWrites = false;
    const r4 = p.recordBossKill('run3', 1, rec({ hardcore: true }))!;
    expect(r4.unlocked).toEqual(['hardcore_slayer']);
    // 다시 읽어도 유지
    const q = new Profile(m);
    expect(q.data.achievements.hardcore_slayer?.claimed).toBe(true);
    expect(q.data.bossRecord.kills).toBe(3);
  });
  it('누적 10회 → BOSS HUNTER', () => {
    const p = new Profile(new MemStorage());
    let got: string[] = [];
    for (let i = 0; i < 10; i++) got = got.concat(p.recordBossKill('r', i, rec())!.unlocked);
    expect(got).toContain('boss_hunter');
    expect(got.filter((x) => x === 'first_blood').length).toBe(1);
  });
});

describe('유료 전술 보급품', () => {
  it('사지 않은 유료 종류는 슬롯에서 빠짐', () => {
    expect(normalizeLoadout(['drone', 'rpg'])).toEqual(['medkit', 'emp']);
    expect(normalizeLoadout(['drone', 'rpg'], ['drone'])).toEqual(['drone', 'medkit']);
    expect(normalizeLoadout(['sentry', 'rpg'], ['sentry', 'rpg'])).toEqual(['sentry', 'rpg']);
  });
  it('가격은 드론 > 센트리 > RPG, 기본 5종은 무료', () => {
    expect((TACTICAL.drone.price ?? 0) > (TACTICAL.sentry.price ?? 0)).toBe(true);
    expect((TACTICAL.sentry.price ?? 0) > (TACTICAL.rpg.price ?? 0)).toBe(true);
    for (const id of ['emp', 'medkit', 'shield', 'decoy', 'incendiary'] as const) expect(TACTICAL[id].price ?? 0).toBe(0);
  });
});
