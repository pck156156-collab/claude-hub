import { applyStatic } from '../ui/i18n';
import type { LoadoutSlot } from '../ui/GameUI';

/**
 * 모바일 터치 조작 (가상 조이스틱 2개 + 버튼).
 *
 * - 화면 왼쪽 영역: 이동 조이스틱 (손가락을 댄 곳에 나타나는 플로팅 방식)
 * - 화면 오른쪽 영역: 조준 조이스틱 (밀고 있는 동안 그 방향으로 자동 사격)
 * - 버튼: 근접(F) · 재장전(R) · 총기 슬롯 1/2 · 일시정지
 *
 * 멀티터치: 손가락(pointerId)마다 따로 추적한다. 각 조이스틱은 자기 영역에서 시작한
 * 손가락 하나만 따르고, 버튼은 누른 순간 한 번 동작한다. 그래서 이동하면서 조준 · 사격,
 * 이동하면서 근접 · 재장전, 조준하면서 무기 교체가 동시에 된다.
 *
 * 이 클래스는 '화면 기준' 값만 만든다 (오른쪽 = +x, 위쪽 = +y).
 * 월드 방향 변환 · 이동 · 사격 규칙은 PlayerController 와 기존 시스템이 그대로 처리한다.
 */

/** 조이스틱 하나의 상태 */
class Stick {
  /** 추적 중인 손가락 (없으면 null) */
  id: number | null = null;
  /** 받침 중심 (화면 px) */
  cx = 0;
  cy = 0;
  /** 화면 기준 입력 (-1~1, y 위쪽 +) · 크기 0~1 */
  x = 0;
  y = 0;
  mag = 0;
  readonly el: HTMLElement;
  readonly knob: HTMLElement;

  constructor(parent: HTMLElement, cls: string, readonly radius: () => number, readonly deadZone: number) {
    this.el = document.createElement('div');
    this.el.className = `tc-stick ${cls}`;
    this.el.innerHTML = '<i class="tc-base"></i><i class="tc-knob"></i>';
    this.knob = this.el.querySelector('.tc-knob') as HTMLElement;
    parent.appendChild(this.el);
  }

  begin(id: number, x: number, y: number, bounds: DOMRect): void {
    const r = this.radius();
    this.id = id;
    // 받침이 화면 밖으로 나가지 않게 (가장자리에 손가락을 대도 조작 가능)
    this.cx = Math.min(bounds.right - r * 0.9, Math.max(bounds.left + r * 0.9, x));
    this.cy = Math.min(bounds.bottom - r * 0.9, Math.max(bounds.top + r * 0.9, y));
    this.el.classList.add('on');
    this.move(x, y);
  }

  move(x: number, y: number): void {
    const r = this.radius();
    let dx = x - this.cx;
    let dy = y - this.cy;
    const d = Math.hypot(dx, dy);
    // 손가락이 받침 밖으로 멀리 나가면 받침이 따라온다 (방향 전환이 끊기지 않게)
    if (d > r * 1.35) {
      const k = (d - r * 1.35) / d;
      this.cx += dx * k;
      this.cy += dy * k;
      dx = x - this.cx;
      dy = y - this.cy;
    }
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, r);
    const ux = dist > 1e-6 ? dx / dist : 0;
    const uy = dist > 1e-6 ? dy / dist : 0;
    const raw = clamped / r;
    // 데드존 밖에서 0 부터 다시 시작 → 미세한 손떨림 무시, 끝까지 밀면 1
    this.mag = raw <= this.deadZone ? 0 : Math.min(1, (raw - this.deadZone) / (1 - this.deadZone));
    this.x = ux * this.mag;
    this.y = -uy * this.mag;
    this.el.style.transform = `translate3d(${this.cx}px, ${this.cy}px, 0)`;
    this.knob.style.transform = `translate3d(${ux * clamped}px, ${uy * clamped}px, 0)`;
  }

  end(): void {
    this.id = null;
    this.x = this.y = this.mag = 0;
    this.el.classList.remove('on');
    this.el.style.transform = '';
    this.knob.style.transform = '';
  }
}

export class TouchInput {
  readonly root: HTMLElement;
  /** 이동 (화면 기준, 아날로그 0~1) */
  readonly move = { x: 0, y: 0 };
  /** 조준 방향 (화면 기준 단위 벡터) · 조준 중인지 · 사격 중인지 */
  readonly aim = { x: 0, y: 1, active: false, fire: false };
  /** 한 번이라도 조준했는지 (그 전에는 이동 방향을 조준 방향으로 씀) */
  hasAimed = false;

  onMelee: (() => void) | null = null;
  onReload: (() => void) | null = null;
  onSlot: ((i: 0 | 1) => void) | null = null;
  onPause: (() => void) | null = null;

  private readonly left: Stick;
  private readonly right: Stick;
  private readonly leftZone: HTMLElement;
  private readonly rightZone: HTMLElement;
  private readonly slotBtns: HTMLButtonElement[] = [];
  private readonly meleeBtn: HTMLButtonElement;
  private readonly reloadBtn: HTMLButtonElement;
  /** 버튼을 누르고 있는 손가락 (눌림 표시 해제용) */
  private readonly pressed = new Map<number, HTMLElement>();
  private readonly last: Record<string, string> = {};
  private readonly listeners: Array<[EventTarget, string, EventListener, AddEventListenerOptions?]> = [];
  private enabledState = false;
  /** 조준 사격 시작 문턱 (조이스틱을 이만큼 밀어야 쏜다 → 살짝 대기만 하면 조준만) */
  static readonly FIRE_THRESHOLD = 0.2;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'touch-ui';
    this.root.className = 'touch-ui';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="tc-zone left" aria-hidden="true"></div>
      <div class="tc-zone right" aria-hidden="true"></div>
      <div class="tc-hint left" data-en="Move">이동</div>
      <div class="tc-hint right" data-en="Aim · Fire">조준 · 사격</div>
      <button type="button" class="tc-btn tc-slot" data-slot="0" aria-label="총기 1" data-en-aria="Gun 1"><kbd>1</kbd><span class="n"></span><span class="a"></span><i class="bar"></i></button>
      <button type="button" class="tc-btn tc-slot" data-slot="1" aria-label="총기 2" data-en-aria="Gun 2"><kbd>2</kbd><span class="n"></span><span class="a"></span><i class="bar"></i></button>
      <button type="button" class="tc-btn tc-reload" aria-label="재장전" data-en-aria="Reload"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="18"/></svg><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg><span class="l" data-en="Reload">재장전</span></button>
      <button type="button" class="tc-btn tc-melee" aria-label="근접 공격" data-en-aria="Melee"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="18"/></svg><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14.2 20.6 2.4c1.6 3.4.4 7.6-3 10.4L11 17.2z"/><path d="M7.3 13.4l4.5 4.5-1.3 1.3-1.2-1.2-4.2 4.3-2.2-2.2 4.3-4.2-1.2-1.2z"/></svg><span class="n">근접</span><span class="a"></span></button>
      <button type="button" class="tc-btn tc-pause" aria-label="일시정지" data-en-aria="Pause"><i></i><i></i></button>`;
    parent.appendChild(this.root);
    applyStatic(this.root);

    this.leftZone = this.root.querySelector('.tc-zone.left') as HTMLElement;
    this.rightZone = this.root.querySelector('.tc-zone.right') as HTMLElement;
    const radius = () => Math.max(42, Math.min(64, Math.min(window.innerWidth, window.innerHeight) * 0.15));
    this.left = new Stick(this.root, 'left', radius, 0.12);
    this.right = new Stick(this.root, 'right', radius, 0.15);
    this.meleeBtn = this.root.querySelector('.tc-melee') as HTMLButtonElement;
    this.reloadBtn = this.root.querySelector('.tc-reload') as HTMLButtonElement;
    this.slotBtns.push(...this.root.querySelectorAll<HTMLButtonElement>('.tc-slot'));

    this.bindStick(this.leftZone, this.left);
    this.bindStick(this.rightZone, this.right);
    this.bindButton(this.meleeBtn, () => this.onMelee?.());
    this.bindButton(this.reloadBtn, () => this.onReload?.());
    this.slotBtns.forEach((b, i) => this.bindButton(b, () => this.onSlot?.(i as 0 | 1)));
    this.bindButton(this.root.querySelector('.tc-pause') as HTMLButtonElement, () => this.onPause?.());

    // 길게 누르기 메뉴 · 더블탭 확대 · 텍스트 선택 방지 (조작 영역 안에서만)
    this.on(this.root, 'contextmenu', (e) => e.preventDefault());
    this.on(this.root, 'touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    this.on(this.root, 'touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    // 창 이탈 · 화면 회전 · 탭 숨김 → 눌려 있던 입력 모두 해제 (손가락이 '붙은' 상태 방지)
    this.on(window, 'blur', () => this.reset());
    this.on(window, 'orientationchange', () => this.reset());
    // 주소창이 접히는 정도의 크기 변화는 무시하고, 가로/세로가 바뀔 때만 해제
    let portrait = window.innerHeight > window.innerWidth;
    this.on(window, 'resize', () => {
      const p = window.innerHeight > window.innerWidth;
      if (p !== portrait) { portrait = p; this.reset(); }
    });
    this.on(document, 'visibilitychange', () => { if (document.hidden) this.reset(); });
  }

  get enabled(): boolean {
    return this.enabledState;
  }

  /** 터치 조작 켜기/끄기 (끄면 화면에서 숨기고 입력 해제) */
  setEnabled(on: boolean): void {
    this.enabledState = on;
    if (!on) this.setVisible(false);
  }

  /** 플레이 중에만 보이게 (메뉴 · 보상 화면에서는 숨김) */
  setVisible(v: boolean): void {
    const show = v && this.enabledState;
    if (this.root.hidden === !show) return;
    this.root.hidden = !show;
    if (!show) this.reset();
  }

  /** 모든 손가락 입력 해제 */
  reset(): void {
    this.left.end();
    this.right.end();
    for (const el of this.pressed.values()) el.classList.remove('down');
    this.pressed.clear();
    this.sync();
  }

  /** 무기 칸 표시 (탄약 · 선택 무기 · 재장전 진행 · 근접 쿨다운) — 바뀐 값만 DOM 갱신 */
  setLoadout(slots: LoadoutSlot[], melee: LoadoutSlot, canReload: boolean): void {
    if (this.root.hidden) return;
    slots.forEach((s, i) => {
      const b = this.slotBtns[i];
      if (!b) return;
      this.set(`s${i}`, `${s.name}|${s.ammo}|${s.active}|${s.state}`, () => {
        (b.querySelector('.n') as HTMLElement).textContent = s.name;
        (b.querySelector('.a') as HTMLElement).textContent = s.ammo;
        b.classList.toggle('active', s.active);
        b.classList.toggle('reloading', s.state === 'reloading');
        const m = /^(\d+)\/(\d+)$/.exec(s.ammo);
        b.classList.toggle('low', !!m && +m[1] > 0 && +m[1] <= Math.max(1, +m[2] * 0.25));
        b.classList.toggle('empty', !!m && +m[1] === 0);
        b.setAttribute('aria-pressed', String(s.active));
      });
      this.set(`sb${i}`, String(Math.round((s.state === 'reloading' ? s.bar : 0) * 100)), (v) => (b.querySelector('.bar') as HTMLElement).style.width = `${v}%`);
    });
    const cur = slots.find((s) => s.active);
    const reloading = cur?.state === 'reloading';
    this.set('rl', `${reloading}|${canReload}|${Math.round((reloading ? cur!.bar : 0) * 50)}`, () => {
      this.reloadBtn.classList.toggle('reloading', reloading);
      this.reloadBtn.classList.toggle('need', canReload && !reloading);
      this.reloadBtn.style.setProperty('--p', String(reloading ? cur!.bar : 0));
    });
    this.set('ml', `${melee.name}|${melee.state}|${Math.round(melee.bar * 40)}|${melee.ammo}`, () => {
      (this.meleeBtn.querySelector('.n') as HTMLElement).textContent = melee.name;
      (this.meleeBtn.querySelector('.a') as HTMLElement).textContent = melee.state === 'ready' ? '' : melee.ammo;
      this.meleeBtn.classList.toggle('ready', melee.state === 'ready');
      this.meleeBtn.style.setProperty('--p', String(melee.bar));
    });
  }

  dispose(): void {
    for (const [t, type, fn, o] of this.listeners) t.removeEventListener(type, fn, o);
    this.listeners.length = 0;
    this.root.remove();
  }

  // ── 내부

  private bindStick(zone: HTMLElement, stick: Stick): void {
    this.on(zone, 'pointerdown', (e) => {
      const ev = e as PointerEvent;
      if (stick.id !== null) return; // 이 조이스틱은 이미 다른 손가락이 쓰는 중
      ev.preventDefault();
      try { zone.setPointerCapture(ev.pointerId); } catch { /* 이미 해제된 포인터 */ }
      stick.begin(ev.pointerId, ev.clientX, ev.clientY, zone.getBoundingClientRect());
      this.sync();
    });
    this.on(zone, 'pointermove', (e) => {
      const ev = e as PointerEvent;
      if (ev.pointerId !== stick.id) return;
      ev.preventDefault();
      stick.move(ev.clientX, ev.clientY);
      this.sync();
    });
    const end = (e: Event) => {
      if ((e as PointerEvent).pointerId !== stick.id) return;
      stick.end();
      this.sync();
    };
    this.on(zone, 'pointerup', end);
    this.on(zone, 'pointercancel', end);
    this.on(zone, 'lostpointercapture', end);
  }

  private bindButton(b: HTMLButtonElement, fn: () => void): void {
    this.on(b, 'pointerdown', (e) => {
      const ev = e as PointerEvent;
      ev.preventDefault(); // 포커스 이동 · 클릭 지연 방지
      ev.stopPropagation();
      this.pressed.set(ev.pointerId, b);
      b.classList.add('down');
      fn();
    });
    const release = (e: Event) => {
      const id = (e as PointerEvent).pointerId;
      const el = this.pressed.get(id);
      if (el) { el.classList.remove('down'); this.pressed.delete(id); }
    };
    this.on(b, 'pointerup', release);
    this.on(b, 'pointercancel', release);
    this.on(b, 'pointerleave', release);
    // 키보드 · 보조기기로 버튼을 누른 경우 (pointerdown 없이 click 만 옴)
    this.on(b, 'click', (e) => { if ((e as MouseEvent).detail === 0) fn(); });
  }

  /** 조이스틱 값을 외부에 공개하는 값으로 정리 */
  private sync(): void {
    this.move.x = this.left.x;
    this.move.y = this.left.y;
    const r = this.right;
    this.aim.active = r.id !== null && r.mag > 0;
    if (this.aim.active) {
      const m = Math.hypot(r.x, r.y);
      this.aim.x = r.x / m;
      this.aim.y = r.y / m;
      this.hasAimed = true;
    }
    // 손을 떼면 사격만 멈추고 마지막 조준 방향은 유지
    this.aim.fire = r.id !== null && r.mag >= TouchInput.FIRE_THRESHOLD;
  }

  private set(key: string, v: string, apply: (v: string) => void): void {
    if (this.last[key] === v) return;
    this.last[key] = v;
    apply(v);
  }

  private on(t: EventTarget, type: string, fn: EventListener, o?: AddEventListenerOptions): void {
    t.addEventListener(type, fn, o);
    this.listeners.push([t, type, fn, o]);
  }
}
