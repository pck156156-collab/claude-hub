/**
 * 메인 메뉴 '업적' 탭 (이름 · 조건 · 달성 여부 · 보상 · 진행도, 달성하면 훈장으로) +
 * '출격 계약' 탭 아래 전술 보급품 2종 선택.
 * 값은 Profile 에서 읽고, 바뀌면 다시 그린다.
 */
import { ACHIEVEMENTS } from '../meta/Achievements';
import { TACTICAL, TACTICAL_DROP, TACTICAL_IDS, type TacticalId } from '../meta/Tactical';
import type { Profile } from '../meta/Profile';
import { L, onLangChange } from './i18n';
import { medalIcon, tacticalIcon } from './Icons';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');

export class AchievementUI {
  /** 구매 확인 대기 중인 유료 전술 보급품 */
  private armed: TacticalId | null = null;
  constructor(private readonly profile: Profile) {
    profile.onChange(() => this.render());
    onLangChange(() => this.render());
    this.render();
  }

  render(): void {
    const d = this.profile.data;
    const rec = d.bossRecord;
    const done = ACHIEVEMENTS.filter((a) => d.achievements[a.id]).length;
    $('ach-intro').innerHTML = L(
      `보스 전투로 얻는 훈장입니다. 달성하면 보상을 <b>한 번</b> 받습니다. 달성 <b>${done} / ${ACHIEVEMENTS.length}</b>`,
      `Medals earned in boss fights. Each reward is paid <b>once</b>. Earned <b>${done} / ${ACHIEVEMENTS.length}</b>`);
    $('ach-list').innerHTML = ACHIEVEMENTS.map((a) => {
      const st = d.achievements[a.id];
      const [cur, goal] = a.progress(rec);
      const pct = Math.round((Math.min(cur, goal) / goal) * 100);
      const rw = a.reward.kind === 'credits' ? `+${fmt(a.reward.amount)} CR` : '';
      return `<div class="ach-card${st ? ' got' : ''}" data-id="${a.id}">
        <span class="ach-medal" aria-hidden="true">${medalIcon(a.id, !!st)}</span>
        <span class="ach-name">${a.name}</span>
        <span class="ach-cond">${L(a.cond, a.condEn)}</span>
        <span class="ach-prog"><i style="width:${st ? 100 : pct}%"></i></span>
        <span class="ach-meta"><b>${rw}</b> ${st ? `<em>${L('달성 · 보상 받음', 'Earned · reward claimed')}</em>` : `<em>${L('진행', 'Progress')} ${Math.min(cur, goal)} / ${goal}</em>`}</span>
      </div>`;
    }).join('');
    $('ach-stats').innerHTML = L(
      `보스 처치 <b>${rec.kills}</b> (BRUTE ${rec.byType.brute} · REAPER ${rec.byType.reaper} · PLAGUE ${rec.byType.plague}) · 2페이즈 처치 ${rec.phase2Kills} · 무피격 ${rec.noHitKills} · 하드코어 ${rec.hardcoreKills} · 최단 ${rec.fastest > 0 ? `${rec.fastest}초` : '—'}`,
      `Boss kills <b>${rec.kills}</b> (BRUTE ${rec.byType.brute} · REAPER ${rec.byType.reaper} · PLAGUE ${rec.byType.plague}) · phase-2 kills ${rec.phase2Kills} · no-hit ${rec.noHitKills} · hardcore ${rec.hardcoreKills} · fastest ${rec.fastest > 0 ? `${rec.fastest}s` : '—'}`);

    // 전술 보급품 선택 (서로 다른 2종. 누르면 가장 먼저 고른 것과 바꿈)
    const sel = d.tactical;
    $('tac-intro').innerHTML = L(
      `판 안에서만 쓰는 소모품입니다 (영구 장비 · 보급 상자와 별개, 판이 끝나면 사라짐). 드론 · 센트리건 · RPG 는 크레딧으로 한 번 사면 계속 고를 수 있습니다. 2종을 골라 출격하면 각 ${TACTICAL_DROP.startCount}개로 시작하고, 처치 · 엘리트 · 웨이브 완료 · 보급품으로 더 얻습니다. PC <b>Q · E</b> / 터치 왼쪽 버튼.`,
      `Consumables for one run only (separate from permanent gear and crates; gone when the run ends). Drone, sentry and RPG are bought once with credits, then always available. Pick 2: you start with ${TACTICAL_DROP.startCount} each and find more from kills, elites, cleared waves and supplies. PC <b>Q · E</b> / touch buttons on the left.`);
    const owned = d.tacticalOwned;
    $('tac-pick').innerHTML = TACTICAL_IDS.map((id) => {
      const t = TACTICAL[id];
      const i = sel.indexOf(id);
      const locked = (t.price ?? 0) > 0 && !owned.includes(id);
      const armed = locked && this.armed === id;
      const lack = locked && d.credits < (t.price ?? 0);
      const tag = locked
        ? `<span class="tac-buy${lack ? ' lack' : ''}">${armed ? L(`한 번 더 누르면 구매 · ${fmt(t.price ?? 0)} CR`, `Tap again to buy · ${fmt(t.price ?? 0)} CR`) : lack ? L(`🔒 ${fmt(t.price ?? 0)} CR · 크레딧 부족`, `🔒 ${fmt(t.price ?? 0)} CR · not enough credits`) : L(`🔒 상점 구매 ${fmt(t.price ?? 0)} CR`, `🔒 Buy ${fmt(t.price ?? 0)} CR`)}</span>`
        : (t.price ?? 0) > 0 ? `<span class="tac-m">${L('구매함', 'Owned')} · ${L('최대', 'Max')} ${t.max}</span>` : `<span class="tac-m">${L('최대', 'Max')} ${t.max}</span>`;
      return `<button type="button" class="tac-card${i >= 0 ? ' on' : ''}${locked ? ' locked' : ''}${armed ? ' armed' : ''}" data-id="${id}" aria-pressed="${i >= 0}" style="--tac:${t.color}">
        <span class="tac-n">${tacticalIcon(id)}${L(t.name, t.nameEn)}</span>${i >= 0 ? `<i class="tac-k">${i ? 'E' : 'Q'}</i>` : ''}
        <span class="tac-d">${L(t.desc, t.descEn)}</span>${tag}</button>`;
    }).join('');
    for (const b of $('tac-pick').querySelectorAll<HTMLButtonElement>('.tac-card')) {
      b.onclick = () => {
        const id = b.dataset.id as TacticalId;
        const cur = this.profile.data.tactical;
        if (!this.profile.ownsTactical(id)) {
          // 유료: 첫 번째 누름 = 확인 표시, 두 번째 = 구매 (산 뒤 바로 두 번째 칸에 넣음)
          if ((TACTICAL[id].price ?? 0) > this.profile.data.credits) { this.armed = null; this.render(); return; }
          if (this.armed !== id) { this.armed = id; this.render(); return; }
          this.armed = null;
          void this.profile.run(() => {
            const r = this.profile.buyTactical(id);
            if (r.ok) this.profile.setTactical([cur[1], id]);
            return r.ok;
          });
          return;
        }
        this.armed = null;
        if (cur.includes(id)) { this.render(); return; }
        // 새로 고른 것은 두 번째 칸(E), 원래 두 번째는 첫 칸(Q)으로
        void this.profile.run(() => this.profile.setTactical([cur[1], id]));
      };
    }
  }
}
