import * as THREE from 'three';
import type { Zombie } from '../enemies/Zombie';

/** 방어 구체 (레벨업 '방어 구체'): 몸 주위를 도는 빛 구체가 닿는 적을 때리고 밀쳐낸다 */
export const ORBIT_GUARD = { radius: 1.9, height: 1.0, speed: 3.2, hitRadius: 0.75, damage: 20, knockback: 5, cooldown: 0.5 };

export class OrbitGuard {
  private readonly group = new THREE.Group();
  private readonly orbs: THREE.Group[] = [];
  private angle = 0;
  count = 0;
  private readonly lastHit = new WeakMap<Zombie, number>();
  private clock = 0;
  /** 테스트용 */
  hits = 0;
  readonly positions: { x: number; z: number }[] = [];

  constructor(scene: THREE.Scene) {
    const core = new THREE.SphereGeometry(0.16, 12, 8);
    const glow = new THREE.SphereGeometry(0.27, 12, 8);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xc8f4ff, toneMapped: false });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x4fc8ff, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(core, coreMat));
      const h = new THREE.Mesh(glow, glowMat);
      h.renderOrder = 5;
      g.add(h);
      g.visible = false;
      this.group.add(g);
      this.orbs.push(g);
      this.positions.push({ x: 0, z: 0 });
    }
    scene.add(this.group);
  }

  reset(): void {
    this.count = 0;
    this.hits = 0;
    this.angle = 0;
    for (const o of this.orbs) o.visible = false;
  }

  step(dt: number, px: number, pz: number, dead: boolean, zombies: readonly Zombie[], hit: (z: Zombie, dx: number, dz: number) => void): void {
    this.clock += dt;
    this.angle += ORBIT_GUARD.speed * dt;
    const n = dead ? 0 : this.count;
    for (let i = 0; i < this.orbs.length; i++) {
      const o = this.orbs[i];
      o.visible = i < n;
      if (i >= n) continue;
      const a = this.angle + (i / n) * Math.PI * 2;
      const x = px + Math.sin(a) * ORBIT_GUARD.radius, z = pz + Math.cos(a) * ORBIT_GUARD.radius;
      this.positions[i].x = x; this.positions[i].z = z;
      o.position.set(x, ORBIT_GUARD.height + Math.sin(this.clock * 4 + i) * 0.08, z);
      for (const zb of zombies) {
        if (!zb.alive) continue;
        const r = ORBIT_GUARD.hitRadius + (zb.stats.kind === 'boss' ? 1 : 0.35 * zb.stats.appearance.scale);
        const dx = zb.position.x - x, dz = zb.position.z - z;
        if (dx * dx + dz * dz > r * r) continue;
        const last = this.lastHit.get(zb);
        if (last !== undefined && this.clock - last < ORBIT_GUARD.cooldown) continue;
        this.lastHit.set(zb, this.clock);
        this.hits++;
        // 밀쳐내는 방향: 플레이어 → 적
        hit(zb, zb.position.x - px, zb.position.z - pz);
      }
    }
  }

  dispose(): void {
    this.group.removeFromParent();
  }
}
