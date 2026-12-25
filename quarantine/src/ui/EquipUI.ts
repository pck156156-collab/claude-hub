/**
 * 메인 메뉴의 장비 화면: 장비 상점 · 장비 관리 · 특수 보급 상자 + 보유 크레딧 표시.
 * 3D 캐릭터는 게임 장면의 주인공 모델을 그대로 쓴다 (Game 이 #equip-stage 영역에 맞춰 카메라를 잡음).
 * 모든 거래는 Profile 이 한 번의 저장으로 처리하고, 버튼은 처리 중 다시 눌리지 않게 막는다.
 */
import { CRATE, CRATE_POOL, ITEMS, ITEM_BY_ID, RARITY, SHOP_ITEMS, SLOTS, abilityText, armorReduction, gearAbilities, itemAbilityText, itemName, rarityName, slotName, totalDefense, type AbilityKind, type ItemDef, type SlotId, type CrateRoll } from '../meta/Equipment';
import type { CratePay } from '../meta/Profile';
import type { Profile } from '../meta/Profile';
import { L, onLangChange } from './i18n';
import { acquireKind, acquireText, codexStats, pctOf, type CodexCount } from '../meta/Codex';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
/**
 * 요소가 보이도록 "그 탭 목록만" 스크롤한다. scrollIntoView 는 overflow:hidden 인 메뉴 영역까지 밀어 올려
 * 3D 무대(캐릭터)가 화면 위로 잘려 나가므로 쓰지 않는다.
 */
function revealIn(el: HTMLElement): void {
  const panel = el.closest<HTMLElement>('.menu-tab');
  if (!panel) return;
  const pr = panel.getBoundingClientRect(), er = el.getBoundingClientRect();
  if (er.bottom > pr.bottom) panel.scrollTo({ top: panel.scrollTop + er.bottom - pr.bottom + 8, behavior: 'smooth' });
  else if (er.top < pr.top) panel.scrollTo({ top: panel.scrollTop - (pr.top - er.top) - 8, behavior: 'smooth' });
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export type EquipTab = 'shop' | 'gear' | 'crate' | 'codex';
export const EQUIP_TABS: string[] = ['shop', 'gear', 'crate', 'codex'];

export class EquipUI {
  /** 사용자가 돌린 캐릭터 방향 (라디안) */
  stageYaw = 0;
  /** 확대 (1 = 전신, 클수록 상체 · 머리 쪽으로) — 휠 · 두 손가락 */
  stageZoom = 1;
  tab: EquipTab | null = null;
  private shopSlot: SlotId | 'all' = 'all';
  private shopSel: string | null = null;
  private gearSlot: SlotId = 'head';
  private busy = false;
  private lastRoll: CrateRoll | null = null;
  private revealTimer = 0;
  /** 도감: 부위 필터 · 고른 장비 (수집한 장비만 3D 미리보기) */
  private codexSlot: SlotId | 'all' = 'all';
  private codexSel: string | null = null;
  private discoverTimer = 0;

  constructor(private readonly profile: Profile, private readonly preview: (p: Partial<Record<SlotId, string | null>> | null) => void) {
    profile.onChange(() => this.render());
    onLangChange(() => this.render());
    this.wireStage();
    $('btn-crate').addEventListener('click', () => this.openCrate('credits'));
    $('btn-crate-frag').addEventListener('click', () => this.openCrate('fragments'));
    this.render();
  }

  /** 메뉴 탭이 바뀔 때 (장비 탭이 아니면 null) */
  setTab(tab: string | null): void {
    const t = tab && EQUIP_TABS.includes(tab) ? (tab as EquipTab) : null;
    // 탭을 옮기면 상점 · 도감 미리보기를 끝내고 실제 착용 장비로 복원
    if (t !== 'shop') this.clearPreview();
    if (t !== 'codex') this.clearCodex();
    this.tab = t;
    $('equip-stage').hidden = !t;
    document.getElementById('app')?.classList.toggle('at-equip', !!t);
    this.render();
  }

  get stageRect(): DOMRect | null {
    const el = $('equip-stage');
    return this.tab && !el.hidden ? el.getBoundingClientRect() : null;
  }

  render(): void {
    $('wallet-credits').textContent = fmt(this.profile.credits);
    $('wallet-fragments').textContent = String(this.profile.fragments);
    this.renderStageDef();
    if (this.tab === 'shop') this.renderShop();
    if (this.tab === 'gear') this.renderGear();
    if (this.tab === 'crate') this.renderCrate();
    if (this.tab === 'codex') this.renderCodex();
  }

  // ── 3D 무대: 드래그 회전 · 방어력

  private wireStage(): void {
    const el = $('equip-stage');
    let id = -1, x0 = 0;
    el.addEventListener('pointerdown', (e) => { id = e.pointerId; x0 = e.clientX; el.setPointerCapture(id); e.preventDefault(); });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      this.stageYaw += (e.clientX - x0) * 0.012;
      x0 = e.clientX;
    });
    const end = (e: PointerEvent) => { if (e.pointerId === id) id = -1; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.stageZoom = Math.min(3, Math.max(1, this.stageZoom * (e.deltaY > 0 ? 0.9 : 1.1))); }, { passive: false });
    el.addEventListener('dblclick', () => { this.stageZoom = this.stageZoom > 1.5 ? 1 : 2.4; });
  }

  private renderStageDef(): void {
    const def = this.profile.defense();
    const sel = this.tab === 'shop' && this.shopSel ? ITEM_BY_ID[this.shopSel] : this.tab === 'codex' && this.codexSel && this.profile.hasCollected(this.codexSel) ? ITEM_BY_ID[this.codexSel] : null;
    let html = `<b>${L('방어력', 'Defense')} ${def}</b><span>${L('받는 피해', 'Damage taken')} −${(armorReduction(def) * 100).toFixed(1)}%</span>`;
    if (sel && !this.profile.isEquipped(sel.id)) {
      const eq = { ...this.profile.data.equipped, [sel.slot]: sel.id };
      const d2 = totalDefense(eq);
      html += `<em>${L('미리보기', 'Preview')}: ${L('방어력', 'Defense')} ${d2} (${d2 - def >= 0 ? '+' : ''}${d2 - def}) · ${L('실제 장비 아님', 'not equipped')}</em>`;
    }
    // 착용 장비 고유 능력 합 (상한 적용)
    const ab = gearAbilities(this.profile.data.equipped);
    const list = (Object.keys(ab) as AbilityKind[]).filter((k) => ab[k] > 0).map((k) => abilityText(k, ab[k]));
    if (list.length) html += `<span class="stage-ab">${list.join(' · ')}</span>`;
    $('stage-def').innerHTML = html;
  }

  // ── 공통 장비 카드

  private card(it: ItemDef, extra = '', selected = false): string {
    const r = RARITY[it.rarity];
    const owned = this.profile.owns(it.id), eq = this.profile.isEquipped(it.id);
    const status = eq ? `<i class="st eq">${L('착용 중', 'Equipped')}</i>` : owned ? `<i class="st own">${L('보유', 'Owned')}</i>` : '';
    const temp = it.art !== 'mesh' ? `<i class="st tmp" title="${L('자체 제작 임시 모델', 'In-house temporary model')}">${L('임시 모델', 'Temp model')}</i>` : '';
    return `<button type="button" class="eq-card${selected ? ' sel' : ''}" data-item="${it.id}" style="--rc:${r.color}">
      <span class="eq-name">${esc(itemName(it))}</span>
      <span class="eq-meta"><i class="rar">${rarityName(it.rarity)}</i><i>${slotName(it.slot)}</i><i>${L('방어', 'DEF')} ${it.defense}</i>${status}${temp}</span>${it.ability ? `<span class="eq-ab">★ ${itemAbilityText(it)}</span>` : ''}${extra}</button>`;
  }

  // ── 장비 상점

  private renderShop(): void {
    const chips: (SlotId | 'all')[] = ['all', ...SLOTS];
    $('shop-filter').innerHTML = chips.map((s) => `<button type="button" class="chip" data-slot="${s}" aria-pressed="${s === this.shopSlot}">${s === 'all' ? L('전체', 'All') : slotName(s)}</button>`).join('');
    for (const b of $('shop-filter').querySelectorAll<HTMLButtonElement>('.chip')) b.onclick = () => this.setShopFilter(b.dataset.slot as SlotId | 'all');
    const list = SHOP_ITEMS.filter((i) => this.shopSlot === 'all' || i.slot === this.shopSlot);
    $('shop-list').innerHTML = list.map((it) => this.card(it, `<span class="eq-price">${this.profile.owns(it.id) ? '—' : `${fmt(it.price)} CR`}</span>`, it.id === this.shopSel)).join('');
    for (const b of $('shop-list').querySelectorAll<HTMLButtonElement>('.eq-card')) b.onclick = () => this.selectShop(b.dataset.item!);
    this.renderShopDetail();
  }

  /** 부위 필터 변경: 고른 장비가 새 필터에 없으면 선택 · 미리보기 · 상세를 함께 해제 (화면 · 3D 가 항상 같은 상태) */
  setShopFilter(slot: SlotId | 'all'): void {
    this.shopSlot = slot;
    const sel = this.shopSel ? ITEM_BY_ID[this.shopSel] : null;
    if (sel && slot !== 'all' && sel.slot !== slot) this.clearPreview();
    this.render();
  }

  /** 상점에서 고른 장비 (테스트) */
  get shopSelection(): string | null { return this.shopSel; }

  private selectShop(id: string): void {
    this.shopSel = this.shopSel === id ? null : id;
    // 착용 미리보기: 실제 장비 · 방어력은 바뀌지 않음
    const it = this.shopSel ? ITEM_BY_ID[this.shopSel] : null;
    this.preview(it && !this.profile.isEquipped(it.id) ? { [it.slot]: it.id } : null);
    this.render();
    if (it) revealIn($('shop-detail'));
  }

  private clearPreview(): void {
    if (this.shopSel) { this.shopSel = null; this.preview(null); }
  }

  private renderShopDetail(): void {
    const box = $('shop-detail');
    const it = this.shopSel ? ITEM_BY_ID[this.shopSel] : null;
    if (!it) { box.innerHTML = `<p class="eq-hint">${L('장비를 고르면 캐릭터가 미리 입어 봅니다.', 'Select an item to try it on.')}</p>`; return; }
    const owned = this.profile.owns(it.id), eq = this.profile.isEquipped(it.id);
    const lack = it.price - this.profile.credits;
    const buy = owned
      ? (eq ? `<button type="button" class="btn" disabled>${L('착용 중', 'Equipped')}</button>` : `<button type="button" class="btn" data-act="equip">${L('착용', 'Equip')}</button>`)
      : `<button type="button" class="btn" data-act="buy" ${lack > 0 ? 'disabled' : ''}>${L('구매', 'Buy')} · ${fmt(it.price)} CR</button>`;
    box.innerHTML = `<div class="eq-detail-in" style="--rc:${RARITY[it.rarity].color}">
      <p class="eq-dname">${esc(itemName(it))} <i class="rar">${rarityName(it.rarity)}</i></p>
      <p class="eq-dmeta">${slotName(it.slot)} · ${L('방어력', 'Defense')} ${it.defense} · ${L('가격', 'Price')} ${fmt(it.price)} CR · ${owned ? L('보유 중', 'Owned') : L('미보유', 'Not owned')}${eq ? ' · ' + L('착용 중', 'Equipped') : ''}</p>
      <p class="eq-dab">${it.ability ? `${L('고유 능력', 'Unique ability')}: <b>${itemAbilityText(it)}</b>` : L('고유 능력 없음 (희귀 등급부터)', 'No unique ability (Rare and above)')}</p>
      ${it.art !== 'mesh' ? `<p class="eq-dnote">${L('외형: 자체 제작 임시 3D 모델 (추후 교체 예정)', 'Look: in-house temporary 3D model (to be replaced)')}</p>` : ''}
      ${!owned && lack > 0 ? `<p class="eq-dwarn">${L(`크레딧이 ${fmt(lack)} 부족합니다`, `${fmt(lack)} more credits needed`)}</p>` : ''}
      <div class="eq-actions">${buy}<button type="button" class="btn btn-ghost" data-act="clear">${L('미리보기 해제', 'Clear preview')}</button></div>
      <p class="eq-msg" id="shop-msg" role="status"></p></div>`;
    const act = (a: string) => box.querySelector<HTMLButtonElement>(`[data-act="${a}"]`);
    act('clear')!.onclick = () => { this.clearPreview(); this.render(); };
    const b = act('buy');
    if (b) b.onclick = () => this.buy(it, b);
    const e = act('equip');
    if (e) e.onclick = () => { this.preview(null); void this.profile.run(() => this.profile.equip(it.id)); };
  }

  private async buy(it: ItemDef, btn: HTMLButtonElement): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    btn.disabled = true;
    try {
      const known = this.profile.hasCollected(it.id);
      const r = await this.profile.run(() => this.profile.buy(it.id));
      if (r.ok && !known) this.discover(it);
      const msg = r.ok ? L(`${itemName(it)} 구매 완료 — 보관함에 추가되었습니다`, `Purchased ${itemName(it)} — added to your inventory`)
        : r.reason === 'credits' ? L('크레딧이 부족합니다', 'Not enough credits')
        : r.reason === 'owned' ? L('이미 보유한 장비입니다', 'Already owned')
        : r.reason === 'save' ? L('저장에 실패해 구매를 취소했습니다', 'Save failed — purchase cancelled') : L('구매할 수 없는 장비입니다', 'Not for sale');
      this.render();
      const m = document.getElementById('shop-msg');
      if (m) { m.textContent = msg; m.classList.toggle('ok', r.ok); }
    } finally {
      this.busy = false;
    }
  }

  // ── 장비 관리

  private renderGear(): void {
    $('gear-slots').innerHTML = SLOTS.map((s) => {
      const id = this.profile.equippedIn(s);
      const it = id ? ITEM_BY_ID[id] : null;
      return `<button type="button" class="eq-slot" data-slot="${s}" aria-pressed="${s === this.gearSlot}" style="--rc:${it ? RARITY[it.rarity].color : '#3a3d40'}">
        <b>${slotName(s)}</b><span>${it ? esc(itemName(it)) : L('없음', 'Empty')}</span><i>${it ? `${L('방어', 'DEF')} ${it.defense}` : '—'}</i>${it?.ability ? `<em>★ ${itemAbilityText(it)}</em>` : ''}</button>`;
    }).join('');
    for (const b of $('gear-slots').querySelectorAll<HTMLButtonElement>('.eq-slot')) b.onclick = () => { this.gearSlot = b.dataset.slot as SlotId; this.renderGear(); };
    $('gear-slot-h').textContent = L(`${slotName(this.gearSlot)} — 보유 장비`, `${slotName(this.gearSlot)} — owned`);
    const owned = ITEMS.filter((i) => i.slot === this.gearSlot && this.profile.owns(i.id));
    const cur = this.profile.equippedIn(this.gearSlot);
    const none = `<button type="button" class="eq-card none${cur === null ? ' sel' : ''}" data-item=""><span class="eq-name">${L('착용 안 함', 'Nothing')}</span><span class="eq-meta"><i>${L('기본 외형', 'Default look')}</i>${cur === null ? `<i class="st eq">${L('착용 중', 'Equipped')}</i>` : ''}</span></button>`;
    $('gear-list').innerHTML = none + owned.map((it) => this.card(it, '', it.id === cur)).join('') +
      (owned.length === 0 ? `<p class="eq-hint">${L('이 부위의 보유 장비가 없습니다. 상점이나 보급 상자에서 얻을 수 있습니다.', 'No gear for this slot yet. Get some from the shop or supply crate.')}</p>` : '');
    for (const b of $('gear-list').querySelectorAll<HTMLButtonElement>('.eq-card')) {
      b.onclick = () => {
        if (this.busy) return;
        this.busy = true;
        // 착용: 이전 장비 해제 → 새 장비 착용 → 저장 → (변경 알림으로) 3D 외형 · 방어력 · 화면 갱신
        const id = b.dataset.item!, slot = this.gearSlot;
        void this.profile.run(() => (id ? this.profile.equip(id) : this.profile.unequip(slot))).finally(() => { this.busy = false; });
      };
    }
  }

  // ── 특수 보급 상자

  private renderCrate(): void {
    const p = this.profile;
    $('crate-price').innerHTML = `${L('1회', '1 pull')} <b>${fmt(CRATE.price)} CR</b> · ${L('보유', 'You have')} ${fmt(p.credits)} CR`;
    $('crate-odds').innerHTML = (['epic', 'legendary'] as const).map((r) => `<li style="--rc:${RARITY[r].color}"><b>${rarityName(r)}</b> ${(CRATE.odds[r] * 100).toFixed(0)}% · ${L('중복 시', 'duplicate')} +${fmt(CRATE.refund[r])} CR</li>`).join('');
    const left = CRATE.pity - p.pity;
    $('crate-pity').innerHTML = left <= 0
      ? `<b>${L('다음 상자는 전설 확정!', 'Next crate is a guaranteed Legendary!')}</b>`
      : L(`전설 미획득 <b>${p.pity}</b> / ${CRATE.pity}회 — ${left}회 더 실패하면 그다음은 전설 확정`, `No Legendary for <b>${p.pity}</b> / ${CRATE.pity} — after ${left} more misses the next is guaranteed`);
    $('crate-note').textContent = L('실제 결제 없음 · 게임에서 번 크레딧 또는 보스 처치로 얻은 보급품 조각으로만 열 수 있습니다. 두 방법 모두 같은 확률 · 같은 천장이며, 결과는 연출 전에 먼저 저장됩니다.', 'No real money — opened only with earned credits or supply fragments from bosses. Both use the same odds and pity; results are saved before the reveal.');
    const btn = $('btn-crate') as HTMLButtonElement;
    btn.disabled = this.busy || p.credits < CRATE.price;
    btn.textContent = p.credits < CRATE.price ? L(`크레딧 부족 (${fmt(CRATE.price - p.credits)})`, `Need ${fmt(CRATE.price - p.credits)} more`) : L(`${fmt(CRATE.price)} CR 로 열기`, `Open · ${fmt(CRATE.price)} CR`);
    const fb = $('btn-crate-frag') as HTMLButtonElement;
    const fl = CRATE.fragments - p.fragments;
    fb.disabled = this.busy || fl > 0;
    fb.textContent = fl > 0 ? L(`조각 부족 (${p.fragments} / ${CRATE.fragments})`, `Fragments ${p.fragments} / ${CRATE.fragments}`) : L(`조각 ${CRATE.fragments}개로 열기`, `Open · ${CRATE.fragments} fragments`);
    $('crate-frag').innerHTML = L(`보급품 조각: <b>${p.fragments} / ${CRATE.fragments}</b> — 보스 1마리 처치마다 1개 (강화 보스 2개)`, `Supply fragments: <b>${p.fragments} / ${CRATE.fragments}</b> — 1 per boss kill (2 for empowered bosses)`);
    const pool = [...CRATE_POOL.legendary, ...CRATE_POOL.epic];
    $('crate-pool').innerHTML = pool.map((it) => this.card(it)).join('');
    for (const b of $('crate-pool').querySelectorAll<HTMLButtonElement>('.eq-card')) b.onclick = () => { const id = b.dataset.item!; if (this.profile.owns(id)) void this.profile.run(() => this.profile.equip(id)); };
  }

  private async openCrate(pay: CratePay): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    ($('btn-crate') as HTMLButtonElement).disabled = true;
    ($('btn-crate-frag') as HTMLButtonElement).disabled = true;
    // 결과 확정 + 저장이 먼저 (앱이 꺼져도 결과 유지), 연출은 그다음. 차감 · 지급 · 천장이 한 번에 저장됨 (다른 탭과 차례로)
    let r: Awaited<ReturnType<Profile['openCrate']>>;
    const known = new Set(this.profile.data.collected);
    try { r = await this.profile.run(() => this.profile.openCrate(Math.random, pay)); }
    catch { r = { ok: false, reason: 'save' }; }
    const box = $('crate-result');
    if (!r.ok) {
      this.busy = false;
      box.hidden = false;
      box.className = 'crate-result';
      box.textContent = r.reason === 'credits' ? L('크레딧이 부족합니다', 'Not enough credits') : r.reason === 'fragments' ? L('보급품 조각이 부족합니다', 'Not enough fragments') : L('저장에 실패해 상자를 열지 않았습니다 (크레딧 그대로)', 'Save failed — crate not opened (credits kept)');
      this.render();
      return;
    }
    this.lastRoll = r.roll;
    this.lastRollNew = !known.has(r.roll.item.id);
    box.hidden = false;
    box.className = 'crate-result opening';
    box.innerHTML = `<div class="crate-spin">${L('보급 상자 개봉 중…', 'Opening supply crate…')}</div>`;
    window.clearTimeout(this.revealTimer);
    this.revealTimer = window.setTimeout(() => this.reveal(), 900);
  }

  private reveal(): void {
    const roll = this.lastRoll;
    this.busy = false;
    if (!roll) return;
    const it = roll.item, r = RARITY[it.rarity];
    const box = $('crate-result');
    box.className = `crate-result shown ${roll.rarity}`;
    box.style.setProperty('--rc', r.color);
    const dup = roll.duplicate
      ? `<p class="cr-dup">${L(`이미 보유 — ${fmt(roll.refund)} 크레딧 환급`, `Duplicate — refunded ${fmt(roll.refund)} credits`)}</p>`
      : `<p class="cr-new">NEW · ${L('보관함에 추가', 'Added to inventory')}</p>`;
    box.innerHTML = `<p class="cr-kick">${rarityName(roll.rarity)}${roll.pityHit ? ' · ' + L('천장 확정', 'Pity') : ''}</p>
      <p class="cr-name">${esc(itemName(it))}</p>
      <p class="cr-meta">${slotName(it.slot)} · ${L('방어력', 'Defense')} ${it.defense}${it.ability ? ` · ★ ${itemAbilityText(it)}` : ''}</p>${dup}
      <div class="eq-actions">${!roll.duplicate && !this.profile.isEquipped(it.id) ? `<button type="button" class="btn" data-act="equip">${L('바로 착용', 'Equip now')}</button>` : ''}</div>`;
    const e = box.querySelector<HTMLButtonElement>('[data-act="equip"]');
    if (e) e.onclick = () => { e.remove(); void this.profile.run(() => this.profile.equip(it.id)); };
    this.render();
    revealIn(box);
    if (this.lastRollNew) this.discover(it);
  }
  private lastRollNew = false;

  // ── 장비 도감

  /** 처음 얻은 장비 알림 (이미 기록된 장비면 부르지 않음) */
  discover(it: ItemDef): void {
    const el = $('discover');
    el.style.setProperty('--rc', RARITY[it.rarity].color);
    el.className = `discover ${it.rarity}`;
    $('discover-name').textContent = itemName(it);
    $('discover-meta').textContent = `${rarityName(it.rarity)} · ${slotName(it.slot)}`;
    el.hidden = false;
    window.clearTimeout(this.discoverTimer);
    this.discoverTimer = window.setTimeout(() => { el.hidden = true; }, 3200);
    this.discovered++;
  }
  /** 신규 발견 알림 횟수 (테스트) */
  discovered = 0;

  /** 도감에서 고른 장비 (테스트) */
  get codexSelection(): string | null { return this.codexSel; }

  private clearCodex(): void {
    if (this.codexSel) { this.codexSel = null; this.preview(null); }
  }

  /** 도감 선택: 수집한 장비만 캐릭터에 임시 착용 (실제 착용 · 능력치 변화 없음). 미수집은 잠금 정보만 */
  selectCodex(id: string | null): void {
    this.codexSel = id && this.codexSel !== id ? id : null;
    const it = this.codexSel ? ITEM_BY_ID[this.codexSel] : null;
    this.preview(it && this.profile.hasCollected(it.id) ? { [it.slot]: it.id } : null);
    // 헬멧 · 조끼 · 배낭: 앞뒤를 바로 볼 수 있게 (배낭은 뒤에서 시작)
    if (it && this.profile.hasCollected(it.id)) this.stageYaw = it.slot === 'back' ? Math.PI : 0;
    this.render();
    if (it) revealIn($('codex-detail'));
  }

  setCodexFilter(slot: SlotId | 'all'): void {
    this.codexSlot = slot;
    const sel = this.codexSel ? ITEM_BY_ID[this.codexSel] : null;
    if (sel && slot !== 'all' && sel.slot !== slot) this.clearCodex();
    this.render();
  }

  private renderCodex(): void {
    const p = this.profile;
    const st = codexStats(p.data.collected);
    const bar = (label: string, c: CodexCount, color = 'var(--gold)') =>
      `<div class="cx-row"><span>${label}</span><i style="--p:${pctOf(c)}%;--c:${color}"></i><b>${c.got}/${c.total}</b></div>`;
    $('codex-sum').innerHTML =
      `<div class="cx-total"><b>${st.pct.toFixed(1)}%</b><span>${L(`수집 ${st.got} / 전체 ${st.total} · 미획득 ${st.missing.length}`, `Collected ${st.got} / ${st.total} · ${st.missing.length} missing`)}</span></div>` +
      `<div class="cx-bars"><div>${SLOTS.map((s) => bar(slotName(s), st.bySlot[s])).join('')}</div>` +
      `<div>${(['common', 'uncommon', 'rare', 'epic', 'legendary'] as const).map((r) => bar(rarityName(r), st.byRarity[r], RARITY[r].color)).join('')}</div></div>`;
    const chips: (SlotId | 'all')[] = ['all', ...SLOTS];
    $('codex-filter').innerHTML = chips.map((s) => `<button type="button" class="chip" data-slot="${s}" aria-pressed="${s === this.codexSlot}">${s === 'all' ? L('전체', 'All') : slotName(s)}</button>`).join('');
    for (const b of $('codex-filter').querySelectorAll<HTMLButtonElement>('.chip')) b.onclick = () => this.setCodexFilter(b.dataset.slot as SlotId | 'all');
    const list = ITEMS.filter((i) => this.codexSlot === 'all' || i.slot === this.codexSlot);
    $('codex-list').innerHTML = list.map((it) => {
      if (p.hasCollected(it.id)) return this.card(it, '', it.id === this.codexSel);
      const r = RARITY[it.rarity];
      const rare = it.rarity === 'epic' || it.rarity === 'legendary';
      return `<button type="button" class="eq-card locked${rare ? ' rare' : ''}${it.id === this.codexSel ? ' sel' : ''}" data-item="${it.id}" style="--rc:${r.color}">
        <span class="eq-name"><i class="lock" aria-hidden="true">🔒</i> ${L('미획득 장비', 'Undiscovered')}</span>
        <span class="eq-meta"><i class="rar">${rarityName(it.rarity)}</i><i>${slotName(it.slot)}</i><i>${acquireKind(it) === 'shop' ? L('상점', 'Shop') : L('보급 상자', 'Crate')}</i></span></button>`;
    }).join('');
    for (const b of $('codex-list').querySelectorAll<HTMLButtonElement>('.eq-card')) b.onclick = () => this.selectCodex(b.dataset.item!);
    this.renderCodexDetail();
  }

  private renderCodexDetail(): void {
    const box = $('codex-detail');
    const it = this.codexSel ? ITEM_BY_ID[this.codexSel] : null;
    if (!it) { box.innerHTML = `<p class="eq-hint">${L('수집한 장비를 고르면 캐릭터가 임시로 착용합니다. 드래그하여 앞뒤를 확인하세요. (실제 착용 · 능력치는 바뀌지 않음)', 'Pick a collected item to try it on. Drag to see front and back. (Your real gear and stats do not change.)')}</p>`; return; }
    const got = this.profile.hasCollected(it.id);
    const r = RARITY[it.rarity];
    const views = `<button type="button" class="btn btn-ghost" data-view="front">${L('앞', 'Front')}</button><button type="button" class="btn btn-ghost" data-view="back">${L('뒤', 'Back')}</button><button type="button" class="btn btn-ghost" data-view="side">${L('옆', 'Side')}</button>`;
    box.innerHTML = got
      ? `<div class="eq-detail-in" style="--rc:${r.color}">
        <p class="eq-dname">${esc(itemName(it))} <i class="rar">${rarityName(it.rarity)}</i></p>
        <p class="eq-dmeta">${slotName(it.slot)} · ${L('방어력', 'Defense')} ${it.defense} · ${this.profile.owns(it.id) ? (this.profile.isEquipped(it.id) ? L('착용 중', 'Equipped') : L('보유', 'Owned')) : L('수집 기록', 'Recorded')}</p>
        <p class="eq-dab">${it.ability ? `${L('고유 능력', 'Unique ability')}: <b>${itemAbilityText(it)}</b>` : L('고유 능력 없음', 'No unique ability')}</p>
        <p class="eq-dmeta">${L('획득 방법', 'How to get')}: ${acquireText(it)}</p>
        ${it.art !== 'mesh' ? `<p class="eq-dnote">${L('외형: 자체 제작 임시 3D 모델 (추후 교체 예정)', 'Look: in-house temporary 3D model (to be replaced)')}</p>` : ''}
        <p class="eq-dnote cx-pv">${L('미리보기 중 — 실제 착용 · 능력치는 바뀌지 않습니다', 'Previewing — your real gear and stats are unchanged')}</p>
        <div class="eq-actions">${views}<button type="button" class="btn btn-ghost" data-act="clear">${L('미리보기 종료', 'End preview')}</button></div></div>`
      : `<div class="eq-detail-in locked" style="--rc:${r.color}">
        <p class="eq-dname">🔒 ${L('미획득 장비', 'Undiscovered gear')} <i class="rar">${rarityName(it.rarity)}</i></p>
        <p class="eq-dmeta">${L('부위', 'Slot')}: ${slotName(it.slot)} · ${L('등급', 'Rarity')}: ${rarityName(it.rarity)}</p>
        <p class="eq-dmeta">${L('획득 방법', 'How to get')}: ${acquireText(it)}</p>
        <p class="eq-dnote">${L('획득하면 이름 · 능력 · 3D 외형을 볼 수 있습니다.', 'Get it to reveal its name, ability and 3D look.')}</p></div>`;
    const yaw: Record<string, number> = { front: 0, back: Math.PI, side: Math.PI / 2 };
    for (const b of box.querySelectorAll<HTMLButtonElement>('[data-view]')) b.onclick = () => { this.stageYaw = yaw[b.dataset.view!]; };
    const c = box.querySelector<HTMLButtonElement>('[data-act="clear"]');
    if (c) c.onclick = () => { this.clearCodex(); this.render(); };
  }
}
