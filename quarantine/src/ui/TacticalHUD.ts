/**
 * 전술 보급품 HUD: 슬롯 2칸 (종류 · 수량 · 키) + 보호막 남은 시간.
 * - PC: 화면 아래 가운데 경험치 막대 위 (Q · E 키, 클릭해도 사용)
 * - 터치: 왼쪽 이동 조이스틱 위에 큰 버튼 2개 (기존 무기 · 재장전 · 근접 · 일시정지 버튼과 겹치지 않는 자리)
 * 바뀐 값만 DOM 갱신.
 */
import { TACTICAL, type TacticalId } from '../meta/Tactical';
import { L, onLangChange } from './i18n';
import { tacticalIcon } from './Icons';

export class TacticalHUD {
  onUse: ((slot: 0 | 1) => void) | null = null;
  private readonly pc: HTMLElement;
  private readonly touch: HTMLElement;
  private readonly shield: HTMLElement;
  private key = '';

  constructor(hudParent: HTMLElement, touchParent: HTMLElement | null) {
    this.pc = document.createElement('div');
    this.pc.className = 'tac-hud';
    this.pc.id = 'tac-hud';
    this.pc.innerHTML = [0, 1].map((i) => `<button type="button" class="tac-slot" data-slot="${i}"><kbd>${i ? 'E' : 'Q'}</kbd><span class="ic"></span><span class="n"></span><b class="c"></b></button>`).join('') + '<span class="tac-shield" hidden></span>';
    hudParent.appendChild(this.pc);
    this.shield = this.pc.querySelector('.tac-shield') as HTMLElement;
    this.touch = document.createElement('div');
    this.touch.className = 'tc-tac';
    this.touch.innerHTML = [0, 1].map((i) => `<button type="button" class="tc-btn tc-tac-btn" data-slot="${i}"><span class="ic"></span><span class="n"></span><b class="c"></b></button>`).join('');
    (touchParent ?? hudParent).appendChild(this.touch);
    for (const b of [...this.pc.querySelectorAll<HTMLButtonElement>('.tac-slot'), ...this.touch.querySelectorAll<HTMLButtonElement>('.tc-tac-btn')]) {
      const slot = Number(b.dataset.slot) as 0 | 1;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); b.classList.add('down'); this.onUse?.(slot); });
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, () => b.classList.remove('down'));
    }
    onLangChange(() => { this.key = ''; });
  }

  /** 표시 갱신 (slots · 수량 · 보호막 남은 시간) */
  update(slots: readonly TacticalId[], counts: Readonly<Record<TacticalId, number>>, shieldTime: number, visible: boolean): void {
    const k = `${visible}|${slots.join(',')}|${slots.map((s) => counts[s]).join(',')}|${Math.ceil(shieldTime * 10)}`;
    if (k === this.key) return;
    this.key = k;
    this.pc.hidden = !visible;
    this.touch.hidden = !visible;
    if (!visible) return;
    const fill = (root: HTMLElement, sel: string) => root.querySelectorAll<HTMLElement>(sel).forEach((b, i) => {
      const id = slots[i];
      const d = TACTICAL[id];
      (b.querySelector('.n') as HTMLElement).textContent = L(d.short, d.shortEn);
      (b.querySelector('.c') as HTMLElement).textContent = `×${counts[id]}`;
      b.style.setProperty('--tac', d.color);
      b.classList.toggle('empty', counts[id] <= 0);
      if (b.dataset.id !== id) (b.querySelector('.ic') as HTMLElement).innerHTML = tacticalIcon(id);
      b.dataset.id = id;
      b.title = `${L(d.name, d.nameEn)} — ${L(d.desc, d.descEn)}`;
    });
    fill(this.pc, '.tac-slot');
    fill(this.touch, '.tc-tac-btn');
    this.shield.hidden = shieldTime <= 0;
    if (shieldTime > 0) this.shield.textContent = L(`보호막 ${shieldTime.toFixed(1)}초`, `Shield ${shieldTime.toFixed(1)}s`);
    this.touch.classList.toggle('shielded', shieldTime > 0);
  }
}
