import { describe, expect, it } from 'vitest';
import { EXTRACTION, RiskLedger, canOfferExtraction, riskMultiplier, riskPayout } from '../../src/meta/Extraction';
import { codexStats, acquireKind } from '../../src/meta/Codex';
import { ITEMS, ITEM_BY_ID, STARTER_IDS, computeReward } from '../../src/meta/Equipment';
import { PROFILE_KEY, Profile, normalize } from '../../src/meta/Profile';
import { RewardQueue } from '../../src/progression/RewardQueue';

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

describe('선택적 탈출 — 배율 · 조건', () => {
  it('웨이브 구간 배율: 1~5 ×1.0 · 6~10 ×1.2 · 11~15 ×1.5 · 16~20 ×1.8 · 21+ ×2.0', () => {
    expect([1, 5, 6, 10, 11, 15, 16, 20, 21, 60].map(riskMultiplier)).toEqual([1, 1, 1.2, 1.2, 1.5, 1.5, 1.8, 1.8, 2, 2]);
  });

  it('무한 생존 · 하드코어의 5배수 웨이브 보스만, 웨이브마다 한 번, 살아 있을 때만', () => {
    const off = new Set<number>();
    expect(canOfferExtraction('endless', 5, off, false)).toBe(true);
    expect(canOfferExtraction('hardcore', 10, off, false)).toBe(true);
    expect(canOfferExtraction('challenge', 5, off, false)).toBe(false); // 10웨이브 도전은 기존 승리 조건만
    expect(canOfferExtraction('endless', 4, off, false)).toBe(false);
    expect(canOfferExtraction('endless', 7, off, false)).toBe(false);
    expect(canOfferExtraction('endless', 0, off, false)).toBe(false); // 등장 웨이브를 모르는 보스
    expect(canOfferExtraction('endless', 5, off, true)).toBe(false); // 사망
    off.add(5);
    expect(canOfferExtraction('endless', 5, off, false)).toBe(false); // 같은 웨이브 두 번 금지
    expect(EXTRACTION.modes).not.toContain('challenge');
  });
});

describe('선택적 탈출 — 위험 보너스 장부', () => {
  it('새로 번 기본 크레딧에만 배율을 한 번 적용한다 (이미 번 크레딧을 다시 곱하지 않음)', () => {
    const r = new RiskLedger();
    r.accrue(1000, 3); // ×1.0 → 0
    expect(r.total).toBe(0);
    r.accrue(2000, 7); // 새 1000 × 0.2
    expect(r.total).toBeCloseTo(200);
    r.accrue(2000, 12); // 늘어난 게 없으면 그대로 (웨이브가 바뀌어도 재계산 없음)
    r.accrue(2000, 25);
    expect(r.total).toBeCloseTo(200);
    r.accrue(3000, 12); // 새 1000 × 0.5
    expect(r.total).toBeCloseTo(700);
  });

  it('안전 탈출: 전부 · 사망: 확보분 + 마지막 탈출 기회 이후분 50%', () => {
    const r = new RiskLedger();
    r.accrue(5000, 8); // 1000 보너스
    r.secure(); // 웨이브 10 보스 처치 = 탈출 기회
    r.accrue(9000, 12); // 2000 보너스 (미확보)
    expect(riskPayout(r.snapshot(), true)).toEqual({ paid: 3000, lost: 0, extracted: true });
    expect(riskPayout(r.snapshot(), false)).toEqual({ paid: 2000, lost: 1000, extracted: false });
    // 지시서 예: 미확보 위험 보너스 2,000 → 사망 시 1,000
    expect(riskPayout({ secured: 0, atRisk: 2000 }, false).paid).toBe(1000);
    expect(riskPayout(null, false)).toEqual({ paid: 0, lost: 0, extracted: false });
    expect(riskPayout({ secured: NaN, atRisk: -5 }, true).paid).toBe(0);
  });

  it('탈출 선택은 보스 보상 다음 · 강화 카드보다 먼저', () => {
    const q = new RewardQueue();
    q.addLevel(4);
    q.addBoss(4);
    q.addExtract(4, 5);
    // 맨 앞(이미 보이는 보상)은 그대로 두고 정렬 → 강화(맨 앞) · 보스 · 탈출
    expect(q.items.map((x) => x.kind)).toEqual(['upgrade', 'boss', 'extract']);
    const q2 = new RewardQueue();
    q2.addBoss(4);
    q2.addLevel(4);
    q2.addExtract(4, 5);
    expect(q2.items.map((x) => x.kind)).toEqual(['boss', 'extract', 'upgrade']);
  });
});

describe('정산 — 위험 보너스 · 탈출 · 중복 방지', () => {
  const sum = { kills: 200, waves: 10, bosses: 2, time: 700 };
  it('안전 탈출: 기본 + 계약 + 위험 보너스 전부, 탈출 횟수 +1, 같은 판 두 번 지급 안 함', () => {
    const pf = new Profile(new MemStorage());
    const base = computeReward(sum).total;
    const r = pf.settleRun('run-x', sum, 10, 'contain', 2, { secured: 1500, atRisk: 0, extracted: true })!;
    expect(r.risk).toEqual({ paid: 1500, lost: 0, extracted: true });
    expect(r.contract).toBe(600);
    expect(r.total).toBe(base + 600 + 1500);
    expect(pf.credits).toBe(r.total);
    expect(pf.data.stats.extractions).toBe(1);
    expect(pf.settleRun('run-x', sum, 10, 'contain', 2, { secured: 1500, atRisk: 0, extracted: true })).toBeNull();
    expect(pf.credits).toBe(r.total);
  });

  it('계속하다 사망: 기본 · 계약 100%, 미확보 위험 보너스만 50%', () => {
    const pf = new Profile(new MemStorage());
    const base = computeReward(sum).total;
    const r = pf.settleRun('run-y', sum, 12, null, 0, { secured: 600, atRisk: 2000, extracted: false })!;
    expect(r.base.total).toBe(base);
    expect(r.risk).toEqual({ paid: 1600, lost: 1000, extracted: false });
    expect(r.total).toBe(base + 1600);
    expect(pf.data.stats.extractions).toBe(0);
    expect(pf.data.stats.riskEarned).toBe(1600);
  });

  it('위험 보너스 없는 모드(도전): 기존 정산과 같다', () => {
    const pf = new Profile(new MemStorage());
    const r = pf.settleRun('run-z', sum, 10)!;
    expect(r.total).toBe(computeReward(sum).total);
    expect(r.risk.paid).toBe(0);
  });

  it('저장 실패: 지급 안 됨 · 같은 값으로 다시 시도하면 한 번만 지급', () => {
    const st = new MemStorage();
    const pf = new Profile(st);
    st.failWrites = true;
    expect(pf.settleRun('run-f', sum, 10, null, 0, { secured: 0, atRisk: 1000, extracted: true })).toBeNull();
    expect(pf.credits).toBe(0);
    st.failWrites = false;
    const r = pf.settleRun('run-f', sum, 10, null, 0, { secured: 0, atRisk: 1000, extracted: true })!;
    expect(r.risk.paid).toBe(1000);
    expect(pf.settleRun('run-f', sum, 10, null, 0, { secured: 0, atRisk: 1000, extracted: true })).toBeNull();
  });
});

describe('장비 도감', () => {
  it('v2 저장(collected 없음): 보유 장비를 수집 완료로 인정 · 크레딧 · 착용 · 천장 유지', () => {
    const st = new MemStorage();
    const owned = [...STARTER_IDS, 'beanie', ITEMS.find((i) => i.rarity === 'legendary')!.id];
    const eq = { head: 'beanie' };
    st.setItem(PROFILE_KEY, JSON.stringify({ v: 2, credits: 777, owned, equipped: eq, pity: 9, stats: { plays: 3 }, settled: [], fragments: 4 }));
    const pf = new Profile(st);
    expect(pf.data.v).toBe(4); // 4차 저장 버전 (v2 → 최신으로 그대로 읽음)
    expect(pf.credits).toBe(777);
    expect(pf.pity).toBe(9);
    expect(pf.fragments).toBe(4);
    expect(pf.equippedIn('head')).toBe('beanie');
    for (const id of owned) expect(pf.hasCollected(id)).toBe(true);
    expect(pf.data.stats.extractions).toBe(0);
  });

  it('구매 · 상자 획득은 기록되고, 착용 해제해도 기록은 남는다 (중복은 새 기록 아님)', () => {
    const pf = new Profile(new MemStorage());
    pf.data.credits = 0;
    const p2 = normalize({ ...pf.data, credits: 100000 });
    const st = new MemStorage();
    st.setItem(PROFILE_KEY, JSON.stringify(p2));
    const pf2 = new Profile(st);
    expect(pf2.hasCollected('beanie')).toBe(false);
    expect(pf2.buy('beanie').ok).toBe(true);
    expect(pf2.hasCollected('beanie')).toBe(true);
    pf2.equip('beanie');
    pf2.unequip('head');
    expect(pf2.hasCollected('beanie')).toBe(true);
    const before = pf2.data.collected.length;
    const r = pf2.openCrate(() => 0.5);
    expect(r.ok).toBe(true);
    if (r.ok) expect(pf2.hasCollected(r.roll.item.id)).toBe(true);
    expect(pf2.data.collected.length).toBe(before + 1);
    // 같은 결과(중복)면 기록 수는 그대로
    const r2 = pf2.openCrate(() => 0.5);
    if (r2.ok && r2.roll.duplicate) expect(pf2.data.collected.length).toBe(before + 1);
  });

  it('수집률: 전체 · 부위별 · 등급별 · 미획득 목록', () => {
    const s0 = codexStats(STARTER_IDS);
    expect(s0.total).toBe(ITEMS.length);
    expect(s0.got).toBe(STARTER_IDS.length);
    expect(s0.missing.length).toBe(ITEMS.length - STARTER_IDS.length);
    expect(Object.values(s0.bySlot).reduce((a, c) => a + c.total, 0)).toBe(ITEMS.length);
    expect(Object.values(s0.byRarity).reduce((a, c) => a + c.got, 0)).toBe(STARTER_IDS.length);
    const all = codexStats(ITEMS.map((i) => i.id));
    expect(all.pct).toBe(100);
    expect(all.missing).toEqual([]);
    // 모르는 id 는 무시
    expect(codexStats(['nope', ...STARTER_IDS]).got).toBe(STARTER_IDS.length);
  });

  it('모든 장비는 실제 획득 경로가 있다 (시작 · 상점 가격 > 0 · 보급 상자 등급)', () => {
    for (const it of ITEMS) {
      const k = acquireKind(it);
      if (k === 'shop') expect(it.price).toBeGreaterThan(0);
      if (k === 'crate') expect(['epic', 'legendary']).toContain(it.rarity);
      if (k === 'starter') expect(STARTER_IDS).toContain(it.id);
    }
    expect(ITEM_BY_ID[STARTER_IDS[0]].starter).toBe(true);
  });
});

describe('특수 이벤트 보상 정산', () => {
  it('이벤트 크레딧은 합계에 그대로 더해지고 위험 보너스 배율 · 사망 감액이 없다', () => {
    const store = new Map<string, string>();
    const mem = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, length: 0, clear: () => store.clear() } as unknown as Storage;
    const p = new Profile(mem);
    const c0 = p.credits;
    const r = p.settleRun('ev-1', { kills: 10, waves: 2, bosses: 0, time: 130 }, 3, null, 0, { secured: 0, atRisk: 40, extracted: false }, 77)!;
    expect(r.event).toBe(77);
    expect(r.total).toBe(r.base.total + r.contract + r.risk.paid + 77);
    expect(p.credits - c0).toBe(r.total);
    // 같은 판 다시 정산해도 중복 지급 없음
    expect(p.settleRun('ev-1', { kills: 10, waves: 2, bosses: 0, time: 130 }, 3, null, 0, null, 77)).toBeNull();
    expect(p.credits - c0).toBe(r.total);
  });
});
