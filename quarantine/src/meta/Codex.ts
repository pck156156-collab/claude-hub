/**
 * 장비 도감 (3차): 수집률 계산 · 획득 방법. 화면 · 저장과 무관한 순수 계산 (단위 테스트 대상).
 * 수집 기록은 Profile.data.collected (한 번이라도 얻은 장비, 영구).
 */
import { CRATE, ITEMS, RARITIES, RARITY, SLOTS, type ItemDef, type Rarity, type SlotId } from './Equipment';
import { L } from '../ui/i18n';

export interface CodexCount { got: number; total: number }
export interface CodexStats {
  total: number;
  got: number;
  /** 0 ~ 100 (소수 첫째 자리) */
  pct: number;
  bySlot: Record<SlotId, CodexCount>;
  byRarity: Record<Rarity, CodexCount>;
  missing: ItemDef[];
}

export const pctOf = (c: CodexCount) => (c.total ? Math.round((c.got / c.total) * 1000) / 10 : 0);

export function codexStats(collected: ReadonlySet<string> | readonly string[]): CodexStats {
  const has = collected instanceof Set ? collected : new Set(collected as readonly string[]);
  const bySlot = Object.fromEntries(SLOTS.map((s) => [s, { got: 0, total: 0 }])) as Record<SlotId, CodexCount>;
  const byRarity = Object.fromEntries(RARITIES.map((r) => [r, { got: 0, total: 0 }])) as Record<Rarity, CodexCount>;
  const missing: ItemDef[] = [];
  let got = 0;
  for (const it of ITEMS) {
    const g = has.has(it.id);
    bySlot[it.slot].total++;
    byRarity[it.rarity].total++;
    if (g) { got++; bySlot[it.slot].got++; byRarity[it.rarity].got++; } else missing.push(it);
  }
  return { total: ITEMS.length, got, pct: pctOf({ got, total: ITEMS.length }), bySlot, byRarity, missing };
}

/** 실제 획득 경로 (모든 장비는 셋 중 하나로 실제 획득 가능: 시작 장비 · 장비 상점 · 특수 보급 상자) */
export type AcquireKind = 'starter' | 'shop' | 'crate';
export function acquireKind(it: ItemDef): AcquireKind {
  if (it.starter) return 'starter';
  return RARITY[it.rarity].source === 'shop' ? 'shop' : 'crate';
}

export function acquireText(it: ItemDef): string {
  const k = acquireKind(it);
  if (k === 'starter') return L('시작 장비 (처음부터 보유)', 'Starter gear (owned from the start)');
  if (k === 'shop') return L(`장비 상점 · ${it.price.toLocaleString('en-US')} CR`, `Gear shop · ${it.price.toLocaleString('en-US')} CR`);
  const odds = CRATE.odds[it.rarity as 'epic' | 'legendary'];
  return L(`특수 보급 상자 (${RARITY[it.rarity].ko} ${(odds * 100).toFixed(0)}%) · 크레딧 또는 보급품 조각`, `Special supply crate (${RARITY[it.rarity].en} ${(odds * 100).toFixed(0)}%) · credits or fragments`);
}
