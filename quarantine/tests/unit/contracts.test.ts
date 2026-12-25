import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CONTRACTS, CONTRACT_BY_ID, ContractRun, contractAvailable, contractProgressText } from '../../src/meta/Contracts';
import { ABILITY_CAPS, CRATE, ITEMS, ITEM_BY_ID, gearAbilities } from '../../src/meta/Equipment';
import { PROFILE_KEY, Profile, VERSION } from '../../src/meta/Profile';
import { Player } from '../../src/player/Player';
import { WeaponSystem } from '../../src/weapons/WeaponSystem';
import { computeStats } from '../../src/upgrades/StatCalculator';
import { GUNS } from '../../src/weapons/WeaponData';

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
const P = (o: Partial<{ kills: number; time: number; wave: number; bosses: number; noHit: number }>) => ({ kills: 0, time: 0, wave: 1, bosses: 0, noHit: 0, ...o });
const ENDLESS = { finalWave: null, bossFirstWave: 5, bossEvery: 5 };
const CHALLENGE = { finalWave: 10, bossFirstWave: 5, bossEvery: 5 };

describe('출격 계약 데이터', () => {
  it('지시서의 10개 계약 (목표 · 보상)', () => {
    expect(CONTRACTS.length).toBe(10);
    const t = CONTRACTS.map((c) => [c.ko, c.kind, c.target, c.reward]);
    expect(t).toEqual([
      ['첫 번째 소탕', 'kills', 50, 300], ['감염 억제', 'kills', 100, 600], ['대규모 소탕', 'kills', 200, 1200],
      ['생존 훈련', 'time', 300, 400], ['장기 생존', 'time', 600, 900], ['방어선 유지', 'wave', 5, 600],
      ['최후의 저항', 'wave', 10, 1500], ['보스 사냥', 'bosses', 1, 1000], ['보스 학살자', 'bosses', 2, 2500], ['무피격 생존', 'nohit', 180, 1200],
    ]);
  });
  it('모드에서 달성할 수 없는 계약은 고를 수 없다 (10웨이브 도전: 웨이브 10 · 보스 2까지)', () => {
    expect(CONTRACTS.every((c) => contractAvailable(c, ENDLESS))).toBe(true);
    expect(CONTRACTS.every((c) => contractAvailable(c, CHALLENGE))).toBe(true);
    const short = { finalWave: 7, bossFirstWave: 5, bossEvery: 5 };
    expect(contractAvailable(CONTRACT_BY_ID.last_stand, short)).toBe(false);
    expect(contractAvailable(CONTRACT_BY_ID.boss_slayer, short)).toBe(false);
    expect(contractAvailable(CONTRACT_BY_ID.boss_hunt, short)).toBe(true);
  });
  it('진행 표시', () => {
    expect(contractProgressText(CONTRACT_BY_ID.contain, 73)).toBe('73 / 100');
    expect(contractProgressText(CONTRACT_BY_ID.survive_5, 135)).toBe('2:15 / 5:00');
    expect(contractProgressText(CONTRACT_BY_ID.contain, 140)).toBe('100 / 100');
  });
  it('완료 알림은 한 번만, 무피격 기록이 끊겨도 완료 유지', () => {
    const r = new ContractRun(CONTRACT_BY_ID.untouched);
    expect(r.update(P({ time: 100, noHit: 100 }))).toBe(false);
    expect(r.update(P({ time: 180, noHit: 180 }))).toBe(true);
    expect(r.update(P({ time: 181, noHit: 181 }))).toBe(false);
    expect(r.update(P({ time: 190, noHit: 2 }))).toBe(false);
    expect(r.done && r.completedId === 'untouched' && r.doneAt === 180).toBe(true);
    expect(new ContractRun(null).update(P({ kills: 999 }))).toBe(false);
  });
  it('무피격: 맞으면 처음부터 — 피해 직전 최고 기록이 목표 미만이면 실패', () => {
    const r = new ContractRun(CONTRACT_BY_ID.untouched);
    r.update(P({ time: 170, noHit: 170 }));
    r.update(P({ time: 200, noHit: 30 }));
    expect(r.done).toBe(false);
    expect(r.best).toBe(170);
  });
});

describe('계약 보상 · 보스 조각 (프로필)', () => {
  it('완료한 계약은 정산 때 한 번만 지급, 일반 보상과 따로 기록', () => {
    const pf = new Profile(new MemStorage());
    const s = pf.settleRun('run1', { kills: 100, waves: 2, bosses: 0, time: 180 }, 3, 'contain', 0)!;
    expect(s.base.total).toBe(200 + 100 + 60);
    expect(s.contract).toBe(600);
    expect(s.total).toBe(960);
    expect(pf.credits).toBe(960);
    expect(pf.settleRun('run1', { kills: 100, waves: 2, bosses: 0, time: 180 }, 3, 'contain', 0)).toBeNull();
    expect(pf.credits).toBe(960);
    expect(pf.data.contracts.contain).toBe(1);
    expect(pf.data.stats.contractsDone).toBe(1);
    expect(pf.data.stats.totalKills).toBe(100);
    // 계약 미완료(null) → 계약 보상 0
    expect(pf.settleRun('run2', { kills: 10, waves: 0, bosses: 0, time: 0 }, 1, null)!.contract).toBe(0);
  });
  it('보스 조각: 보스 개체마다 한 번, 처치 즉시 저장', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    expect(pf.awardBoss('run1', 7, 1)).toBe(1);
    expect(pf.awardBoss('run1', 7, 1)).toBe(0);
    expect(pf.awardBoss('run1', 9, 2)).toBe(2);
    expect(pf.awardBoss('run2', 7, 1)).toBe(1);
    expect(new Profile(st).fragments).toBe(4);
    expect(pf.awardBoss('', 1, 1)).toBe(0);
  });
  it('조각 10개로 상자: 크레딧 차감 없음, 천장 공유 · 함께 저장', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    pf.settleRun('r', { kills: 10000, waves: 0, bosses: 0, time: 0 }, 1);
    expect(pf.openCrate(() => 0.5, 'fragments')).toEqual({ ok: false, reason: 'fragments' });
    for (let i = 0; i < 10; i++) pf.awardBoss('r', i, 1);
    const before = pf.credits;
    // 크레딧으로 한 번 (천장 1) → 조각으로 한 번 (천장 2)
    expect(pf.openCrate(() => 0.5, 'credits').ok).toBe(true);
    expect(pf.pity).toBe(1);
    const r = pf.openCrate(() => 0.5, 'fragments');
    expect(r.ok && r.pay === 'fragments').toBe(true);
    expect(pf.fragments).toBe(0);
    expect(pf.pity).toBe(2);
    const again = new Profile(st);
    expect(again.fragments).toBe(0);
    expect(again.pity).toBe(2);
    expect(again.data.stats.fragmentCrates).toBe(1);
    // 크레딧은 첫 상자 값(+중복 환급)만 바뀜
    expect(before - again.credits).toBeLessThanOrEqual(CRATE.price);
  });
  it('조각 개봉도 저장 실패면 조각 · 장비 · 천장 모두 그대로', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    for (let i = 0; i < 10; i++) pf.awardBoss('r', i, 1);
    st.failWrites = true;
    expect(pf.openCrate(() => 0.5, 'fragments')).toEqual({ ok: false, reason: 'save' });
    expect(pf.fragments).toBe(10);
    expect(pf.pity).toBe(0);
  });
  it('20번 연속 영웅 뒤 21번째(조각 개봉)는 전설 확정', () => {
    const pf = new Profile(new MemStorage());
    pf.data.pity = 0;
    pf.settleRun('r', { kills: 200000, waves: 0, bosses: 0, time: 0 }, 1);
    for (let i = 0; i < 20; i++) pf.openCrate(() => 0.99, 'credits');
    expect(pf.pity).toBe(20);
    for (let i = 0; i < 10; i++) pf.awardBoss('b', i, 1);
    const r = pf.openCrate(() => 0.99, 'fragments');
    expect(r.ok && r.roll.rarity === 'legendary' && r.roll.pityHit).toBe(true);
    expect(pf.pity).toBe(0);
  });
});

describe('저장 마이그레이션 (v1 → v2)', () => {
  it('v1 저장을 지우지 않고 읽어 크레딧 · 장비 · 천장 유지, 새 항목은 기본값', () => {
    const st = new MemStorage();
    const v1 = { v: 1, credits: 12345, owned: ['cap_old', 'pack_old', 'helmet_tac', 'helmet_nvg'], equipped: { head: 'helmet_nvg', body: null, armor: null, hands: null, legs: null, feet: null, back: 'pack_old' }, pity: 7, stats: { totalEarned: 50000, bestWave: 9, plays: 30, crates: 4 }, settled: ['a', 'b'] };
    st.setItem(PROFILE_KEY, JSON.stringify(v1));
    const pf = new Profile(st);
    expect(pf.credits).toBe(12345);
    expect(pf.equippedIn('head')).toBe('helmet_nvg');
    expect(pf.pity).toBe(7);
    expect(pf.data.stats.bestWave).toBe(9);
    expect(pf.fragments).toBe(0);
    expect(pf.contract).toBeNull();
    expect(pf.isSettled('a')).toBe(true);
    // 다음 저장부터 v2
    pf.selectContract('boss_hunt');
    const saved = JSON.parse(st.getItem(PROFILE_KEY)!);
    expect(saved.v).toBe(VERSION);
    expect(saved.credits).toBe(12345);
    expect(saved.contract).toBe('boss_hunt');
  });
  it('이상한 v2 값 정리 (모르는 계약 · 음수 조각)', () => {
    const st = new MemStorage();
    st.setItem(PROFILE_KEY, JSON.stringify({ v: 2, fragments: -3, contract: 'nope', contracts: { contain: 2, bad: 5 }, bossKeys: ['x', 3] }));
    const pf = new Profile(st);
    expect(pf.fragments).toBe(0);
    expect(pf.contract).toBeNull();
    expect(pf.data.contracts).toEqual({ contain: 2 });
    expect(pf.data.bossKeys).toEqual(['x']);
  });
});

describe('장비 고유 능력', () => {
  it('일반 · 고급은 능력 없음, 희귀 이상은 부위별 능력', () => {
    for (const it of ITEMS) expect(!!it.ability).toBe(['rare', 'epic', 'legendary'].includes(it.rarity));
    expect(gearAbilities({ head: 'helmet_tac' }).special).toBeCloseTo(0.05);
    expect(gearAbilities({ body: 'jacket_riot' }).maxHp).toBe(5);
    expect(gearAbilities({ armor: 'carrier_plate' }).dr).toBeCloseTo(0.03);
    expect(gearAbilities({ hands: 'gloves_tac' }).reload).toBeCloseTo(0.05);
    expect(gearAbilities({ feet: 'boots_tac' }).move).toBeCloseTo(0.03);
    expect(gearAbilities({ back: 'pack_mil' }).pickup).toBeCloseTo(0.1);
    expect(gearAbilities({ head: 'beanie', body: 'jacket_denim' })).toEqual({ special: 0, maxHp: 0, dr: 0, reload: 0, move: 0, pickup: 0 });
  });
  it('상한: 이동 +10% · 재장전 −15% · 추가 피해 감소 10%', () => {
    const g = gearAbilities({ legs: 'pants_hazmat', feet: 'boots_hazmat', hands: 'gloves_qrf', armor: 'armor_qrf' });
    expect(g.move).toBeCloseTo(0.1); // 5% + 7% → 10%
    expect(g.reload).toBeLessThanOrEqual(ABILITY_CAPS.reload);
    expect(g.dr).toBeLessThanOrEqual(0.1);
    expect(ITEM_BY_ID.pants_hazmat.ability).toBe('move');
  });
  it('전투: 특수 공격만 머리 능력으로 감소, 조끼 능력은 모든 피해에 곱으로', () => {
    const p = new Player(new THREE.Vector3());
    const hit = (special: boolean) => { p.invulnerable = 0; p.health = 100; p.receiveAttack({ damage: 20, point: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, 1), sourceId: 't', special }); return 100 - p.health; };
    expect(hit(false)).toBeCloseTo(20);
    p.specialReduction = 0.12;
    expect(hit(false)).toBeCloseTo(20);
    expect(hit(true)).toBeCloseTo(17.6);
    p.gearReduction = 0.08;
    p.armorReduction = 0.1;
    expect(hit(false)).toBeCloseTo(20 * 0.9 * 0.92);
  });
  it('재장전 능력: 강화 하한 아래로는 내려가지 않음', () => {
    const w = new WeaponSystem({} as never);
    const base = GUNS.ar12?.reloadTime ?? w.current.stats.reloadTime;
    const id = w.currentId;
    const before = w.gun(id).stats.reloadTime;
    w.setGearReload(0.12);
    expect(w.gun(id).stats.reloadTime).toBeCloseTo(before * 0.88);
    w.setGearReload(0.5);
    expect(w.gun(id).stats.reloadTime).toBeCloseTo(before * 0.85);
    expect(base).toBeGreaterThan(0);
    w.setMods(computeStats(new Map()));
    expect(w.gun(id).stats.reloadTime).toBeCloseTo(before * 0.85);
  });
});

describe('저장 충돌 · 실패 · 강제 종료 (같은 저장소를 쓰는 두 탭)', () => {
  it('탭 B 화면이 오래된 값이어도 거래는 최신 저장값 위에서 계산 (크레딧 이중 사용 없음)', () => {
    const st = new MemStorage();
    const a = new Profile(st);
    a.settleRun('grant', { kills: 800, waves: 0, bosses: 0, time: 0 }, 1); // 1,600 CR
    const b = new Profile(st);
    expect(a.buy('hardhat').ok).toBe(true); // 1,200 → 남은 400
    expect(b.credits).toBe(1600); // B 화면은 아직 옛 값
    expect(b.buy('boots_work')).toEqual({ ok: false, reason: 'credits' }); // 1,000 필요 → 최신 400 기준으로 거절
    expect(b.buy('beanie').ok).toBe(true); // 400 → 0
    const c = new Profile(st);
    expect(c.credits).toBe(0);
    expect(c.owns('hardhat') && c.owns('beanie') && !c.owns('boots_work')).toBe(true);
  });
  it('같은 판을 두 탭에서 정산해도 한 번만', () => {
    const st = new MemStorage();
    const a = new Profile(st), b = new Profile(st);
    expect(a.settleRun('run', { kills: 10, waves: 0, bosses: 0, time: 0 }, 1)).not.toBeNull();
    expect(b.settleRun('run', { kills: 10, waves: 0, bosses: 0, time: 0 }, 1)).toBeNull();
    expect(b.isSettled('run')).toBe(true);
    expect(new Profile(st).credits).toBe(20);
  });
  it('저장 실패한 정산은 지급 안 됨 · 정산 기록도 없음 → 나중에 같은 id 로 다시 시도하면 1회 지급', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    st.failWrites = true;
    expect(pf.settleRun('r1', { kills: 50, waves: 1, bosses: 0, time: 60 }, 2, 'sweep_first')).toBeNull();
    expect(pf.isSettled('r1')).toBe(false);
    expect(pf.credits).toBe(0);
    st.failWrites = false;
    const r = pf.settleRun('r1', { kills: 50, waves: 1, bosses: 0, time: 60 }, 2, 'sweep_first');
    expect(r?.total).toBe(100 + 50 + 20 + 300);
    expect(pf.settleRun('r1', { kills: 50, waves: 1, bosses: 0, time: 60 }, 2, 'sweep_first')).toBeNull();
    expect(new Profile(st).credits).toBe(470);
  });
  it('보스 조각 저장 실패는 -1 (지급 안 됨) → 다시 시도하면 1회', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    st.failWrites = true;
    expect(pf.awardBoss('r', 3, 2)).toBe(-1);
    expect(pf.fragments).toBe(0);
    st.failWrites = false;
    expect(pf.awardBoss('r', 3, 2)).toBe(2);
    expect(pf.awardBoss('r', 3, 2)).toBe(0);
  });
  it('쓴 직후 다른 탭이 덮어쓰면(저장 확인 불일치) 실패로 처리하고 되돌림', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    pf.settleRun('grant', { kills: 1000, waves: 0, bosses: 0, time: 0 }, 1);
    const set = st.setItem.bind(st);
    // 이 탭이 쓰는 순간 다른 탭의 쓰기가 끼어든 상황
    st.setItem = (k, v) => { set(k, v); const d = JSON.parse(v); d.credits = 7; set(k, JSON.stringify(d)); };
    expect(pf.buy('beanie')).toEqual({ ok: false, reason: 'save' });
    expect(pf.owns('beanie')).toBe(false);
  });
  it('강제 종료: 상자 결과는 연출 전에 저장 → 다시 열면 장비 · 차감 · 천장이 함께 남아 있음', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    pf.settleRun('grant', { kills: 7500, waves: 0, bosses: 0, time: 0 }, 1);
    const r = pf.openCrate(() => 0.5);
    // (여기서 앱이 꺼졌다고 가정: 메모리의 pf 는 버리고 저장소만 다시 읽음)
    const again = new Profile(st);
    expect(r.ok).toBe(true);
    if (r.ok) expect(again.owns(r.roll.item.id)).toBe(true);
    expect(again.credits).toBe(15000 - CRATE.price);
    expect(again.pity).toBe(1);
  });
  it('기존 프로필은 지우지 않음: 읽을 수 없는(손상) 저장값은 별도 키에 원본 그대로 보관', () => {
    const st = new MemStorage();
    st.setItem(PROFILE_KEY, '{망가진 json');
    const pf = new Profile(st);
    expect(pf.credits).toBe(0);
    const keys = [...st.m.keys()].filter((k) => k.startsWith(PROFILE_KEY + '.unreadable-'));
    expect(keys.length).toBe(1);
    expect(st.getItem(keys[0])).toBe('{망가진 json');
    // 정상 v1/v2 저장은 보관 키를 만들지 않음
    const st2 = new MemStorage();
    new Profile(st2).settleRun('x', { kills: 1, waves: 0, bosses: 0, time: 0 }, 1);
    new Profile(st2);
    expect([...st2.m.keys()].some((k) => k.includes('unreadable'))).toBe(false);
  });
});
