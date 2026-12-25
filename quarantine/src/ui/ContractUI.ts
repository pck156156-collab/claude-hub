/**
 * 메인 메뉴 '출격 계약' 탭 + 출격 준비 화면의 선택한 계약 한 줄.
 * 계약 선택은 Profile 에 저장 (다음 실행에도 유지). 지금 모드에서 달성할 수 없는 계약은 고를 수 없다.
 */
import { CONTRACTS, CONTRACT_BY_ID, contractAvailable, contractGoal, contractName, contractRule, type ContractModeInfo } from '../meta/Contracts';
import type { Profile } from '../meta/Profile';
import { L, onLangChange } from './i18n';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const DIFF = (d: number) => [L('쉬움', 'Easy'), L('보통', 'Normal'), L('어려움', 'Hard')][d - 1];

export class ContractUI {
  /** '변경' 버튼 → 계약 탭으로 */
  onOpen: (() => void) | null = null;

  constructor(private readonly profile: Profile, private readonly mode: () => { info: ContractModeInfo; name: string }) {
    profile.onChange(() => this.render());
    onLangChange(() => this.render());
    $('play-contract').addEventListener('click', () => this.onOpen?.());
    this.render();
  }

  /** 고른 계약 (지금 모드에서 달성 불가면 null 로 취급) */
  get active(): string | null {
    const id = this.profile.contract;
    const c = id ? CONTRACT_BY_ID[id] : undefined;
    return c && contractAvailable(c, this.mode().info) ? c.id : null;
  }

  render(): void {
    $('wallet-fragments').textContent = String(this.profile.fragments);
    const { info, name } = this.mode();
    const sel = this.profile.contract;
    $('ct-intro').innerHTML = L(
      `출격 전에 계약을 하나 고르면 그 판의 특별 목표가 됩니다. 달성하면 판 정산 때 <b>계약 보상</b>을 한 번 더 받습니다 (달성 뒤 쓰러져도 지급). 계약 없이 출격해도 됩니다. 지금 모드: <b>${esc(name)}</b>`,
      `Pick one contract before deploying as a bonus goal for that run. Complete it to earn the <b>contract reward</b> at settlement (paid even if you die afterwards). Deploying without one is fine. Current mode: <b>${esc(name)}</b>`);
    const none = `<button type="button" class="ct-card none" data-id="" aria-pressed="${sel === null}">
      <span class="ct-name">${L('계약 없이 출격', 'No contract')}</span><span class="ct-goal">${L('일반 보상만 받습니다', 'Base rewards only')}</span>${sel === null ? `<i class="ct-sel">${L('선택됨', 'Selected')}</i>` : ''}</button>`;
    $('ct-list').innerHTML = none + CONTRACTS.map((c) => {
      const ok = contractAvailable(c, info);
      const on = sel === c.id;
      const times = this.profile.data.contracts[c.id] ?? 0;
      return `<button type="button" class="ct-card d${c.difficulty}${on ? ' on' : ''}" data-id="${c.id}" aria-pressed="${on}" ${ok ? '' : 'disabled'}>
        <span class="ct-name">${esc(contractName(c))}</span>
        <span class="ct-goal">${contractGoal(c)}</span>
        <span class="ct-rule">${contractRule(c)}</span>
        <span class="ct-meta"><i class="ct-rw">+${fmt(c.reward)} CR</i><i class="ct-df">${L('난이도', 'Difficulty')} ${'●'.repeat(c.difficulty)}${'○'.repeat(3 - c.difficulty)} ${DIFF(c.difficulty)}</i>${times > 0 ? `<i>${L(`완료 ${times}회`, `Done ×${times}`)}</i>` : ''}</span>
        ${on ? `<i class="ct-sel">${L('선택됨', 'Selected')}</i>` : ''}${ok ? '' : `<i class="ct-na">${L('이 모드에서는 달성 불가', 'Not possible in this mode')}</i>`}</button>`;
    }).join('');
    for (const b of $('ct-list').querySelectorAll<HTMLButtonElement>('.ct-card')) {
      b.onclick = () => { if (!b.disabled) void this.profile.run(() => this.profile.selectContract(b.dataset.id || null)); };
    }
    // 출격 준비 화면의 한 줄
    const a = this.active;
    const c = a ? CONTRACT_BY_ID[a] : null;
    const pc = $('play-contract');
    pc.classList.toggle('on', !!c);
    pc.innerHTML = c
      ? `${L('출격 계약', 'Contract')} <b>${esc(contractName(c))}</b> · ${contractGoal(c)} · <em>+${fmt(c.reward)} CR</em> <u>${L('변경', 'Change')}</u>`
      : `${L('출격 계약 없음', 'No contract')}${sel ? ` <small>(${L('고른 계약은 이 모드에서 달성 불가', 'selected one not possible in this mode')})</small>` : ''} <u>${L('계약 고르기', 'Pick one')}</u>`;
  }
}
