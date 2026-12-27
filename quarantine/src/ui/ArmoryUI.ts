/**
 * 메인 메뉴 '무기고' 탭: 총 · 근접 무기 구매 · 출격 장착 (총 2정 + 근접 1개) · 영구 강화 (0~5단계).
 * 무기는 판 안 레벨업에서 주지 않는다 (출격 전에 여기서 고름).
 * 크레딧을 쓰는 버튼은 한 번 누르면 확인 표시, 한 번 더 누르면 실행.
 */
import type { Profile } from '../meta/Profile';
import { ARMORY, GUNS, GUN_ORDER, MELEE, MELEE_ORDER, upgradeCost, weaponPrice, type GunId, type MeleeId } from '../weapons/WeaponData';
import { L, onLangChange, tr } from './i18n';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
const r1 = (n: number) => (Math.round(n * 10) / 10).toString();

export class ArmoryUI {
  /** 확인 대기 중인 동작 ("buy:id" · "up:id") */
  private armed: string | null = null;
  constructor(private readonly profile: Profile) {
    profile.onChange(() => this.render());
    onLangChange(() => this.render());
    this.render();
  }

  private card(id: string, gun: boolean): string {
    const d = this.profile.data;
    const owned = d.weaponsOwned.includes(id);
    const lv = d.weaponLevels[id] ?? 0;
    const price = weaponPrice(id);
    const cost = upgradeCost(id, lv);
    const slot = gun ? d.gunLoadout.indexOf(id as GunId) : d.meleeLoadout === id ? 0 : -1;
    let name: string, role: string, stats: string;
    if (gun) {
      const g = GUNS[id as GunId];
      name = tr(g.name); role = tr(g.role);
      const k = 1 + ARMORY.gunDamage * lv;
      const dmg = g.pellets > 1 ? `${r1(g.damage * k)}×${g.pellets}` : r1(g.damage * k);
      stats = `${L('피해', 'DMG')} <b>${dmg}</b> · ${L('연사', 'RPS')} <b>${g.fireRate}</b> · ${L('탄창', 'MAG')} <b>${Math.round(g.magazineSize * (1 + ARMORY.gunMagazine * lv))}</b> · ${tr(g.rangeLabel)}`;
    } else {
      const m = MELEE[id as MeleeId];
      name = tr(m.name); role = tr(m.role);
      stats = `${L('피해', 'DMG')} <b>${r1(m.damage * (1 + ARMORY.meleeDamage * lv))}</b> · ${L('간격', 'Interval')} <b>${r1(m.interval * (1 - ARMORY.meleeInterval * lv))}s</b> · ${L('최대', 'Max')} ${m.maxTargets}`;
    }
    const pips = Array.from({ length: ARMORY.maxLevel }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('');
    let actions = '';
    if (!owned) {
      const a = this.armed === `buy:${id}`, lack = d.credits < price;
      actions = `<button type="button" class="arm-btn buy${a ? ' armed' : ''}${lack ? ' lack' : ''}" data-act="buy" data-id="${id}">${a ? L(`한 번 더 누르면 구매 · ${fmt(price)} CR`, `Tap again to buy · ${fmt(price)} CR`) : `🔒 ${fmt(price)} CR${lack ? L(' · 크레딧 부족', ' · not enough') : ''}`}</button>`;
    } else {
      const equipLabel = slot >= 0 ? (gun ? L(`장착 중 · ${slot + 1}번`, `Equipped · slot ${slot + 1}`) : L('장착 중', 'Equipped')) : L('장착', 'Equip');
      actions = `<button type="button" class="arm-btn eq${slot >= 0 ? ' on' : ''}" data-act="equip" data-id="${id}">${equipLabel}</button>`;
      if (lv < ARMORY.maxLevel) {
        const a = this.armed === `up:${id}`, lack = d.credits < cost;
        actions += `<button type="button" class="arm-btn up${a ? ' armed' : ''}${lack ? ' lack' : ''}" data-act="up" data-id="${id}">${a ? L(`한 번 더 누르면 강화 · ${fmt(cost)} CR`, `Tap again · ${fmt(cost)} CR`) : L(`강화 Lv ${lv + 1} · ${fmt(cost)} CR`, `Upgrade Lv ${lv + 1} · ${fmt(cost)} CR`)}</button>`;
      } else actions += `<span class="arm-max">${L('최대 강화', 'Max level')}</span>`;
    }
    return `<div class="arm-card${owned ? '' : ' locked'}${slot >= 0 ? ' on' : ''}" data-id="${id}">
      <span class="arm-n">${name}${slot >= 0 && gun ? `<i class="arm-k">${slot + 1}</i>` : ''}</span>
      <span class="arm-pips" aria-label="Lv ${lv}">${pips}</span>
      <span class="arm-r">${role}</span>
      <span class="arm-s">${stats}</span>
      <span class="arm-a">${actions}</span>
    </div>`;
  }

  render(): void {
    const d = this.profile.data;
    $('arm-intro').innerHTML = L(
      `출격 전에 <b>총 2정 · 근접 무기 1개</b>를 고릅니다 (판 안 레벨업에서는 무기가 나오지 않음). 크레딧으로 사면 계속 쓸 수 있고, 강화는 단계마다 총 공격력 +${ARMORY.gunDamage * 100}% · 탄창 +${ARMORY.gunMagazine * 100}%, 근접 공격력 +${ARMORY.meleeDamage * 100}% · 공격 간격 -${ARMORY.meleeInterval * 100}% (최대 ${ARMORY.maxLevel}단계).`,
      `Pick <b>2 guns and 1 melee weapon</b> before you deploy (level-ups no longer give weapons). Bought weapons are yours to keep. Each upgrade level adds +${ARMORY.gunDamage * 100}% gun damage and +${ARMORY.gunMagazine * 100}% magazine, or +${ARMORY.meleeDamage * 100}% melee damage and -${ARMORY.meleeInterval * 100}% attack interval (up to ${ARMORY.maxLevel}).`);
    $('arm-guns').innerHTML = GUN_ORDER.map((id) => this.card(id, true)).join('');
    $('arm-melee').innerHTML = MELEE_ORDER.map((id) => this.card(id, false)).join('');
    for (const b of document.querySelectorAll<HTMLButtonElement>('#arm-guns .arm-btn, #arm-melee .arm-btn')) {
      b.onclick = () => this.act(b.dataset.act ?? '', b.dataset.id ?? '');
    }
    void d;
  }

  private act(act: string, id: string): void {
    const p = this.profile;
    const gun = id in GUNS;
    if (act === 'equip') {
      this.armed = null;
      if (gun) {
        const cur = p.data.gunLoadout;
        if (cur.includes(id as GunId)) { this.render(); return; }
        // 새로 고른 총은 2번, 원래 2번은 1번으로
        void p.run(() => p.setGuns([cur[1], id as GunId]));
      } else void p.run(() => p.setMelee(id as MeleeId));
      return;
    }
    const key = `${act}:${id}`;
    const need = act === 'buy' ? weaponPrice(id) : upgradeCost(id, p.weaponLevel(id));
    if (need > p.data.credits) { this.armed = null; this.render(); return; }
    if (this.armed !== key) { this.armed = key; this.render(); return; }
    this.armed = null;
    void p.run(() => (act === 'buy' ? p.buyWeapon(id).ok : p.upgradeWeapon(id).ok));
  }
}
