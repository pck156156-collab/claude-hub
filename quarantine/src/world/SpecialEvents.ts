/**
 * 지역 특수 이벤트 (3차): 기존 맵 그대로, 웨이브 시작 때 확률로 한 가지 상황이 생긴다.
 * 맵별 환경 위험(EnvironmentEvents: 증기 · 스파크 · 가스)과는 별개 — 그 시스템은 바닥 범위 피해, 이쪽은 웨이브 전체 상황.
 *
 * 규칙 (수치는 SPECIAL_EVENTS 데이터로 조정)
 * - 웨이브 3부터, 일반 웨이브 시작 때 25% 확률. 동시에 1개만. 보스 웨이브(5 · 10 · …)에는 새로 시작하지 않음
 *   (보스 웨이브가 시작되면 남은 이벤트도 바로 끝냄 — 지속시간이 웨이브(60초)보다 짧아 보통은 이미 끝나 있다)
 * - 남은 시간은 게임 로직 스텝(step)에서만 줄어든다 → 일시정지 · 레벨업 · 탈출 선택 중에는 멈춤
 * - 끝나면 환경(안개 · 조명 · 생성 배율 · 특수 좀비 비율)을 원래 값으로 되돌리고, 임시 오브젝트(보급 상자)를 정리
 * - 공격 판정 · 충돌 범위는 어떤 이벤트도 바꾸지 않는다 (안개 · 정전은 화면 표현만)
 */
import * as THREE from 'three';
import { L } from '../ui/i18n';

export type SpecialKind = 'fog' | 'horde' | 'blackout' | 'supply' | 'mutation';
export const SPECIAL_KINDS: SpecialKind[] = ['fog', 'horde', 'blackout', 'supply', 'mutation'];

export interface SpecialDef {
  duration: number;
  weight: number;
  title: string;
  ko: string;
  en: string;
}

export const SPECIAL_EVENTS = {
  /** 이 웨이브부터 발생 가능 */
  minWave: 3,
  /** 일반 웨이브 시작 때 발생 확률 */
  chance: 0.25,
  /** 같은 이벤트가 연달아 나오지 않게 (직전 이벤트 가중치 배율) */
  repeatMul: 0.25,
  /** 웨이브 시작 → 이벤트 시작까지 (웨이브 알림과 경고가 겹치지 않게, 게임 시간) */
  startDelay: 3.5,
  /** 효과가 서서히 들어오고 빠지는 시간 (초) */
  fade: 2,
  defs: {
    fog: { duration: 35, weight: 1, title: 'INFECTED FOG', ko: '감염 안개 — 먼 곳이 보이지 않습니다', en: 'Infected fog — long-range visibility reduced' },
    horde: { duration: 30, weight: 1, title: 'HORDE SURGE', ko: '좀비 폭주 — 30초 동안 출현 급증 · 버티면 보상', en: 'Horde surge — spawns spike for 30 s · hold out for a reward' },
    blackout: { duration: 35, weight: 1, title: 'BLACKOUT', ko: '정전 — 주변이 어두워집니다', en: 'Blackout — the area goes dark' },
    supply: { duration: 40, weight: 1, title: 'SUPPLY DROP', ko: '보급품 투하 — 상자에 다가가 획득', en: 'Supply drop — reach the crate to collect' },
    mutation: { duration: 30, weight: 1, title: 'MUTATION ALERT', ko: '변이 경보 — 특수 감염체 출현 증가', en: 'Mutation alert — more special infected' },
  } as Record<SpecialKind, SpecialDef>,
  /**
   * 감염 안개: 카메라 → 플레이어 거리(약 17.5m, 세로 화면은 더 멂) 기준 상대값.
   * 플레이어 주변은 약간만 흐리고 화면 위쪽(먼 곳, 카메라에서 ~28m)은 거의 가린다.
   * (밸런스 조정 전 고정값 5 ~ 24m 는 플레이어까지 66% 가려 화면 전체가 뿌옇게 됐음)
   */
  fog: { nearOff: -2.5, farOff: 12, color: 0x56604a },
  /**
   * 좀비 폭주: 생성 간격 배율 · 동시 최대 수 배율 · 절대 상한 (저사양 / 일반).
   * 봇 시뮬레이션: 0.42 · 1.4 는 웨이브 6~9 에서 받은 피해 ×3.6 (보상 증가 없음) → 완화
   */
  horde: { intervalMul: 0.6, maxAliveMul: 1.3, capLow: 28, cap: 40 },
  /** 정전: 환경광 · 해 밝기 배율 (최소 시인성 유지), 손전등 바닥 빛 */
  blackout: { light: 0.38, flashlight: 0.55 },
  /**
   * 보급품: 생성 거리 · 획득 반경 · 보상.
   * 회복은 최대 체력 비율(최소 healMin), 경험치 · 크레딧은 웨이브에 비례 (웨이브 하나 ≈ 200 CR 기준 소량)
   */
  supply: { minDist: 4.5, maxDist: 8.5, pickRadius: 1.6, healPct: 0.3, healMin: 30, xp: 30, xpPerWave: 12, credits: 30, creditsPerWave: 4 },
  /**
   * 변이 경보: 특수 좀비 가중치 배율 · 종류별 동시 상한 추가 · 엘리트 확률 배율.
   * (조정 전 가중치 ×2.4 만으로는 종류별 상한에 막혀 특수 좀비 +30~40% 뿐, 위협 차이가 거의 없었음)
   */
  mutation: { specialMul: 3, capBonus: 1, eliteMul: 1.5 },
  /**
   * 생존 보상: 위험 이벤트(안개 · 폭주 · 정전 · 변이)를 끝까지 버티면 크레딧 (보스 웨이브로 끊기거나 사망하면 없음).
   * 기본 전투 크레딧이 아니므로 위험 보너스 배율은 붙지 않고, 사망해도 계약 보상처럼 그대로 지급
   */
  clear: { fog: 25, horde: 45, blackout: 25, mutation: 40, perWave: 3 } as Record<Exclude<SpecialKind, 'supply'>, number> & { perWave: number },
};

/** 위험 이벤트 생존 보상 크레딧 (보급품은 0) */
export function specialClearCredits(kind: SpecialKind, wave: number): number {
  if (kind === 'supply') return 0;
  const C = SPECIAL_EVENTS.clear;
  return Math.round(C[kind] + C.perWave * Math.max(1, wave));
}

/** 보급품 보상 (웨이브 비례) */
export function supplyReward(wave: number, maxHealth: number): { heal: number; xp: number; credits: number } {
  const S = SPECIAL_EVENTS.supply, w = Math.max(1, wave);
  return { heal: Math.max(S.healMin, Math.round(maxHealth * S.healPct)), xp: Math.round(S.xp + S.xpPerWave * w), credits: Math.round(S.credits + S.creditsPerWave * w) };
}

export const specialTitle = (k: SpecialKind) => SPECIAL_EVENTS.defs[k].title;
export const specialText = (k: SpecialKind) => L(SPECIAL_EVENTS.defs[k].ko, SPECIAL_EVENTS.defs[k].en);

/** 보스 웨이브인지 (보스 설정과 같은 규칙) */
export function isBossWave(wave: number, firstWave: number, every: number): boolean {
  return wave >= firstWave && (wave - firstWave) % every === 0;
}

/** 이 웨이브 시작에 이벤트를 새로 시작할 수 있는지 */
export function canStartSpecial(wave: number, bossWave: boolean, active: boolean): boolean {
  return wave >= SPECIAL_EVENTS.minWave && !bossWave && !active;
}

/** 가중치로 종류 고르기 (직전 종류는 덜 나오게) */
export function pickSpecial(rng: () => number, last: SpecialKind | null, allowed: (k: SpecialKind) => boolean = () => true): SpecialKind | null {
  let total = 0;
  const w = SPECIAL_KINDS.map((k) => {
    const v = allowed(k) ? SPECIAL_EVENTS.defs[k].weight * (k === last ? SPECIAL_EVENTS.repeatMul : 1) : 0;
    total += v;
    return v;
  });
  if (total <= 0) return null;
  let r = rng() * total;
  for (let i = 0; i < SPECIAL_KINDS.length; i++) { r -= w[i]; if (r <= 0 && w[i] > 0) return SPECIAL_KINDS[i]; }
  return SPECIAL_KINDS[w.findIndex((v) => v > 0)];
}

/** Game 이 연결하는 효과 (환경 · 적 생성 · 보급 상자) */
export interface SpecialHooks {
  /** 효과 세기 0~1 (서서히 들어오고 빠짐). 0 이면 원래 상태로 */
  apply(kind: SpecialKind, k: number): void;
  /** 시작 · 끝 (알림 · HUD · 임시 오브젝트) */
  onStart(kind: SpecialKind): void;
  onEnd(kind: SpecialKind, reason: 'time' | 'boss' | 'reset'): void;
  /** 이벤트 진행 중 매 스텝 (보급 상자 획득 판정 등) */
  onTick?(kind: SpecialKind, dt: number): void;
}

export class SpecialEvents {
  kind: SpecialKind | null = null;
  remaining = 0;
  duration = 0;
  last: SpecialKind | null = null;
  /** 통계 (테스트 · 디버그) */
  stats = { started: 0, ended: 0, skippedBoss: 0 };
  enabled = true;
  rng: () => number = Math.random;

  constructor(private readonly hooks: SpecialHooks) {}

  /** 웨이브 시작 때 정해져 곧 시작할 이벤트 (startDelay 뒤) */
  pending: SpecialKind | null = null;
  private pendingT = 0;

  /** 진행 중이거나 곧 시작 (동시에 1개 판단에 사용) */
  get active(): boolean { return this.kind !== null || this.pending !== null; }

  /** 현재 효과 세기 (시작 · 끝 페이드) */
  get strength(): number {
    if (!this.kind) return 0;
    const f = SPECIAL_EVENTS.fade;
    return Math.max(0, Math.min(1, (this.duration - this.remaining) / f, this.remaining / f));
  }

  /** 웨이브 시작 때 (Game.waves.onWaveStart) */
  onWave(wave: number, bossWave: boolean, allowed?: (k: SpecialKind) => boolean): void {
    // 보스 웨이브: 남은 이벤트가 있으면 끝내고(보스 등장과 겹치지 않게) 새로 시작하지 않음
    if (bossWave) { this.pending = null; if (this.kind) this.end('boss'); this.stats.skippedBoss++; return; }
    if (!this.enabled || !canStartSpecial(wave, bossWave, this.active)) return;
    if (this.rng() >= SPECIAL_EVENTS.chance) return;
    const k = pickSpecial(this.rng, this.last, allowed);
    if (k) { this.pending = k; this.pendingT = SPECIAL_EVENTS.startDelay; }
  }

  /** 지정 이벤트 바로 시작 (테스트 · 디버그). 이미 진행 중이면 무시 → 동시에 1개 */
  start(kind: SpecialKind): boolean {
    if (this.kind) return false;
    this.pending = null;
    this.kind = kind;
    this.duration = this.remaining = SPECIAL_EVENTS.defs[kind].duration;
    this.last = kind;
    this.stats.started++;
    this.hooks.onStart(kind);
    this.hooks.apply(kind, 0);
    return true;
  }

  /** 게임 로직 스텝에서만 호출 (일시정지 · 레벨업 · 탈출 선택 중에는 멈춤) */
  step(dt: number): void {
    if (this.pending && !this.kind) {
      this.pendingT -= dt;
      if (this.pendingT <= 0) this.start(this.pending);
      return;
    }
    const k = this.kind;
    if (!k) return;
    this.remaining = Math.max(0, this.remaining - dt);
    this.hooks.apply(k, this.strength);
    this.hooks.onTick?.(k, dt);
    if (this.remaining <= 0 && this.kind === k) this.end('time');
  }

  /** 끝: 환경 원상 복구 · 임시 오브젝트 정리 */
  end(reason: 'time' | 'boss' | 'reset' = 'time'): void {
    const k = this.kind;
    if (!k) return;
    this.kind = null;
    this.remaining = 0;
    this.hooks.apply(k, 0);
    this.stats.ended++;
    this.hooks.onEnd(k, reason);
  }

  reset(): void {
    this.pending = null;
    this.end('reset');
    this.last = null;
    this.stats = { started: 0, ended: 0, skippedBoss: 0 };
  }
}

/**
 * 보급 상자 (보급품 투하). 메시 한 벌을 만들어 두고 다시 쓴다 (이벤트마다 새로 만들지 않음 · 끝나면 장면에서 뺌).
 * 위로 뻗는 연한 빛기둥으로 멀리서도 위치를 알 수 있게 한다 (빛 · 그림자 추가 없음 → 저사양 부담 없음).
 */
export class SupplyCrate {
  readonly group = new THREE.Group();
  private readonly beam: THREE.Mesh;
  private t = 0;
  active = false;

  constructor(private readonly scene: THREE.Scene) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.62, 0.62), new THREE.MeshStandardMaterial({ color: 0x55613a, roughness: 0.8 }));
    box.position.y = 0.31;
    box.castShadow = true;
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.14, 0.64), new THREE.MeshStandardMaterial({ color: 0xd8b13a, roughness: 0.6, emissive: 0x3a2a00 }));
    band.position.y = 0.36;
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.08), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    cross.position.set(0, 0.63, 0);
    const cross2 = cross.clone();
    cross2.rotation.y = Math.PI / 2;
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.32, 9, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd25a, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }),
    );
    this.beam.position.y = 4.5;
    this.group.add(box, band, cross, cross2, this.beam);
    this.group.name = 'supply-crate';
  }

  place(x: number, z: number): void {
    this.group.position.set(x, 0, z);
    this.t = 0;
    this.active = true;
    if (!this.group.parent) this.scene.add(this.group);
  }

  update(dt: number): void {
    if (!this.active) return;
    this.t += dt;
    (this.beam.material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.1 * Math.sin(this.t * 4);
    this.group.rotation.y = Math.sin(this.t * 0.8) * 0.15;
  }

  remove(): void {
    this.active = false;
    this.group.removeFromParent();
  }

  dispose(): void {
    this.remove();
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  }
}

/**
 * 정전 손전등: 플레이어 앞 바닥에 비치는 부채꼴 빛 (가산 혼합 평면 1장 — 실제 광원을 늘리지 않아 셰이더 재컴파일 · 저사양 비용 없음).
 */
export class Flashlight {
  readonly mesh: THREE.Mesh;
  constructor(private readonly scene: THREE.Scene) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 128;
    const g = c.getContext('2d');
    if (g) {
      // 캔버스 위쪽(y=0)이 판의 캐릭터 쪽 끝(z=0, v=1)에 붙는다 → 꼭짓점(빛이 나오는 곳)을 위에, 넓게 퍼지는 쪽을 아래에
      // (예전에는 반대로 그려 캐릭터 앞이 넓고 멀수록 좁아지는, 거꾸로 된 빛이었다)
      const grd = g.createRadialGradient(32, 0, 4, 32, 0, 128);
      grd.addColorStop(0, 'rgba(255,240,200,0.95)');
      grd.addColorStop(0.6, 'rgba(255,230,180,0.35)');
      grd.addColorStop(1, 'rgba(255,220,160,0)');
      g.fillStyle = grd;
      g.beginPath(); g.moveTo(32, 0); g.lineTo(0, 128); g.lineTo(64, 128); g.closePath(); g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.PlaneGeometry(4.2, 9);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, 4.5);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    this.mesh.position.y = 0.04;
    this.mesh.renderOrder = 2;
    this.mesh.name = 'event-flashlight';
  }

  set(k: number, x: number, z: number, yaw: number): void {
    const m = this.mesh.material as THREE.MeshBasicMaterial;
    m.opacity = k * SPECIAL_EVENTS.blackout.flashlight;
    if (k <= 0.001) { this.mesh.removeFromParent(); return; }
    if (!this.mesh.parent) this.scene.add(this.mesh);
    this.mesh.position.x = x;
    this.mesh.position.z = z;
    this.mesh.rotation.y = yaw;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    const m = this.mesh.material as THREE.MeshBasicMaterial;
    m.map?.dispose();
    m.dispose();
  }
}
