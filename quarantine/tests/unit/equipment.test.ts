import { describe, expect, it } from 'vitest';
import { CRATE, ITEMS, ITEM_BY_ID, SHOP_ITEMS, SLOTS, armorReduction, computeReward, rollCrate, totalDefense } from '../../src/meta/Equipment';
import { PROFILE_KEY, Profile } from '../../src/meta/Profile';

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
const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]; };

describe('장비 데이터', () => {
  it('7개 슬롯마다 일반~전설 장비가 있고 id 는 겹치지 않는다', () => {
    expect(new Set(ITEMS.map((i) => i.id)).size).toBe(ITEMS.length);
    for (const s of SLOTS) {
      const r = new Set(ITEMS.filter((i) => i.slot === s).map((i) => i.rarity));
      expect(r.has('common') && r.has('rare') && r.has('epic') && r.has('legendary')).toBe(true);
    }
    expect(SHOP_ITEMS.every((i) => ['common', 'uncommon', 'rare'].includes(i.rarity) && i.price > 0)).toBe(true);
  });
  it('피해 감소율 = 방어력 / (방어력 + 100)', () => {
    expect(armorReduction(0)).toBe(0);
    expect(armorReduction(10)).toBeCloseTo(0.0909, 3);
    expect(armorReduction(25)).toBeCloseTo(0.2, 6);
    expect(armorReduction(50)).toBeCloseTo(0.3333, 3);
    expect(armorReduction(100)).toBeCloseTo(0.5, 6);
  });
  it('방어력은 착용한 장비만 (슬롯이 맞지 않으면 무시)', () => {
    expect(totalDefense({ head: 'helmet_tac', armor: 'carrier_plate' })).toBe(9 + 13);
    expect(totalDefense({ head: 'carrier_plate' })).toBe(0);
  });
  it('판 보상: 처치 2 · 웨이브 50 · 보스 200 · 1분 20 (정수)', () => {
    const r = computeReward({ kills: 123, waves: 4, bosses: 1, time: 330 });
    expect(r).toEqual({ kills: 246, waves: 200, bosses: 200, time: 110, total: 756 });
    expect(computeReward({ kills: -3, waves: NaN, bosses: 0, time: 59.9 }).total).toBe(19);
  });
});

describe('보급 상자', () => {
  it('확률: 0.1 미만이면 전설, 아니면 영웅. 천장 20 이면 21번째 확정', () => {
    expect(rollCrate(0, new Set(), seq(0.05, 0)).rarity).toBe('legendary');
    expect(rollCrate(0, new Set(), seq(0.5, 0)).rarity).toBe('epic');
    const p = rollCrate(CRATE.pity, new Set(), seq(0.99, 0));
    expect(p.rarity).toBe('legendary');
    expect(p.pityHit).toBe(true);
    expect(p.pityAfter).toBe(0);
    expect(rollCrate(5, new Set(), seq(0.99, 0)).pityAfter).toBe(6);
  });
  it('20번 연속 실패 후 21번째는 전설 (프로필 흐름)', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    pf.data.credits = 0;
    // 크레딧 직접 넣기 (저장 포함)
    st.setItem(PROFILE_KEY, JSON.stringify({ ...pf.data, credits: CRATE.price * 21 }));
    const out: string[] = [];
    for (let i = 0; i < 21; i++) { const r = pf.openCrate(seq(0.99, 0.3)); if (r.ok) out.push(r.roll.rarity); }
    expect(out.slice(0, 20).every((x) => x === 'epic')).toBe(true);
    expect(out[20]).toBe('legendary');
    expect(pf.pity).toBe(0);
  });
  it('중복이면 환급 (영웅 3000), 장비는 늘지 않음', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    st.setItem(PROFILE_KEY, JSON.stringify({ ...pf.data, credits: CRATE.price * 2 }));
    const a = pf.openCrate(seq(0.5, 0));
    const b = pf.openCrate(seq(0.5, 0));
    expect(a.ok && !a.roll.duplicate).toBe(true);
    expect(b.ok && b.roll.duplicate && b.roll.refund === 3000).toBe(true);
    expect(pf.credits).toBe(3000);
    expect(pf.data.owned.filter((x) => x === (a.ok ? a.roll.item.id : '')).length).toBe(1);
  });
  it('크레딧 부족이면 차감 없이 실패', () => {
    const pf = new Profile(new MemStorage());
    const r = pf.openCrate();
    expect(r.ok).toBe(false);
    expect(pf.credits).toBe(0);
  });
});

describe('프로필 저장', () => {
  it('처음: 시작 장비(모자 · 배낭) 보유 · 착용, 기존 최고 웨이브를 옮겨 온다', () => {
    const pf = new Profile(new MemStorage(), 7);
    expect(pf.equippedIn('head')).toBe('cap_old');
    expect(pf.equippedIn('back')).toBe('pack_old');
    expect(pf.data.stats.bestWave).toBe(7);
  });
  it('구매 → 차감 · 보관함 추가, 부족 · 중복 구매 차단, 다시 읽어도 유지', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    expect(pf.buy('beanie')).toEqual({ ok: false, reason: 'credits' });
    pf.settleRun('run-1', { kills: 300, waves: 2, bosses: 0, time: 0 }, 3);
    expect(pf.credits).toBe(700);
    expect(pf.buy('beanie')).toEqual({ ok: true });
    expect(pf.buy('beanie')).toEqual({ ok: false, reason: 'owned' });
    expect(pf.buy('helmet_nvg')).toEqual({ ok: false, reason: 'not-for-sale' });
    expect(pf.equip('beanie')).toBe(true);
    const again = new Profile(st);
    expect(again.credits).toBe(300);
    expect(again.owns('beanie') && again.equippedIn('head') === 'beanie').toBe(true);
    expect(again.defense()).toBe(ITEM_BY_ID.beanie.defense + ITEM_BY_ID.pack_old.defense);
  });
  it('같은 판은 한 번만 정산', () => {
    const pf = new Profile(new MemStorage());
    expect(pf.settleRun('r', { kills: 10, waves: 0, bosses: 0, time: 0 }, 1)?.base.total).toBe(20);
    expect(pf.settleRun('r', { kills: 10, waves: 0, bosses: 0, time: 0 }, 1)).toBeNull();
    expect(pf.credits).toBe(20);
    expect(pf.data.stats.plays).toBe(1);
  });
  it('저장 실패(용량 초과)면 거래를 되돌림', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    pf.settleRun('r', { kills: 1000, waves: 0, bosses: 0, time: 0 }, 1);
    st.failWrites = true;
    expect(pf.buy('beanie')).toEqual({ ok: false, reason: 'save' });
    expect(pf.credits).toBe(2000);
    expect(pf.owns('beanie')).toBe(false);
  });
  it('해제하면 빈 슬롯, 미보유 장비는 착용 불가, 이상한 저장값은 정리', () => {
    const st = new MemStorage();
    st.setItem(PROFILE_KEY, JSON.stringify({ credits: -5, owned: ['nope', 'beanie'], equipped: { head: 'helmet_nvg', back: null }, pity: 99 }));
    const pf = new Profile(st);
    expect(pf.credits).toBe(0);
    expect(pf.owns('nope')).toBe(false);
    expect(pf.equippedIn('head')).toBe('cap_old');
    expect(pf.equippedIn('back')).toBeNull();
    expect(pf.pity).toBe(CRATE.pity);
    expect(pf.equip('helmet_nvg')).toBe(false);
    expect(pf.unequip('head')).toBe(true);
    expect(pf.equippedIn('head')).toBeNull();
  });
});
