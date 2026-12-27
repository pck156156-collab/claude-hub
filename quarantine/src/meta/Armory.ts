/**
 * 무기고 (영구): 보유 무기 · 강화 단계 · 출격 장착 (총 2정 + 근접 1개).
 * 기본 지급: AR-12 · P9 · 전투 칼. 나머지는 크레딧으로 한 번 사면 계속 쓸 수 있다.
 * 강화는 무기마다 0~5단계 (ARMORY 수치는 WeaponData).
 */
import { ARMORY, GUNS, LOADOUT, MELEE, weaponPrice, type GunId, type MeleeId } from '../weapons/WeaponData';

export const STARTER_WEAPONS: string[] = [...LOADOUT.startGuns, LOADOUT.startMelee];

export const isGunId = (v: unknown): v is GunId => typeof v === 'string' && v in GUNS;
export const isMeleeId = (v: unknown): v is MeleeId => typeof v === 'string' && v in MELEE;
export const isWeaponId = (v: unknown): v is GunId | MeleeId => isGunId(v) || isMeleeId(v);
export const isPaidWeapon = (id: string): boolean => weaponPrice(id) > 0;

export function normalizeWeaponsOwned(v: unknown): string[] {
  const a = Array.isArray(v) ? v.filter(isWeaponId) : [];
  return Array.from(new Set([...STARTER_WEAPONS, ...a]));
}

export function normalizeWeaponLevels(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (!isWeaponId(k) || typeof n !== 'number' || !Number.isFinite(n)) continue;
    const lv = Math.max(0, Math.min(ARMORY.maxLevel, Math.floor(n)));
    if (lv > 0) out[k] = lv;
  }
  return out;
}

/** 총 2정: 서로 다르고 보유한 것만 (아니면 기본값으로 채움) */
export function normalizeGunLoadout(v: unknown, owned: readonly string[]): [GunId, GunId] {
  const a = Array.isArray(v) ? v.filter(isGunId) : [];
  const out: GunId[] = [];
  for (const id of [...a, ...LOADOUT.startGuns]) if (!out.includes(id) && owned.includes(id)) out.push(id);
  return [out[0], out[1]];
}

export function normalizeMeleeLoadout(v: unknown, owned: readonly string[]): MeleeId {
  return isMeleeId(v) && owned.includes(v) ? v : LOADOUT.startMelee;
}
