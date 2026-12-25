import * as THREE from 'three';
import { HitInfo } from '../combat/Damageable';
import { DangerZone, Zombie, ZombieState, emptyZone, zoneContains } from '../enemies/Zombie';
import { ENV_EVENT_RULES, EnvEventDef } from './maps/MapDefs';
import type { World } from './World';

export type EnvPhase = 'idle' | 'warn' | 'active';

/** 게임이 알아야 할 사건 (이펙트 · 소리) */
export interface EnvEventHooks {
  onWarn?(def: EnvEventDef, zone: DangerZone): void;
  onBurst?(def: EnvEventDef, zone: DangerZone): void;
  onActiveTick?(def: EnvEventDef, zone: DangerZone, dt: number): void;
  onEnd?(def: EnvEventDef): void;
}

export interface EnvEventTargets {
  player: { position: THREE.Vector3; isAlive(): boolean; receiveAttack(h: HitInfo): boolean };
  zombies: readonly Zombie[];
  boss: Zombie | null;
  /** 좀비 피해 후 처치 처리 (일반 처치 · 경험치 규칙과 같게) */
  notifyDamaged(z: Zombie): void;
}

/**
 * 맵별 환경 이벤트 (공통 시스템). 맵 정의(def.event)와 발생 지점(world.eventSites)만 다르다.
 * 순서: 대기(무작위 간격) → 경고(바닥에 실제 피해 범위 표시) → 방출(순간 피해) 또는 지속(0.5초마다 피해) → 대기
 * - 피해 판정은 바닥 표시와 같은 범위(zoneContains)를 쓴다. 플레이어 중심이 범위 안이면 피해
 * - 좀비도 피해를 입고, 이 피해로 죽으면 일반 처치와 같이 처리 (처치 수 · 경험치 결정)
 * - 게임 로직 스텝에서만 진행 → 일시정지 · 레벨업 화면 · 게임 오버 중에는 멈춘다
 * - 보스전: 간격 늘림, 보스가 공격 동작 중이면 시작을 미룸, 플레이어가 이미 서 있는 지점은 고르지 않음
 */
export class EnvironmentEvents {
  phase: EnvPhase = 'idle';
  private timer = 0;
  private tick = 0;
  /** 지금 이벤트 지점 번호 (-1 = 없음) */
  currentSite = -1;
  private lastSite = -1;
  readonly zone: DangerZone = emptyZone();
  private def: EnvEventDef | null = null;
  private sites: { x: number; z: number; yaw: number }[] = [];
  private attackId = -1000000;
  private readonly hit: HitInfo = { damage: 0, point: new THREE.Vector3(), direction: new THREE.Vector3(), sourceId: 'env', attackId: 0, knockback: 0, special: true };
  hooks: EnvEventHooks = {};
  /** 사용 안 함 (테스트 · 설정) */
  enabled = true;
  /** 통계 (테스트 · 디버그) */
  stats = { started: 0, deferred: 0, playerHits: 0, playerDamage: 0, zombieHits: 0, zombieKills: 0 };

  /** 맵이 바뀌면 호출: 이벤트 정의 · 지점 교체, 상태 초기화 */
  setWorld(world: World): void {
    this.def = world.def.event;
    this.sites = world.eventSites.slice();
    this.reset();
  }

  reset(): void {
    this.phase = 'idle';
    this.timer = ENV_EVENT_RULES.firstDelay;
    this.tick = 0;
    this.currentSite = -1;
    this.lastSite = -1;
    this.stats = { started: 0, deferred: 0, playerHits: 0, playerDamage: 0, zombieHits: 0, zombieKills: 0 };
  }

  get kind(): string {
    return this.def?.kind ?? 'none';
  }

  get siteCount(): number {
    return this.sites.length;
  }

  /** 지금 표시할 위험 범위 (경고 · 지속 중) */
  activeZone(out: DangerZone[]): void {
    if (this.phase === 'idle' || !this.def) return;
    out.push(this.zone);
  }

  /** 지정 지점에서 바로 경고 시작 (테스트 · 디버그) */
  trigger(siteIndex: number): void {
    if (!this.def || !this.sites.length) return;
    this.begin(Math.max(0, Math.min(this.sites.length - 1, siteIndex)));
  }

  step(dt: number, t: EnvEventTargets): void {
    const def = this.def;
    if (!def || !this.sites.length || !this.enabled) return;
    this.timer -= dt;
    if (this.phase === 'idle') {
      if (this.timer > 0) return;
      // 보스가 공격 동작 중이면 미룸 (보스 예고 + 이벤트 예고가 겹쳐 피할 수 없는 상황 방지)
      if (t.boss && ENV_EVENT_RULES.deferWhileBossAttacks && t.boss.state === ZombieState.Special) { this.timer = 1; this.stats.deferred++; return; }
      const idx = this.pickSite(t);
      if (idx < 0) { this.timer = 1.5; this.stats.deferred++; return; }
      this.begin(idx);
      return;
    }
    const z = this.zone;
    if (this.phase === 'warn') {
      z.progress = Math.min(1, 1 - this.timer / def.warn);
      if (this.timer > 0) return;
      if (def.active <= 0) {
        // 순간 방출 (전기 스파크)
        this.damageInZone(def.burstDamage, t);
        this.hooks.onBurst?.(def, z);
        this.finish(t);
      } else {
        this.phase = 'active';
        this.timer = def.active;
        this.tick = 0;
        z.mode = 'active';
        z.progress = 1;
        this.hooks.onBurst?.(def, z);
      }
      return;
    }
    // 지속 (증기 · 가스): 0.5초마다 피해
    this.hooks.onActiveTick?.(def, z, dt);
    this.tick -= dt;
    if (this.tick <= 0) {
      this.tick += 0.5;
      this.damageInZone(def.dps * 0.5, t);
    }
    if (this.timer <= 0) this.finish(t);
  }

  private begin(idx: number): void {
    const def = this.def!;
    const s = this.sites[idx];
    this.currentSite = idx;
    this.lastSite = idx;
    this.phase = 'warn';
    this.timer = def.warn;
    const z = this.zone;
    z.shape = def.shape === 'lane' ? 'lane' : 'circle';
    z.x = s.x;
    z.z = s.z;
    z.yaw = s.yaw;
    z.radius = def.shape === 'lane' ? def.length : def.radius;
    z.half = def.halfWidth;
    z.progress = 0;
    z.mode = 'warn';
    z.color = def.color;
    this.stats.started++;
    this.hooks.onWarn?.(def, z);
  }

  private finish(t: EnvEventTargets): void {
    const def = this.def!;
    this.phase = 'idle';
    const [a, b] = def.interval;
    this.timer = (a + Math.random() * (b - a)) * (t.boss ? def.bossIntervalMul : 1);
    this.hooks.onEnd?.(def);
  }

  /** 다음 지점: 플레이어 근처(22m 안) 우선, 같은 지점 연속 금지, 보스전에서는 플레이어가 이미 들어가 있는 지점 제외 */
  private pickSite(t: EnvEventTargets): number {
    const p = t.player.position;
    const cand: number[] = [];
    const tmp = emptyZone();
    for (let i = 0; i < this.sites.length; i++) {
      if (i === this.lastSite && this.sites.length > 1) continue;
      const s = this.sites[i];
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d > 22) continue;
      if (t.boss && ENV_EVENT_RULES.avoidPlayerSiteDuringBoss) {
        Object.assign(tmp, this.zone, { x: s.x, z: s.z, yaw: s.yaw, shape: this.def!.shape === 'lane' ? 'lane' : 'circle', radius: this.def!.shape === 'lane' ? this.def!.length : this.def!.radius, half: this.def!.halfWidth });
        if (zoneContains(tmp, p.x, p.z) || d < 3) continue;
      }
      cand.push(i);
    }
    if (cand.length) return cand[Math.floor(Math.random() * cand.length)];
    // 근처 지점이 없으면 (지점이 흩어진 맵) 가장 가까운 다른 지점
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < this.sites.length; i++) {
      if (i === this.lastSite && this.sites.length > 1) continue;
      const s = this.sites[i];
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (t.boss && ENV_EVENT_RULES.avoidPlayerSiteDuringBoss && d < (this.def!.shape === 'lane' ? this.def!.length : this.def!.radius) + 3) continue;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  private damageInZone(amount: number, t: EnvEventTargets): void {
    const def = this.def!;
    const z = this.zone;
    const h = this.hit;
    const p = t.player.position;
    if (t.player.isAlive() && zoneContains(z, p.x, p.z)) {
      h.damage = amount;
      h.point.set(p.x, 1, p.z);
      h.direction.set(p.x - z.x, 0, p.z - z.z).normalize();
      h.sourceId = `env:${def.kind}`;
      if (t.player.receiveAttack(h)) { this.stats.playerHits++; this.stats.playerDamage += amount; }
    }
    // 좀비: 같은 범위, 피해 배율 적용. 틱마다 새 공격 ID (같은 틱 중복 없음)
    const id = this.attackId--;
    for (const zb of t.zombies) {
      if (!zb.alive || !zb.canBeHit() || !zoneContains(z, zb.position.x, zb.position.z)) continue;
      h.damage = amount * def.zombieDamageMul;
      h.point.set(zb.position.x, 1, zb.position.z);
      h.direction.set(zb.position.x - z.x, 0, zb.position.z - z.z).normalize();
      h.attackId = id;
      h.knockback = def.kind === 'spark' ? 2 : 0.6;
      zb.takeDamage(h);
      this.stats.zombieHits++;
      if (!zb.alive) this.stats.zombieKills++;
      t.notifyDamaged(zb);
    }
  }
}
