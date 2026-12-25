/**
 * 선택적 탈출 화면 (3차). 표시 · 버튼만 담당하고, 판단 · 정산은 Game 이 한다.
 * - 버튼은 크게(최소 72px) · 간격을 넓게 두어 모바일에서 잘못 누르지 않게 한다.
 * - 화면이 뜬 직후 0.6초는 버튼을 막는다 (전투 중 연타 · 사격 터치가 그대로 눌리는 사고 방지).
 * - 한 번 누르면 다시 눌리지 않는다 (같은 선택이 두 번 처리되지 않음).
 */
import { L } from './i18n';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');

export interface ExtractInfo {
  wave: number;
  time: number;
  kills: number;
  /** 지금 탈출하면 받는 크레딧 (기본 + 계약 + 위험 보너스) */
  credits: number;
  base: number;
  contract: number;
  /** 확보된 위험 보너스 (지금 탈출하면 전부) */
  risk: number;
  /** 특수 이벤트 보상 (보급품 · 생존) */
  event: number;
  /** 이번 판 조각 · 보유 조각 */
  runFragments: number;
  fragments: number;
  mul: number;
  nextMul: number;
}

export class ExtractUI {
  onChoose: ((extract: boolean) => void) | null = null;
  private armed = false;
  private armTimer = 0;
  readonly el = $('screen-extract');

  constructor() {
    $('btn-extract').addEventListener('click', () => this.pick(true));
    $('btn-continue').addEventListener('click', () => this.pick(false));
  }

  get visible(): boolean { return !this.el.hidden; }

  show(i: ExtractInfo): void {
    const t = `${String(Math.floor(i.time / 60)).padStart(2, '0')}:${String(Math.floor(i.time % 60)).padStart(2, '0')}`;
    const row = (k: string, v: string, cls = '') => `<div${cls ? ` class="${cls}"` : ''}><dt>${k}</dt><dd>${v}</dd></div>`;
    $('ex-stats').innerHTML =
      row(L('현재 웨이브', 'Wave'), String(i.wave)) +
      row(L('생존 시간', 'Survived'), t) +
      row(L('처치한 좀비', 'Zombies killed'), fmt(i.kills)) +
      row(L('보급품 조각', 'Supply fragments'), L(`이번 판 +${i.runFragments} · 보유 ${i.fragments}`, `+${i.runFragments} this run · ${i.fragments} held`)) +
      row(L('현재 확보 크레딧', 'Credits secured'), `${fmt(i.credits)} CR`, 'wide') +
      row(L('내역', 'Breakdown'), L(`기본 ${fmt(i.base)} · 계약 ${fmt(i.contract)} · 위험 보너스 ${fmt(i.risk)}${i.event ? ` · 이벤트 ${fmt(i.event)}` : ''}`, `base ${fmt(i.base)} · contract ${fmt(i.contract)} · risk bonus ${fmt(i.risk)}${i.event ? ` · events ${fmt(i.event)}` : ''}`), 'wide') +
      row(L('현재 위험 보너스 배율', 'Risk bonus now'), `×${i.mul.toFixed(1)}`, 'risk') +
      row(L('다음 단계 예상 배율', 'Next stage'), `×${i.nextMul.toFixed(1)}`, 'risk');
    $('ex-note').textContent = L(
      '안전 탈출: 지금까지의 보상을 모두 받고 판을 끝냅니다. 생존 계속: 다음 웨이브부터 새로 버는 전투 크레딧에 위험 보너스가 붙습니다. 계속하다 사망해도 기본 크레딧 · 계약 보상 · 조각은 그대로이고, 이번 탈출 기회 이후 쌓인 위험 보너스만 절반을 잃습니다.',
      'Extract: take everything earned so far and end the run. Keep surviving: combat credits earned from now on get a risk bonus. If you die later, base credits, contract rewards and fragments are kept — only half of the risk bonus earned after this extraction point is lost.');
    $('ex-go-sub').textContent = L(`+${fmt(i.credits)} CR 받고 종료`, `End with +${fmt(i.credits)} CR`);
    $('ex-stay-sub').textContent = L(`다음 웨이브 · 보너스 ×${i.nextMul.toFixed(1)}`, `Next wave · bonus ×${i.nextMul.toFixed(1)}`);
    this.el.hidden = false;
    this.setArmed(false);
    window.clearTimeout(this.armTimer);
    this.armTimer = window.setTimeout(() => this.setArmed(true), 600);
  }

  hide(): void {
    window.clearTimeout(this.armTimer);
    this.el.hidden = true;
    this.armed = false;
  }

  /** 테스트 · 키 입력용: 대기 시간 없이 버튼 활성화 */
  arm(): void { window.clearTimeout(this.armTimer); this.setArmed(true); }

  private setArmed(on: boolean): void {
    this.armed = on;
    ($('btn-extract') as HTMLButtonElement).disabled = !on;
    ($('btn-continue') as HTMLButtonElement).disabled = !on;
    if (on) $('btn-continue').focus({ preventScroll: true });
  }

  private pick(extract: boolean): void {
    if (!this.armed || this.el.hidden) return;
    this.armed = false;
    ($('btn-extract') as HTMLButtonElement).disabled = true;
    ($('btn-continue') as HTMLButtonElement).disabled = true;
    this.onChoose?.(extract);
  }
}
