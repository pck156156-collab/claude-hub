import * as THREE from 'three';
import { CollisionWorld, RayHit } from '../world/Collision';
import { TACTICAL, TacticalId, TacticalKit, UseResult } from '../meta/Tactical';
import type { GroundHazards } from './GroundHazards';
import type { Zombie } from '../enemies/Zombie';

/**
 * 전술 보급품 사용 (판 안). 수량 · 사용 가능 판정은 TacticalKit, 효과 · 투척 · 표시는 여기.
 * - 던지는 물건(EMP · 소이탄 · 유인 장치): 조준 방향으로, 조준 거리(최대 range)까지. 장애물에 막히면 그 앞에 떨어짐
 *   0.45초 포물선 비행 뒤 효과 (비행체 · 유인 장치는 미리 만든 메시를 다시 씀)
 * - 메디킷 · 보호막: 즉시
 */
export interface TacticalPlayer {
  readonly position: THREE.Vector3;
  readonly dead: boolean;
  health: number;
  maxHealth: number;
  shieldTime: number;
  shieldReduction: number;
  bodyAimYaw: number;
  aimDistance: number;
  heal(n: number): number;
}
export interface TacticalFx {
  shockwave(x: number, z: number, radius: number, color: number, life?: number, alpha?: number): void;
  explosion(center: THREE.Vector3, radius: number): void;
  dustBurst(center: THREE.Vector3, scale: number): void;
}

interface Flight { active: boolean; id: TacticalId; x0: number; z0: number; x1: number; z1: number; t: number }

const FLIGHT_TIME = 0.45;

export class TacticalSystem {
  readonly kit = new TacticalKit();
  private readonly flights: Flight[] = [];
  /** 날아가는 물건 (슬롯마다 EMP · 소이탄 · 유인 장치 모델 중 하나만 보임) */
  private readonly flightMeshes: THREE.Group[] = [];
  private readonly kitRes: { geos: THREE.BufferGeometry[]; mats: THREE.Material[] } = { geos: [], mats: [] };
  private readonly beacon: THREE.Group;
  private readonly beaconLight: THREE.Mesh;
  private readonly ray: RayHit = { t: 0, x: 0, z: 0, nx: 0, nz: 0, collider: null as never };
  private readonly v = new THREE.Vector3();
  /** 유인 장치 (한 번에 하나) */
  readonly decoy = { active: false, x: 0, z: 0, t: 0, pulse: 0 };
  private clock = 0;
  /** 통계 (테스트) */
  stats = { thrown: 0, empStunned: 0, empBossSlowed: 0, lured: 0, fires: 0, healed: 0, shields: 0 };
  /** 사용 · 실패 알림 (HUD 토스트 · 소리) */
  onUsed: ((id: TacticalId) => void) | null = null;
  onLanded: ((id: TacticalId, x: number, z: number) => void) | null = null;

  constructor(private readonly scene: THREE.Scene, private readonly collision: CollisionWorld, private readonly hazards: GroundHazards, private readonly fx: TacticalFx) {
    // 직접 만든 저폴리 모델 (기본 도형 조합, 텍스처 없음). 형상 · 재질은 모든 슬롯이 함께 씀
    const G = this.kitRes.geos, M = this.kitRes.mats;
    const g = <T extends THREE.BufferGeometry>(x: T): T => { G.push(x); return x; };
    const m = <T extends THREE.Material>(x: T): T => { M.push(x); return x; };
    const metal = m(new THREE.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.45, metalness: 0.6 }));
    const dark = m(new THREE.MeshStandardMaterial({ color: 0x1c1f22, roughness: 0.7 }));
    const glow = (c: number) => m(new THREE.MeshBasicMaterial({ color: c, toneMapped: false }));
    const empGlow = glow(0x6cc8ff), fireGlow = glow(0xff8a3a), decoyGlow = glow(0xffd166);
    const red = m(new THREE.MeshStandardMaterial({ color: 0x8e2a1c, roughness: 0.55, metalness: 0.2 }));
    const cyl = (rt: number, rb: number, h: number, y: number, seg = 10) => g(new THREE.CylinderGeometry(rt, rb, h, seg).translate(0, y, 0));
    const empBody = cyl(0.075, 0.075, 0.17, 0), empBand = cyl(0.079, 0.079, 0.035, 0.02), empCap = cyl(0.035, 0.045, 0.05, 0.11, 8);
    const empPin = g(new THREE.TorusGeometry(0.028, 0.008, 6, 12).translate(0.05, 0.13, 0));
    const fireBody = cyl(0.06, 0.07, 0.2, -0.01), fireNeck = cyl(0.03, 0.05, 0.06, 0.12, 8), fireTip = g(new THREE.SphereGeometry(0.035, 8, 6).translate(0, 0.17, 0));
    const dcBody = g(new THREE.BoxGeometry(0.16, 0.08, 0.12)), dcLens = g(new THREE.SphereGeometry(0.045, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.04, 0));
    const build = (parts: [THREE.BufferGeometry, THREE.Material][]): THREE.Group => {
      const grp = new THREE.Group();
      for (const [geo, mat] of parts) { const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; grp.add(mesh); }
      return grp;
    };
    for (let i = 0; i < 4; i++) {
      this.flights.push({ active: false, id: 'emp', x0: 0, z0: 0, x1: 0, z1: 0, t: 0 });
      const slot = new THREE.Group();
      const emp = build([[empBody, metal], [empBand, empGlow], [empCap, dark], [empPin, metal]]);
      const fire = build([[fireBody, red], [fireNeck, dark], [fireTip, fireGlow]]);
      const dec = build([[dcBody, dark], [dcLens, decoyGlow]]);
      emp.name = 'emp'; fire.name = 'incendiary'; dec.name = 'decoy';
      slot.add(emp, fire, dec);
      slot.scale.setScalar(1.6);
      slot.visible = false;
      scene.add(slot);
      this.flightMeshes.push(slot);
    }
    // 유인 장치 (설치): 받침 + 기둥 + 안테나 + 깜빡이는 등
    this.beacon = new THREE.Group();
    const base = new THREE.Mesh(g(new THREE.CylinderGeometry(0.22, 0.26, 0.08, 12).translate(0, 0.04, 0)), dark);
    const pole = new THREE.Mesh(cyl(0.05, 0.07, 0.55, 0.35, 8), metal);
    const box = new THREE.Mesh(g(new THREE.BoxGeometry(0.2, 0.14, 0.14).translate(0, 0.66, 0)), dark);
    const ant = new THREE.Mesh(cyl(0.008, 0.012, 0.35, 0.9, 5), metal);
    this.beaconLight = new THREE.Mesh(g(new THREE.SphereGeometry(0.075, 12, 8).translate(0, 0.78, 0)), decoyGlow);
    const tip = new THREE.Mesh(g(new THREE.SphereGeometry(0.025, 6, 4).translate(0, 1.08, 0)), decoyGlow);
    this.beacon.add(base, pole, box, ant, this.beaconLight, tip);
    this.beacon.traverse((o) => { o.frustumCulled = false; });
    this.beacon.visible = false;
    scene.add(this.beacon);
  }

  reset(loadout: [TacticalId, TacticalId]): void {
    this.kit.reset(loadout);
    for (const f of this.flights) f.active = false;
    this.decoy.active = false;
    this.stats = { thrown: 0, empStunned: 0, empBossSlowed: 0, lured: 0, fires: 0, healed: 0, shields: 0 };
    this.render(1);
  }

  /** 슬롯 사용 (0 · 1) */
  use(slot: 0 | 1, p: TacticalPlayer): UseResult & { id: TacticalId } {
    const id = this.kit.slots[slot];
    const r = this.kit.check(id, p);
    if (!r.ok) return { ...r, id };
    const def = TACTICAL[id];
    if (id === 'medkit') {
      this.stats.healed += p.heal(p.maxHealth * (def.heal ?? 0.3));
    } else if (id === 'shield') {
      p.shieldTime = def.time ?? 5;
      p.shieldReduction = def.reduction ?? 0.3;
      this.stats.shields++;
    } else {
      const f = this.flights.find((o) => !o.active);
      if (!f) return { ok: false, reason: 'state', id };
      // 조준 방향 · 조준 거리 (최대 range, 최소 2 m). 장애물 앞에서 멈춤
      const yaw = p.bodyAimYaw;
      const dist = Math.max(2, Math.min(def.range ?? 10, p.aimDistance));
      let x1 = p.position.x + Math.sin(yaw) * dist;
      let z1 = p.position.z + Math.cos(yaw) * dist;
      if (this.collision.raycast(p.position.x, p.position.z, x1, z1, 1.0, this.ray)) {
        const t = Math.max(0, this.ray.t * dist - 0.4) / dist;
        x1 = p.position.x + (x1 - p.position.x) * t;
        z1 = p.position.z + (z1 - p.position.z) * t;
      }
      Object.assign(f, { active: true, id, x0: p.position.x, z0: p.position.z, x1, z1, t: 0 });
      this.stats.thrown++;
    }
    this.kit.consume(id);
    this.onUsed?.(id);
    return { ok: true, id };
  }

  step(dt: number, zombies: readonly Zombie[]): void {
    this.clock += dt;
    for (const f of this.flights) {
      if (!f.active) continue;
      f.t += dt;
      if (f.t >= FLIGHT_TIME) { f.active = false; this.land(f.id, f.x1, f.z1, zombies); }
    }
    // 유인 장치: 0.5초마다 범위 안 일반 좀비를 다시 끌어당김 (보스 제외 — Zombie.lureTo 가 보스를 무시)
    const d = this.decoy;
    if (d.active) {
      d.t -= dt;
      d.pulse -= dt;
      if (d.t <= 0) d.active = false;
      else if (d.pulse <= 0) {
        d.pulse = 0.5;
        const r = TACTICAL.decoy.radius ?? 10;
        for (const z of zombies) {
          if (!z.alive || z.stats.kind === 'boss') continue;
          if (Math.hypot(z.position.x - d.x, z.position.z - d.z) > r) continue;
          if (z.lureT <= 0) this.stats.lured++;
          z.lureTo(d.x, d.z, Math.min(d.t, 0.8));
        }
      }
    }
  }

  private land(id: TacticalId, x: number, z: number, zombies: readonly Zombie[]): void {
    const def = TACTICAL[id];
    this.v.set(x, 0, z);
    if (id === 'emp') {
      const r = def.radius ?? 5;
      for (const zb of zombies) {
        if (!zb.alive || Math.hypot(zb.position.x - x, zb.position.z - z) > r) continue;
        zb.applyEmp(def.stun ?? 2.5, def.bossSlow ?? 0.55, def.bossSlowTime ?? 1.2);
        if (zb.stats.kind === 'boss') this.stats.empBossSlowed++; else this.stats.empStunned++;
      }
      this.fx.shockwave(x, z, r, 0x6cc8ff, 0.5, 0.9);
    } else if (id === 'incendiary') {
      this.hazards.spawnFire(x, z, def.radius ?? 3, def.time ?? 5, def.dps ?? 30);
      this.fx.explosion(this.v, (def.radius ?? 3) * 0.6);
      this.stats.fires++;
    } else if (id === 'decoy') {
      Object.assign(this.decoy, { active: true, x, z, t: def.time ?? 6, pulse: 0 });
      this.fx.dustBurst(this.v, 0.6);
    }
    this.onLanded?.(id, x, z);
  }

  render(_alpha: number): void {
    for (let i = 0; i < this.flights.length; i++) {
      const f = this.flights[i];
      const m = this.flightMeshes[i];
      m.visible = f.active;
      if (!f.active) continue;
      const k = Math.min(1, f.t / FLIGHT_TIME);
      m.position.set(f.x0 + (f.x1 - f.x0) * k, 1.2 + Math.sin(Math.PI * k) * 1.6 - k * 1.1, f.z0 + (f.z1 - f.z0) * k);
      for (const c of m.children) c.visible = c.name === f.id;
      // 던진 물건이 빙글빙글 돌며 날아감
      m.rotation.set(f.t * 14, Math.atan2(f.x1 - f.x0, f.z1 - f.z0), 0);
    }
    const d = this.decoy;
    this.beacon.visible = d.active;
    if (d.active) {
      this.beacon.position.set(d.x, 0, d.z);
      this.beaconLight.visible = Math.sin(this.clock * 12) > -0.2;
    }
  }

  dispose(): void {
    for (const m of this.flightMeshes) this.scene.remove(m);
    this.scene.remove(this.beacon);
    for (const x of this.kitRes.geos) x.dispose();
    for (const x of this.kitRes.mats) x.dispose();
  }
}
