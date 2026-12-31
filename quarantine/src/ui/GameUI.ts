import { CRATE, REWARD } from '../meta/Equipment';
import { UI4 } from './uiflags';
import type { RunSettlement } from '../meta/Profile';
import { DIFFICULTIES, DifficultyId, QUALITY_PRESETS, QualityLevel, WAVE_CONFIG } from '../config/GameConfig';
import { RecordEntry, RecordResult, RecordSet } from '../core/Records';
import { MAPS, MAP_IDS, MapId } from '../world/maps/MapDefs';
import { MODES, MODE_IDS, ModeId } from '../core/GameModes';
import { formatTime } from '../waves/WaveSystem';
import { CONTROL_MODES, ControlMode } from '../core/Platform';
import { L, getLang, setLang, Lang } from './i18n';

/**
 * DOM 기반 HUD: 체력 · 탄약 · 무기 이름 · 조준 커서 · 화면 전환.
 * 값이 바뀔 때만 DOM 을 갱신해 불필요한 레이아웃 계산을 피한다.
 */
export interface UIState {
  health: number;
  maxHealth: number;
  ammo: number;
  magazineSize: number;
  weaponName: string;
  reloading: boolean;
  reloadProgress: number;
  /** 최근 사격에 따른 커서 벌어짐 0~1 */
  spread: number;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** HUD 무기 칸 하나 */
export interface LoadoutSlot {
  name: string;
  /** 탄약 "28/30" · 근접은 "준비" 등 */
  ammo: string;
  /** 숙련도 표시 */
  mastery: string;
  active: boolean;
  state: 'idle' | 'reloading' | 'ready' | 'cooldown';
  /** 아래 막대 0~1 (재장전 · 쿨다운 진행) */
  bar: number;
}

export class GameUI {
  private readonly app = $('app');
  private readonly hpText = $('hp-text');
  private readonly hpFill = $('hp-fill');
  private readonly ammoBox = document.querySelector('.ammo') as HTMLElement;
  private readonly ammoCurrent = $('ammo-current');
  private readonly ammoMax = $('ammo-max');
  private readonly weaponName = $('weapon-name');
  private readonly pips = $('ammo-pips');
  private readonly reloadHint = $('reload-hint');
  private readonly crosshair = $('crosshair');
  private readonly reloadCircle = this.crosshair.querySelector('.ch-reload circle') as SVGCircleElement;
  private readonly screens = { start: $('screen-start'), pause: $('screen-pause'), gameover: $('screen-gameover'), error: $('screen-error') };
  private readonly healthBox = document.querySelector('.health') as HTMLElement;
  private readonly vignette = $('damage-vignette');
  private readonly killsBox = document.querySelector('.kills') as HTMLElement;
  private readonly killCount = $('kill-count');
  private readonly aliveCount = $('alive-count');
  private readonly waveNum = $('wave-num');
  private readonly surviveTime = $('survive-time');
  private readonly waveProgress = $('wave-progress');
  private readonly banner = $('wave-banner');
  private readonly bannerNum = $('wb-num');
  private readonly xpLevel = $('xp-level');
  private readonly xpFill = $('xp-fill');
  private readonly xpText = $('xp-text');
  private readonly upgradeList = $('upgrade-list');
  private readonly slotEls = [$('slot-0'), $('slot-1'), $('melee-slot')];
  private readonly toastEl = $('toast');
  private readonly bossHud = $('boss-hud');
  private readonly bossName = $('boss-name');
  private readonly bossPhase = $('boss-phase');
  private readonly bossMark = document.querySelector('.boss-mark') as HTMLElement;
  private readonly bossFill = $('boss-fill');
  private readonly bossTrail = $('boss-trail');
  private readonly bossHp = $('boss-hp');
  private readonly alertEl = $('alert-banner');
  private readonly alertTitle = $('ab-title');
  private readonly alertSub = $('ab-sub');
  private readonly pauseReason = $('pause-reason');
  private readonly last: Partial<Record<string, unknown>> = {};
  private pipEls: HTMLElement[] = [];
  private hitTimer = 0;

  onStart: (() => void) | null = null;
  onQuality: ((level: QualityLevel) => void) | null = null;
  private readonly qualityButtons: HTMLButtonElement[] = [];
  onResume: (() => void) | null = null;
  onRestart: (() => void) | null = null;
  /** 메인 메뉴 · 결과 화면 */
  onMenu: (() => void) | null = null;
  /** 결과 화면 '장비 상점' */
  onShop: ((tab?: string) => void) | null = null;
  onRetrySave: (() => void) | null = null;
  /** 메인 메뉴 탭이 바뀜 */
  onTab: ((tab: string | null) => void) | null = null;
  onMap: ((id: MapId) => void) | null = null;
  onMode: ((id: ModeId) => void) | null = null;
  private readonly mapCards = new Map<MapId, HTMLButtonElement>();
  private readonly modeCards = new Map<ModeId, HTMLButtonElement>();
  /** 난이도 · 화면 흔들림 · 데미지 숫자 설정 */
  onDifficulty: ((id: DifficultyId) => void) | null = null;
  onShake: ((v: number) => void) | null = null;
  onDamageNumbers: ((on: boolean) => void) | null = null;
  onMeleeAuto: ((on: boolean) => void) | null = null;
  onVibration: ((on: boolean) => void) | null = null;
  private readonly difficultyButtons: HTMLButtonElement[] = [];
  /** 소리 설정 변경 (슬라이더 · 음소거) */
  onVolume: ((kind: 'master' | 'sfx' | 'music', value: number) => void) | null = null;
  onMute: ((muted: boolean) => void) | null = null;
  /** 조작 방식 선택 (자동 · 터치 · 키보드마우스) */
  onControls: ((m: ControlMode) => void) | null = null;
  private readonly controlButtons: HTMLButtonElement[] = [];
  private readonly langButtons: HTMLButtonElement[] = [];

  constructor() {
    $('btn-start').addEventListener('click', () => this.onStart?.());
    $('btn-resume').addEventListener('click', () => this.onResume?.());
    $('btn-restart').addEventListener('click', () => this.onRestart?.());
    $('btn-menu').addEventListener('click', () => this.onMenu?.());
    $('btn-go-shop').addEventListener('click', () => this.onShop?.('shop'));
    $('btn-go-gear').addEventListener('click', () => this.onShop?.('gear'));
    $('btn-retry-save').addEventListener('click', () => this.onRetrySave?.());
    $('btn-menu-pause').addEventListener('click', () => this.onMenu?.());
    document.getElementById('btn-reload')?.addEventListener('click', () => location.reload());
    this.buildMenu();
    this.wireTitle();
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-vol]')) {
      el.addEventListener('input', () => this.onVolume?.(el.dataset.vol as 'master' | 'sfx' | 'music', Number(el.value) / 100));
      el.addEventListener('keydown', (e) => e.stopPropagation());
    }
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-mute]')) el.addEventListener('change', () => this.onMute?.(el.checked));
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-shake]')) {
      el.addEventListener('input', () => this.onShake?.(Number(el.value) / 100));
      el.addEventListener('keydown', (e) => e.stopPropagation());
    }
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-dmgnum]')) el.addEventListener('change', () => this.onDamageNumbers?.(el.checked));
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-vibrate]')) el.addEventListener('change', () => this.onVibration?.(el.checked));
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-meleeauto]')) el.addEventListener('change', () => this.onMeleeAuto?.(el.checked));
    for (const group of document.querySelectorAll('.difficulty-group')) {
      for (const [id, d] of Object.entries(DIFFICULTIES)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'q-btn';
        b.dataset.difficulty = id;
        b.textContent = d.label;
        b.dataset.lbl = 'diff';
        b.addEventListener('click', () => this.onDifficulty?.(id as DifficultyId));
        group.appendChild(b);
        this.difficultyButtons.push(b);
      }
    }
    for (const group of document.querySelectorAll('.controls-group')) {
      for (const [id, label] of Object.entries(CONTROL_MODES)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'q-btn';
        b.dataset.controls = id;
        b.textContent = label;
        b.dataset.lbl = 'ctrl';
        b.addEventListener('click', () => this.onControls?.(id as ControlMode));
        group.appendChild(b);
        this.controlButtons.push(b);
      }
    }
    for (const group of document.querySelectorAll('.lang-group')) {
      for (const [id, label] of [['ko', '한국어'], ['en', 'English']] as [Lang, string][]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'q-btn';
        b.dataset.lang = id;
        b.lang = id;
        b.textContent = label;
        b.addEventListener('click', () => setLang(id));
        group.appendChild(b);
        this.langButtons.push(b);
      }
    }
    this.syncLangButtons();
    for (const group of document.querySelectorAll('.quality-group')) {
      for (const [level, preset] of Object.entries(QUALITY_PRESETS)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'q-btn';
        b.dataset.quality = level;
        b.textContent = preset.label;
        b.dataset.lbl = 'qual';
        b.addEventListener('click', () => this.onQuality?.(level as QualityLevel));
        group.appendChild(b);
        this.qualityButtons.push(b);
      }
    }
  }

  /** 타이틀(아무 키 · 탭) → 메인 메뉴, 메뉴 왼쪽 탭 전환 */
  private titleSeen = false;
  private wireTitle(): void {
    const title = $('title-view');
    const go = (e: Event) => {
      if (title.hidden || this.screens.start.hidden) return;
      // 타이틀 아래쪽 언어 버튼은 그대로 동작
      if ((e.target as HTMLElement | null)?.closest?.('.lang-group')) return;
      e.preventDefault();
      this.showMenuView();
    };
    title.addEventListener('pointerdown', go);
    window.addEventListener('keydown', (e) => { if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) go(e); }, true);
    for (const b of document.querySelectorAll<HTMLButtonElement>('.nav-item[data-tab]')) {
      b.addEventListener('click', () => this.showTab(b.dataset.tab ?? 'play'));
    }
    if (UI4 && !document.body.classList.contains('ui-old')) this.buildNavGroups();
  }

  /**
   * 비주얼 개편 4단계: 아래 독 11칸 → 6칸 (출격 · 무기고 · 장비 · 계약 · 업적 · 설정).
   * '장비'(관리 · 상점 · 보급 상자 · 도감) 와 '설정'(설정 · 조작법 · 크레딧) 은 독에 묶음 버튼 하나,
   * 안의 탭 버튼(.nav-item 그대로 · 같은 클릭 처리)은 내용 위쪽 작은 탭 줄로 옮긴다.
   */
  private readonly navGroupOf: Record<string, string> = {};
  private readonly navGroupLast: Record<string, string> = {};
  private buildNavGroups(): void {
    const groups: Record<string, string[]> = { gear: ['gear', 'shop', 'crate', 'codex'], system: ['settings', 'howto', 'credits'] };
    const strip = document.getElementById('subtabs');
    if (!strip) return;
    for (const [g, tabs] of Object.entries(groups)) {
      const row = document.createElement('div');
      row.className = 'sub-row';
      row.dataset.group = g;
      row.hidden = true;
      for (const t of tabs) {
        const b = document.querySelector<HTMLElement>(`.nav-list .nav-item[data-tab="${t}"]`);
        if (!b) continue;
        b.dataset.group = g;
        row.appendChild(b);
        this.navGroupOf[t] = g;
      }
      strip.appendChild(row);
      document.querySelector<HTMLElement>(`.dock-grp[data-group="${g}"]`)?.addEventListener('click', () => this.showTab(this.navGroupLast[g] ?? tabs[0]));
    }
  }

  /** 메인 메뉴 탭 (play · settings · howto · credits) */
  showTab(tab: string): void {
    for (const b of document.querySelectorAll<HTMLElement>('.nav-item')) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    for (const el of document.querySelectorAll<HTMLElement>('.menu-tab')) el.hidden = el.dataset.panel !== tab;
    const grp = this.navGroupOf[tab];
    if (grp) this.navGroupLast[grp] = tab;
    for (const b of document.querySelectorAll<HTMLElement>('.dock-grp')) b.classList.toggle('on', b.dataset.group === grp);
    for (const r of document.querySelectorAll<HTMLElement>('.sub-row')) r.hidden = r.dataset.group !== grp;
    const mv = document.getElementById('menu-view');
    if (mv) { mv.classList.toggle('has-sub', !!grp); mv.dataset.grp = grp ?? ''; }
    if (tab === 'play') $('btn-start').focus({ preventScroll: true });
    this.currentTab = tab;
    this.onTab?.(tab);
  }

  get inMenuView(): boolean { return this.titleSeen; }
  currentTab = 'play';

  /** 타이틀을 건너뛰고 메인 메뉴로 */
  showMenuView(): void {
    this.titleSeen = true;
    $('title-view').hidden = true;
    $('menu-view').hidden = false;
    this.app.classList.remove('at-title');
    this.showTab('play');
  }

  private syncLangButtons(): void {
    for (const b of this.langButtons) b.setAttribute('aria-pressed', String(b.dataset.lang === getLang()));
  }

  /** 언어가 바뀌면 코드로 채운 문구(메뉴 카드 · 옵션 버튼)를 다시 채운다. 값 캐시도 비워 HUD 가 다시 그려지게 */
  relabel(): void {
    this.syncLangButtons();
    for (const b of this.difficultyButtons) b.textContent = DIFFICULTIES[b.dataset.difficulty as DifficultyId].label;
    for (const b of this.controlButtons) b.textContent = CONTROL_MODES[b.dataset.controls as ControlMode];
    for (const b of this.qualityButtons) b.textContent = QUALITY_PRESETS[b.dataset.quality as QualityLevel].label;
    for (const [id, b] of this.mapCards) this.fillMapCard(b, id);
    for (const [id, b] of this.modeCards) this.fillModeCard(b, id);
    for (const k of Object.keys(this.last)) delete this.last[k];
    this.pipEls = [];
  }

  /** 생존 목표 패널 (초 단위로만 DOM 갱신) */
  setObjective(o: { next: string; boss: string; goal: string; best: string; difficulty: string }): void {
    this.set('objective', `${o.next}|${o.boss}|${o.goal}|${o.best}|${o.difficulty}`, () => {
      $('obj-next').textContent = o.next;
      $('obj-boss').textContent = o.boss;
      $('obj-goal').textContent = o.goal;
      $('obj-best').textContent = `${o.best} · ${o.difficulty}`;
    });
  }

  /** 난이도 버튼 · 설명 · 흔들림 · 데미지 숫자 표시 동기화 */
  setGameSettings(st: { difficulty: DifficultyId; shake: number; damageNumbers: boolean; meleeAutoTarget?: boolean; vibration?: boolean; models3d?: boolean }): void {
    for (const b of this.difficultyButtons) b.setAttribute('aria-pressed', String(b.dataset.difficulty === st.difficulty));

    for (const el of document.querySelectorAll<HTMLElement>('[data-diffnote]')) el.textContent = DIFFICULTIES[st.difficulty].desc + (st.difficulty !== 'normal' ? L(' · 최고 기록은 난이도별로 따로 저장', ' · Records are kept per difficulty') : '');
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-shake]')) el.value = String(Math.round(st.shake * 100));
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-dmgnum]')) el.checked = st.damageNumbers;
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-meleeauto]')) el.checked = st.meleeAutoTarget !== false;
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-vibrate]')) el.checked = st.vibration !== false;
  }

  /** 소리 설정 화면 값 동기화 (시작 · 일시정지 화면 양쪽) */
  setAudioSettings(st: { master: number; sfx: number; music: number; muted: boolean }): void {
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-vol]')) el.value = String(Math.round(st[el.dataset.vol as 'master' | 'sfx' | 'music'] * 100));
    for (const el of document.querySelectorAll<HTMLInputElement>('[data-mute]')) el.checked = st.muted;
  }

  showScreen(name: 'start' | 'pause' | 'gameover' | 'error' | null, reason = ''): void {
    // 레벨업 화면은 LevelUpScreen 이 따로 관리
    for (const [k, el] of Object.entries(this.screens)) el.hidden = k !== name;
    this.app.classList.toggle('playing', name === null);
    this.app.classList.toggle('at-menu', name === 'start');
    if (name === 'start') {
      $('title-view').hidden = this.titleSeen;
      $('menu-view').hidden = !this.titleSeen;
      this.app.classList.toggle('at-title', !this.titleSeen);
    } else this.app.classList.remove('at-title');
    if (name === 'pause') this.pauseReason.textContent = reason;
    if (name === 'start') (this.titleSeen ? $('btn-start') : $('title-view')).focus({ preventScroll: true });
    if (name === 'pause') $('btn-resume').focus({ preventScroll: true });
    if (name === 'gameover') $('btn-restart').focus({ preventScroll: true });
  }

  setKills(n: number): void {
    this.killCount.textContent = String(n);
    if (n > 0) restartAnimation(this.killsBox, 'bump');
  }

  /** 플레이어 피격: 화면 가장자리 붉은 섬광 + 체력 패널 흔들림 */
  hurt(): void {
    restartAnimation(this.vignette, 'flash');
    restartAnimation(this.healthBox, 'hurt');
  }

  /** 웨이브 · 생존 시간 · 생존 좀비 수 (값이 바뀔 때만 DOM 갱신) */
  setWaveStatus(wave: number, seconds: number, alive: number): void {
    this.set('wave', wave, (v) => (this.waveNum.textContent = String(v)));
    this.set('time', Math.floor(seconds), () => (this.surviveTime.textContent = formatTime(seconds)));
    this.set('alive', alive, (v) => (this.aliveCount.textContent = String(v)));
    const progress = Math.round(((seconds % WAVE_CONFIG.duration) / WAVE_CONFIG.duration) * 200) / 2;
    this.set('waveProgress', progress, (v) => (this.waveProgress.style.width = `${v}%`));
  }

  /** 장착 무기 표시 (총기 2 · 근접 1). 바뀐 값만 DOM 갱신 */
  setLoadout(slots: LoadoutSlot[], melee: LoadoutSlot): void {
    const all = [...slots, melee];
    all.forEach((d, i) => {
      const el = this.slotEls[i];
      this.set(`slot${i}`, `${d.name}|${d.ammo}|${d.mastery}|${d.active}|${d.state}`, () => {
        (el.querySelector('.s-name') as HTMLElement).textContent = d.name;
        (el.querySelector('.s-ammo') as HTMLElement).textContent = d.ammo;
        (el.querySelector('.s-mastery') as HTMLElement).textContent = d.mastery;
        el.classList.toggle('active', d.active);
        el.classList.toggle('reloading', d.state === 'reloading');
        el.classList.toggle('ready', d.state === 'ready');
      });
      const bar = Math.round(d.bar * 100);
      this.set(`slotbar${i}`, bar, (v) => ((el.querySelector('.s-bar') as HTMLElement).style.width = `${v}%`));
    });
  }

  /** 정산 저장 실패 안내 (결과 화면) */
  setSettleError(on: boolean): void {
    const el = document.getElementById('go-save-err');
    if (el) el.hidden = !on;
  }

  /** 출격 계약 진행 (HUD 위쪽 한 줄). null 이면 숨김 */
  /** 특수 이벤트 남은 시간 (null = 숨김) */
  setEventHud(info: { name: string; time: number } | null): void {
    const box = $('event-hud');
    box.hidden = !info;
    if (!info) return;
    $('event-hud-name').textContent = info.name;
    $('event-hud-time').textContent = `${info.time}${L('초', 's')}`;
  }

  setContractHud(info: { name: string; text: string; done: boolean } | null): void {
    const box = $('contract-hud');
    box.hidden = !info;
    if (!info) return;
    $('contract-hud-name').textContent = info.name;
    $('contract-hud-text').textContent = info.text;
    box.classList.toggle('done', info.done);
  }

  /** 화면 아래 짧은 알림 (숙련도 상승 · 무기 획득) */
  toast(text: string): void {
    this.toastEl.textContent = text;
    restartAnimation(this.toastEl, 'show');
  }

  /** 보스 체력바 (화면 상단). null 이면 숨김 */
  setBoss(info: { name: string; health: number; maxHealth: number; phase: number; weak?: boolean; mark?: number } | null): void {
    if (!info) {
      this.set('boss', null, () => { this.bossHud.hidden = true; });
      return;
    }
    const ratio = Math.max(0, info.health / info.maxHealth);
    this.set('boss', `${info.name}|${Math.ceil(info.health)}|${info.phase}|${info.weak ? 1 : 0}|${info.mark ?? 0.4}`, () => {
      this.bossHud.hidden = false;
      this.bossName.textContent = info.name;
      // 약점 노출(공격 뒤 빈틈) 중이면 '약점' 표시 → 이때 공격하면 피해 증가
      this.bossPhase.textContent = info.weak ? L('약점 노출!', 'WEAK POINT!') : info.phase >= 2 ? L('PHASE 2 · 분노', 'PHASE 2 · ENRAGED') : '';
      this.bossHud.classList.toggle('p2', info.phase >= 2);
      this.bossHud.classList.toggle('weak', !!info.weak);
      this.bossFill.style.width = `${ratio * 100}%`;
      this.bossTrail.style.width = `${ratio * 100}%`;
      this.bossMark.style.left = `${(info.mark ?? 0.4) * 100}%`;
      this.bossMark.hidden = info.phase >= 2;
      this.bossHp.textContent = `${Math.ceil(info.health).toLocaleString()} / ${info.maxHealth.toLocaleString()}`;
    });
  }

  /** 화면 상단 큰 알림 (보스 등장 · 페이즈 전환 · 보스 처치) */
  showAlert(title: string, sub: string, kind: 'boss' | 'phase' | 'defeat' = 'boss'): void {
    this.alertTitle.textContent = title;
    this.alertSub.textContent = sub;
    this.alertEl.classList.remove('boss', 'phase', 'defeat');
    this.alertEl.classList.add(kind);
    restartAnimation(this.alertEl, 'show');
  }

  hideAlert(): void {
    this.alertEl.classList.remove('show');
  }

  /** 레벨 · 경험치 게이지 */
  setXp(level: number, xp: number, required: number): void {
    this.set('xpLevel', level, (v) => (this.xpLevel.textContent = String(v)));
    this.set('xpText', `${xp}/${required}`, () => {
      this.xpText.textContent = `${xp} / ${required} XP`;
      this.xpFill.style.width = `${Math.min(100, (100 * xp) / required)}%`;
    });
  }

  /** 보유 강화 아이콘 목록 (아이콘 · 레벨 · 희귀도 색) */
  setUpgrades(items: { icon: string; name: string; level: number; color: string; label: string }[]): void {
    const key = items.map((i) => `${i.name}${i.level}`).join('|');
    this.set('upgrades', key, () => {
      this.upgradeList.replaceChildren(...items.map((i) => {
        const li = document.createElement('li');
        li.style.setProperty('--rc', i.color);
        li.title = `${i.name} Lv ${i.level} — ${i.label}`;
        li.textContent = i.icon;
        const b = document.createElement('b');
        b.textContent = String(i.level);
        li.appendChild(b);
        return li;
      }));
    });
  }

  /** 화면 중앙 "WAVE n / SURVIVE!" 알림 (CSS 애니메이션으로 나타났다 사라짐) */
  showWaveBanner(wave: number): void {
    this.bannerNum.textContent = String(wave);
    restartAnimation(this.banner, 'show');
  }

  hideWaveBanner(): void {
    this.banner.classList.remove('show');
  }

  /** 메뉴 카드 (맵 3 · 모드 3). 맵 미리보기 그림은 setMapPreview 로 채움 */
  private buildMenu(): void {
    const mapsEl = $('map-cards');
    for (const id of MAP_IDS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'map-card';
      b.dataset.map = id;
      const cv = document.createElement('canvas');
      cv.width = cv.height = 132;
      cv.className = 'map-preview';
      const sub = document.createElement('span');
      sub.className = 'map-title';
      b.append(cv, document.createElement('b'), sub, document.createElement('p'), document.createElement('ul'));
      this.fillMapCard(b, id);
      b.addEventListener('click', () => this.onMap?.(id));
      mapsEl.appendChild(b);
      this.mapCards.set(id, b);
    }
    const modesEl = $('mode-cards');
    for (const id of MODE_IDS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mode-card';
      b.dataset.mode = id;
      b.append(document.createElement('b'), document.createElement('span'), document.createElement('p'));
      this.fillModeCard(b, id);
      b.addEventListener('click', () => this.onMode?.(id));
      modesEl.appendChild(b);
      this.modeCards.set(id, b);
    }
  }

  private fillMapCard(b: HTMLElement, id: MapId): void {
    const d = MAPS[id];
    const en = getLang() === 'en';
    (b.querySelector('b') as HTMLElement).textContent = en ? d.title : d.name;
    (b.querySelector('.map-title') as HTMLElement).textContent = en ? (d.event?.name ?? '') : d.title;
    (b.querySelector('p') as HTMLElement).textContent = d.description;
    const ul = b.querySelector('ul') as HTMLElement;
    ul.replaceChildren(...d.features.map((f) => Object.assign(document.createElement('li'), { textContent: f })));
  }

  private fillModeCard(b: HTMLElement, id: ModeId): void {
    const m = MODES[id];
    const en = getLang() === 'en';
    (b.querySelector('b') as HTMLElement).textContent = m.title;
    (b.querySelector('span') as HTMLElement).textContent = en ? m.rules[0] : m.name;
    (b.querySelector('p') as HTMLElement).textContent = m.desc;
    b.title = m.rules.join(' · ');
  }

  /** 맵 카드 미리보기 그림 영역 */
  previewCanvas(id: MapId): HTMLCanvasElement | null {
    return this.mapCards.get(id)?.querySelector('canvas') ?? null;
  }

  /** 메뉴 선택 상태 · 난이도 잠금 · 그 조합 최고 기록 */
  setMenu(st: { map: MapId; mode: ModeId; locked: string | null; label: string; best: RecordEntry }): void {
    for (const [id, b] of this.mapCards) b.setAttribute('aria-pressed', String(id === st.map));
    for (const [id, b] of this.modeCards) b.setAttribute('aria-pressed', String(id === st.mode));
    for (const b of this.difficultyButtons) b.disabled = st.locked !== null && b.dataset.difficulty !== st.locked;
    const b = st.best;
    const clear = st.mode === 'challenge' ? (b.cleared ? L(` · 클리어 ✓ 최단 ${formatTime(b.bestClear)}`, ` · Cleared ✓ best ${formatTime(b.bestClear)}`) : L(' · 클리어 기록 없음', ' · Not cleared yet')) : '';
    $('menu-record').textContent = L(`${st.label} — 최고 생존 ${formatTime(b.time)} · 웨이브 ${b.wave} · 처치 ${b.kills} · 레벨 ${b.level}${clear}`,
      `${st.label} — Best ${formatTime(b.time)} · Wave ${b.wave} · ${b.kills} kills · Lv ${b.level}${clear}`);
  }

  showGameOver(run: RecordSet, rec: RecordResult, extra: { level: number; upgrades: number; weapons?: string; mainWeapon?: string; victory?: boolean; extracted?: boolean; map?: string; mode?: string; best?: RecordEntry; reward?: RunSettlement | null; bosses?: number; wavesDone?: number; credits?: number; fragments?: number; contract?: { name: string; done: boolean; reward: number; progress: string } | null }): void {
    const win = extra.victory === true;
    const ext = extra.extracted === true;
    $('go-kicker').textContent = win ? L('ALL CLEAR · 승리', 'ALL CLEAR · VICTORY') : ext ? L('EXTRACTED · 안전 탈출 성공', 'EXTRACTED · SAFE EXIT') : L('YOU DIED · 패배', 'YOU DIED');
    $('go-title').textContent = win ? 'MISSION COMPLETE' : ext ? 'EXTRACTION COMPLETE' : 'GAME OVER';
    $('screen-gameover').classList.toggle('victory', win || ext);
    $('go-meta').textContent = [extra.map, extra.mode].filter(Boolean).join(' · ');
    $('go-weapons').textContent = (extra.mainWeapon ? L(`주무기 — ${extra.mainWeapon}`, `Main weapon — ${extra.mainWeapon}`) : '') + (extra.weapons ? L(` · 장착 — ${extra.weapons}`, ` · Loadout — ${extra.weapons}`) : '');
    $('go-level').textContent = String(extra.level);
    $('go-upgrades').textContent = L(`${extra.upgrades}종`, String(extra.upgrades));
    $('go-time').textContent = formatTime(run.time);
    $('go-wave').textContent = String(run.wave);
    $('go-kills').textContent = String(run.kills);
    $('go-time-new').hidden = !rec.newTime;
    $('go-wave-new').hidden = !rec.newWave;
    $('go-kills-new').hidden = !rec.newKills;
    const b = rec.best;
    const clear = b.cleared ? L(` · 최단 클리어 ${formatTime(b.bestClear)}`, ` · Fastest clear ${formatTime(b.bestClear)}`) + (rec.newClear ? ' (NEW)' : '') : '';
    $('go-best').textContent = L(`이 조합 최고 기록 — 생존 ${formatTime(b.time)} · 웨이브 ${b.wave} · 처치 ${b.kills} · 레벨 ${b.level}${clear}`,
      `Best for this setup — ${formatTime(b.time)} · Wave ${b.wave} · ${b.kills} kills · Lv ${b.level}${clear}`);
    // 크레딧 정산 내역
    const st = extra.reward;
    $('go-reward').hidden = !st;
    if (st) {
      const rw = st.base;
      const n = (v: number) => Math.floor(v).toLocaleString('en-US');
      const row = (k: string, d: string, v: string, cls = '') => `<div${cls ? ` class="${cls}"` : ''}><dt>${k}</dt><dd><small>${d}</small><b>${v}</b></dd></div>`;
      const c = extra.contract;
      $('go-reward-rows').innerHTML =
        row(L('좀비 처치', 'Zombie kills'), `${run.kills} × ${REWARD.perKill}`, `+${n(rw.kills)}`) +
        row(L('웨이브 완료', 'Waves cleared'), `${extra.wavesDone ?? 0} × ${REWARD.perWave}`, `+${n(rw.waves)}`) +
        row(L('보스 처치', 'Bosses killed'), `${extra.bosses ?? 0} × ${REWARD.perBoss}`, `+${n(rw.bosses)}`) +
        row(L('생존 시간', 'Survival time'), `${formatTime(run.time)} · ${L('분당', 'per min')} ${REWARD.perMinute}`, `+${n(rw.time)}`) +
        row(L('일반 보상', 'Base reward'), '', `+${n(rw.total)}`, 'sub') +
        row(L('계약 보상', 'Contract reward'), c ? `${c.name} · ${c.done ? L('완료', 'complete') : L('미완료', 'not complete')}` : L('계약 없음', 'No contract'), `+${n(st.contract)}`, st.contract > 0 ? 'hl' : '') +
        (st.risk && (st.risk.paid > 0 || st.risk.lost > 0)
          ? row(L('위험 보너스', 'Risk bonus'), st.risk.extracted ? L('안전 탈출 · 전액 지급', 'Extracted · paid in full') : L(`사망 · 마지막 탈출 기회 이후분 50% (−${n(st.risk.lost)})`, `Died · 50% of bonus since last extraction point (−${n(st.risk.lost)})`), `+${n(st.risk.paid)}`, 'hl')
          : '') +
        (st.event > 0 ? row(L('특수 이벤트 보상', 'Event rewards'), L('보급품 · 이벤트 생존', 'Supply drops · events survived'), `+${n(st.event)}`, 'hl') : '') +
        row(L('보스 특별 보상', 'Boss bonus'), L(`보스 ${extra.bosses ?? 0}마리`, `${extra.bosses ?? 0} boss(es)`), L(`조각 +${st.fragments}`, `+${st.fragments} frag.`), st.fragments > 0 ? 'hl frag' : 'frag') +
        `<div class="total"><dt>${L('합계', 'Total')}</dt><dd><b>+${n(st.total)} CR</b></dd></div>`;
      const ce = $('go-contract');
      ce.hidden = !c;
      if (c) {
        ce.className = `go-contract ${c.done ? 'ok' : 'fail'}`;
        ce.textContent = c.done ? L(`계약 완료 — ${c.name} (+${n(c.reward)} CR)`, `Contract complete — ${c.name} (+${n(c.reward)} CR)`)
          : L(`계약 실패 — ${c.name} · 진행 ${c.progress}`, `Contract failed — ${c.name} · ${c.progress}`);
      }
      const fr = extra.fragments ?? 0;
      const need = Math.max(0, CRATE.fragments - fr);
      $('go-progress').innerHTML =
        `<span>${L('보유 크레딧', 'Credits')} <b>${n(extra.credits ?? 0)} CR</b></span>` +
        `<span>${L('보급품 조각', 'Fragments')} <b>${fr} / ${CRATE.fragments}</b></span>` +
        `<span>${need > 0 ? L(`다음 상자까지 조각 ${need}개`, `${need} more for a crate`) : L('조각으로 상자 열기 가능!', 'Enough to open a crate!')}</span>`;
    }
    this.hideWaveBanner();
    this.showScreen('gameover');
  }

  /** 조작 방식 버튼 · 안내 문구 (터치면 '탭', PC 면 '클릭') */
  setControls(mode: ControlMode, touch: boolean): void {
    for (const b of this.controlButtons) b.setAttribute('aria-pressed', String(b.dataset.controls === mode));
    for (const el of document.querySelectorAll<HTMLElement>('[data-controlnote]')) el.textContent = touch ? L('현재: 터치 조작 (왼쪽 이동 · 오른쪽 조준/사격)', 'Current: touch (left move · right aim/fire)') : L('현재: 키보드 · 마우스 조작', 'Current: keyboard & mouse');
    $('btn-resume').textContent = touch ? L('탭하여 계속', 'Tap to continue') : L('클릭하여 계속', 'Click to continue');
  }

  setQuality(level: QualityLevel): void {
    for (const b of this.qualityButtons) b.setAttribute('aria-pressed', String(b.dataset.quality === level));
  }

  showError(text: string): void {
    $('error-text').textContent = text;
    this.showScreen('error');
  }

  /** 일시정지 화면의 '계속' 버튼 사용 가능 여부 (그래픽 장치 복구 중에는 막음) */
  setResumeEnabled(on: boolean, label?: string): void {
    const b = $('btn-resume') as HTMLButtonElement;
    b.disabled = !on;
    if (label) b.textContent = label;
  }

  /** 피격 표시 (명중 · 파괴) */
  flashHit(kill: boolean, crit = false): void {
    this.hitTimer = kill ? 0.3 : crit ? 0.18 : 0.12;
    this.crosshair.classList.add('hit');
    this.crosshair.classList.toggle('kill', kill);
    this.crosshair.classList.toggle('crit', crit);
  }

  /**
   * 조준 커서 보조 표시(탄 퍼짐 · 재장전 원 · 명중 표시) 위치.
   * 마우스 이벤트에서 바로 호출되므로 게임 프레임이 낮아도 지연되지 않는다.
   * 가운데 십자선 자체는 운영체제 커서(CSS cursor)로 그려 지연이 전혀 없다.
   */
  moveCursor(x: number, y: number): void {
    this.crosshair.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  update(dt: number, s: UIState): void {
    this.set('spread', Math.round(s.spread * 8), (v) => this.crosshair.style.setProperty('--spread', `${v}px`));
    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      if (this.hitTimer <= 0) this.crosshair.classList.remove('hit', 'kill', 'crit');
    }

    this.set('hp', `${s.health}/${s.maxHealth}`, () => {
      this.hpText.textContent = `${Math.ceil(s.health)} / ${s.maxHealth}`;
      this.hpFill.style.width = `${(100 * s.health) / s.maxHealth}%`;
      const low = s.health > 0 && s.health <= s.maxHealth * 0.3;
      this.healthBox.classList.toggle('low', low);
      this.vignette.classList.toggle('low', low);
    });
    this.set('weapon', s.weaponName, (v) => (this.weaponName.textContent = v));
    this.set('mag', s.magazineSize, (v) => {
      this.ammoMax.textContent = String(v);
      this.pips.replaceChildren();
      // 탄창이 큰 총(LMG 100발)은 탄 표시 줄을 생략
      this.pipEls = v > 50 ? [] : Array.from({ length: v }, () => this.pips.appendChild(document.createElement('i')));
    });
    this.set('ammo', s.ammo + s.magazineSize * 10000, () => {
      const v = s.ammo;
      this.ammoCurrent.textContent = String(v);
      this.ammoBox.classList.toggle('low', v > 0 && v <= s.magazineSize * 0.25);
      this.ammoBox.classList.toggle('empty', v === 0);
      this.pipEls.forEach((el, i) => el.classList.toggle('spent', i >= v));
      this.crosshair.classList.toggle('empty', v === 0);
    });
    const hint = s.reloading ? 'reloading' : s.ammo === 0 ? 'empty' : s.ammo <= s.magazineSize * 0.25 ? 'low' : '';
    this.set('hint', hint, (v) => {
      this.reloadHint.textContent = v === 'reloading' ? L('재장전 중…', 'Reloading…') : v === 'empty' ? L('탄약 없음 — R 재장전', 'Out of ammo — R to reload') : v === 'low' ? L('탄약 부족 — R 재장전', 'Low ammo — R to reload') : '';
      this.reloadHint.classList.toggle('reloading', v === 'reloading');
    });
    this.set('reloading', s.reloading, (v) => this.crosshair.classList.toggle('reloading', v));
    if (s.reloading) {
      this.reloadCircle.style.strokeDashoffset = String(119.4 * (1 - s.reloadProgress));
    }
  }

  private set<T>(key: string, value: T, apply: (v: T) => void): void {
    if (this.last[key] === value) return;
    this.last[key] = value;
    apply(value);
  }
}

/** CSS 애니메이션 클래스를 떼었다 붙여 처음부터 다시 재생 */
function restartAnimation(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
