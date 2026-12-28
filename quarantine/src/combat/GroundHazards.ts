import * as THREE from 'three';
import { fxTexture } from '../effects/FxTextures';
import { HitInfo } from './Damageable';
import { DangerZone } from '../enemies/Zombie';

/**
 * 바닥 지속 위험 지역 (객체 풀): 보스 독성 장판(플레이어 피해) · 소이탄 화염 지대(좀비 피해).
 *
 * 판정 규칙
 * - 고정 주기(tick 초)마다 한 번 판정. 누적 시간으로 세므로 프레임 수(30 · 60 · 120fps)와 무관하게 같은 피해
 * - 독성: 겹친 장판이 여러 개여도 주기마다 한 번만 (가장 센 장판 피해). 플레이어 중심이 원 안이면 피해
 * - 독성 장판은 생성 직전 delay 초 동안 경고(녹색 원 채움)만 보이고 피해 없음. 주인 보스가 그 사이 죽으면 취소
 * - 동시에 있을 수 있는 독성 장판 수 제한(maxPools) → 안전 공간 확보. 넘치면 가장 오래된 장판이 먼저 사라짐
 * - 화염: 주기마다 원 안의 좀비 모두에게 피해 (보스 포함)
 */
export type HazardKind = 'toxic' | 'fire';

interface Hazard {
  active: boolean;
  kind: HazardKind;
  x: number; z: number; radius: number;
  /** 경고 남은 시간 (0 이면 활성) */
  delay: number; delayMax: number;
  life: number; lifeMax: number;
  dps: number;
  ownerId: number;
  born: number;
}

export interface HazardTarget {
  readonly position: THREE.Vector3;
  isAlive(): boolean;
  receiveAttack(hit: HitInfo): boolean;
}
export interface HazardVictim {
  readonly position: THREE.Vector3;
  readonly alive: boolean;
  readonly id: number;
  takeDamage(hit: HitInfo): void;
}

const CAPACITY = 12;
export const TOXIC_TICK = 0.5;
export const FIRE_TICK = 0.5;
let nextHazardAttack = 3_000_000;

export class GroundHazards {
  private readonly list: Hazard[] = [];
  private readonly fireMeshes: THREE.Mesh[] = [];
  private toxicAcc = 0;
  private toxicWas = false;
  private fireAcc = 0;
  private clock = 0;
  private readonly hit: HitInfo = { damage: 0, point: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, 1), sourceId: '' };
  /** 통계 (테스트) */
  stats = { toxicTicks: 0, toxicHits: 0, toxicDamage: 0, fireTicks: 0, fireHits: 0, spawned: 0, cancelled: 0, evicted: 0 };
  /** 저사양(모바일) 표시: 화염 일렁임 생략 */
  lowFx = false;

  constructor(private readonly scene: THREE.Scene) {
    for (let i = 0; i < CAPACITY; i++) {
      this.list.push({ active: false, kind: 'toxic', x: 0, z: 0, radius: 1, delay: 0, delayMax: 0, life: 0, lifeMax: 0, dps: 0, ownerId: -1, born: 0 });
    }
    const geo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
    for (let i = 0; i < CAPACITY; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff7a20, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.visible = false;
      m.renderOrder = 2;
      m.frustumCulled = false;
      scene.add(m);
      this.fireMeshes.push(m);
    }
    this.initToxic();
  }

  /** 독성 장판 그림 (Higgsfield 산성액 웅덩이). 텍스처가 없으면(?fx=old) 바닥 경고 원만 */
  private readonly toxicMeshes: THREE.Mesh[] = [];
  private toxicTex: THREE.Texture | null = null;
  private initToxic(): void {
    this.toxicTex = fxTexture('acidPool');
    if (!this.toxicTex) return;
    const geo = new THREE.PlaneGeometry(2.3, 2.3).rotateX(-Math.PI / 2);
    for (let i = 0; i < CAPACITY; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.toxicTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.visible = false;
      m.renderOrder = 2;
      m.frustumCulled = false;
      this.scene.add(m);
      this.toxicMeshes.push(m);
    }
  }

  get activeToxic(): number { return this.list.filter((h) => h.active && h.kind === 'toxic').length; }
  get activeFire(): number { return this.list.filter((h) => h.active && h.kind === 'fire').length; }

  private slot(kind: HazardKind, max: number): Hazard {
    const same = this.list.filter((h) => h.active && h.kind === kind);
    if (same.length >= max) {
      // 가장 오래된 같은 종류를 내림 (안전 공간 유지)
      const old = same.reduce((a, b) => (a.born <= b.born ? a : b));
      old.active = false;
      this.stats.evicted++;
    }
    const free = this.list.find((h) => !h.active);
    if (free) return free;
    const old = this.list.reduce((a, b) => (a.born <= b.born ? a : b));
    old.active = false;
    this.stats.evicted++;
    return old;
  }

  spawnToxic(ownerId: number, x: number, z: number, radius: number, delay: number, duration: number, dps: number, maxPools: number): void {
    const h = this.slot('toxic', maxPools);
    Object.assign(h, { active: true, kind: 'toxic', x, z, radius, delay, delayMax: Math.max(0.01, delay), life: duration, lifeMax: duration, dps, ownerId, born: this.clock });
    this.stats.spawned++;
  }

  spawnFire(x: number, z: number, radius: number, duration: number, dps: number, maxFires = 3): void {
    const h = this.slot('fire', maxFires);
    Object.assign(h, { active: true, kind: 'fire', x, z, radius, delay: 0, delayMax: 0.01, life: duration, lifeMax: duration, dps, ownerId: -1, born: this.clock });
    this.stats.spawned++;
  }

  /** 주인 보스가 죽으면 아직 경고 중인 장판 취소 (이미 생긴 장판은 남은 시간만큼 유지) */
  cancelPending(ownerId: number): void {
    for (const h of this.list) if (h.active && h.ownerId === ownerId && h.delay > 0) { h.active = false; this.stats.cancelled++; }
  }

  step(dt: number, player: HazardTarget, zombies: readonly HazardVictim[], onDamaged?: (z: HazardVictim) => void): void {
    this.clock += dt;
    let anyToxic = false;
    let anyFire = false;
    // 경고가 이번 스텝 중간에 끝났으면 남은 시간만큼은 이미 활성으로 센다 (프레임 길이와 무관하게 같은 시각에 판정)
    let carry = 0;
    for (const h of this.list) {
      if (!h.active) continue;
      let used = dt;
      if (h.delay > 0) {
        h.delay -= dt;
        if (h.delay > 0) continue;
        used = -h.delay;
        h.delay = 0;
        if (h.kind === 'toxic') carry = Math.max(carry, used);
      }
      h.life -= used;
      if (h.life <= 0) { h.active = false; continue; }
      if (h.kind === 'toxic') anyToxic = true; else anyFire = true;
    }
    // 독성: 고정 주기 판정 (활성 장판이 없으면 누적하지 않음 → 장판이 생긴 뒤 첫 판정까지 tick 초)
    if (anyToxic) {
      this.toxicAcc += this.toxicWas ? dt : carry || dt;
      this.toxicWas = true;
      while (this.toxicAcc >= TOXIC_TICK) {
        this.toxicAcc -= TOXIC_TICK;
        this.stats.toxicTicks++;
        let worst = 0;
        if (player.isAlive()) {
          for (const h of this.list) {
            if (!h.active || h.kind !== 'toxic' || h.delay > 0) continue;
            if (Math.hypot(player.position.x - h.x, player.position.z - h.z) <= h.radius) worst = Math.max(worst, h.dps * TOXIC_TICK);
          }
        }
        if (worst > 0) {
          const hit = this.hit;
          hit.damage = worst;
          hit.point.copy(player.position);
          hit.direction.set(0, 0, 1);
          hit.sourceId = 'hazard:toxic';
          hit.special = true;
          hit.attackId = nextHazardAttack++;
          if (player.receiveAttack(hit)) { this.stats.toxicHits++; this.stats.toxicDamage += worst; }
          hit.attackId = undefined;
        }
      }
    } else { this.toxicAcc = 0; this.toxicWas = false; }
    if (anyFire) {
      this.fireAcc += dt;
      while (this.fireAcc >= FIRE_TICK) {
        this.fireAcc -= FIRE_TICK;
        this.stats.fireTicks++;
        const id = nextHazardAttack++;
        for (const z of zombies) {
          if (!z.alive) continue;
          let dmg = 0;
          for (const h of this.list) {
            if (!h.active || h.kind !== 'fire') continue;
            if (Math.hypot(z.position.x - h.x, z.position.z - h.z) <= h.radius) dmg = Math.max(dmg, h.dps * FIRE_TICK);
          }
          if (dmg <= 0) continue;
          const hit = this.hit;
          hit.damage = dmg;
          hit.point.copy(z.position).setY(1);
          hit.direction.set(0, 0, 0);
          hit.sourceId = 'tactical:incendiary';
          hit.knockback = 0;
          hit.attackId = id;
          z.takeDamage(hit);
          onDamaged?.(z);
          hit.knockback = undefined;
          hit.attackId = undefined;
          this.stats.fireHits++;
        }
      }
    } else this.fireAcc = 0;
  }

  /** 독성 장판 → 바닥 경고 표시용 범위 (표시 = 판정: 같은 중심 · 반경) */
  zones(out: DangerZone[]): void {
    for (const h of this.list) {
      if (!h.active || h.kind !== 'toxic') continue;
      const pending = h.delay > 0;
      const fade = pending ? 1 : Math.min(1, h.life / 0.6);
      out.push({
        shape: 'circle', x: h.x, z: h.z, radius: h.radius, half: 0, yaw: 0,
        progress: pending ? 1 - h.delay / h.delayMax : fade,
        mode: pending ? 'warn' : 'active', color: 0x6cff3a,
      });
    }
  }

  render(): void {
    let i = 0;
    for (const h of this.list) {
      if (!h.active || h.kind !== 'fire') continue;
      const m = this.fireMeshes[i++];
      m.visible = true;
      m.position.set(h.x, 0.04, h.z);
      const flick = this.lowFx ? 1 : 0.92 + 0.08 * Math.sin(this.clock * 17 + h.x);
      m.scale.set(h.radius * flick, 1, h.radius * flick);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.32 * Math.min(1, h.life / 0.6) * (this.lowFx ? 1 : 0.85 + 0.15 * Math.sin(this.clock * 23));
    }
    for (; i < this.fireMeshes.length; i++) this.fireMeshes[i].visible = false;
    let k = 0;
    for (const h of this.list) {
      if (!h.active || h.kind !== 'toxic' || k >= this.toxicMeshes.length) continue;
      const m = this.toxicMeshes[k++];
      const pending = h.delay > 0;
      // 떨어지는 중에는 작게 번지다가, 깔리면 반경만큼 + 천천히 돎 · 끝날 때 흐려짐
      const grow = pending ? 0.25 + 0.5 * (1 - h.delay / h.delayMax) : Math.min(1, 0.75 + (this.clock - h.born) * 2);
      const pulse = this.lowFx ? 1 : 0.94 + 0.06 * Math.sin(this.clock * 5 + h.x);
      m.visible = true;
      m.position.set(h.x, 0.045, h.z);
      m.rotation.y = h.born * 7.3 + (this.lowFx ? 0 : this.clock * 0.15);
      m.scale.setScalar(h.radius * grow * pulse);
      (m.material as THREE.MeshBasicMaterial).opacity = (pending ? 0.35 : 0.9) * Math.min(1, h.life / 0.6);
    }
    for (; k < this.toxicMeshes.length; k++) this.toxicMeshes[k].visible = false;
  }

  clear(): void {
    for (const h of this.list) h.active = false;
    this.toxicAcc = this.fireAcc = 0;
    this.toxicWas = false;
    this.stats = { toxicTicks: 0, toxicHits: 0, toxicDamage: 0, fireTicks: 0, fireHits: 0, spawned: 0, cancelled: 0, evicted: 0 };
    this.render();
  }

  dispose(): void {
    for (const m of this.fireMeshes) { this.scene.remove(m); (m.material as THREE.Material).dispose(); }
    for (const m of this.toxicMeshes) { this.scene.remove(m); (m.material as THREE.Material).dispose(); }
    this.toxicMeshes[0]?.geometry.dispose();
    this.toxicTex?.dispose();
    this.fireMeshes[0]?.geometry.dispose();
  }
}
