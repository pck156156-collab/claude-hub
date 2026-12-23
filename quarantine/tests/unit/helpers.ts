import * as THREE from 'three';
import { Damageable, HitInfo, HitShape } from '../../src/combat/Damageable';

/** 테스트용 피격 대상: 같은 공격 ID 는 한 번만 맞는다 (Zombie 와 같은 규칙) */
export class Dummy implements Damageable {
  readonly hitShape: HitShape;
  health: number;
  readonly maxHealth: number;
  readonly material = 'flesh' as const;
  alive = true;
  readonly hits: HitInfo[] = [];
  private readonly seen = new Set<number>();
  constructor(x: number, z: number, health = 100, radius = 0.4) {
    this.hitShape = { x, z, radius, yMin: 0, yMax: 1.8 };
    this.health = health;
    this.maxHealth = health;
  }
  canBeHit(): boolean {
    return this.alive;
  }
  takeDamage(hit: HitInfo): void {
    if (!this.canBeHit()) return;
    if (hit.attackId !== undefined) {
      if (this.seen.has(hit.attackId)) return;
      this.seen.add(hit.attackId);
    }
    this.hits.push({ ...hit, point: hit.point.clone(), direction: hit.direction.clone() });
    this.health = Math.max(0, this.health - hit.damage);
    if (this.health <= 0) this.alive = false;
  }
}

/** 총구 위치 · 방향 (원점에서 +Z) */
export const socket = {
  getMuzzle(pos: THREE.Vector3, dir: THREE.Vector3) {
    pos.set(0, 1.2, 0);
    dir.set(0, 0, 1);
  },
};

/** 고정 간격으로 n 초 진행 */
export function run(seconds: number, fn: (dt: number) => void, dt = 1 / 120): void {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) fn(dt);
}
