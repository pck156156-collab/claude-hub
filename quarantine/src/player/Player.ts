import * as THREE from 'three';
import { PLAYER_CONFIG, WEAPON_CONFIG } from '../config/GameConfig';
import { damp, wrapAngle } from '../core/random';
import { HitInfo } from '../combat/Damageable';
import { CollisionWorld, PushResult } from '../world/Collision';

/** 플레이어에게 전달되는 한 스텝의 조작 의도 (입력 장치와 무관) */
export interface PlayerCommand {
  /** 월드 기준 이동 방향 (길이 0~1) */
  moveX: number;
  moveZ: number;
  /** 조준점 (월드, 총구 높이 평면) */
  aimPoint: THREE.Vector3;
  hasAim: boolean;
}

/**
 * 플레이어 게임 상태 (위치 · 속도 · 조준 방향 · 체력).
 * 화면 표시는 PlayerModel 이 담당하고, 여기서는 순수한 시뮬레이션만 한다.
 * 이동 방향과 조준 방향은 완전히 독립적이다.
 */
export class Player {
  readonly position = new THREE.Vector3();
  readonly prevPosition = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  /** 조준(상체) 방향. rotation.y 와 같은 규약: 앞 = (sin, 0, cos) */
  aimYaw = 0;
  prevAimYaw = 0;
  /** 조준점까지의 수평 거리 */
  aimDistance = 10;
  /**
   * 몸 중심에서 조준점 방향 (총구 보정 없음). 근접 공격 방향에 사용:
   * aimYaw 는 총구선이 조준점을 지나도록 보정되어, 아주 가까운 적을 조준하면 몸 방향과 크게 달라진다
   */
  bodyAimYaw = 0;
  /**
   * 근접 자동 타겟팅 중 몸이 바라볼 방향 (null = 조준 입력대로).
   * 조준 입력(조준점)은 건드리지 않으므로 공격이 끝나면 바로 원래 조준 방향으로 돌아간다.
   */
  facingOverride: number | null = null;
  health = PLAYER_CONFIG.maxHealth;
  /** 강화로 바뀌는 능력치 (기본값은 설정 파일) */
  maxHealth: number = PLAYER_CONFIG.maxHealth;
  moveSpeed: number = PLAYER_CONFIG.moveSpeed;
  /** 받는 피해 감소율 0~1 */
  damageReduction = 0;
  /** 장비 방어력 피해 감소율 (판 시작 때 착용 장비로 정함, 강화 감소와 곱으로 합침) */
  armorReduction = 0;
  /** 장비 고유 능력: 최종 피해 추가 감소 · 특수 공격 피해 감소 (판 시작 때 착용 장비로 정함, 곱으로 합침) */
  gearReduction = 0;
  specialReduction = 0;
  /** 남은 피격 무적 시간 */
  invulnerable = 0;
  dead = false;
  /** 누적 받은 피해 · 막힌 공격 수 (테스트 · 디버그) */
  damageTaken = 0;
  blockedHits = 0;
  /** 피해를 받은 순간 호출 (화면 효과 · 사운드) */
  onDamaged: ((hit: HitInfo) => void) | null = null;
  onDeath: (() => void) | null = null;
  readonly radius = PLAYER_CONFIG.radius;
  touchingWall = false;
  private readonly push: PushResult = { hit: false, nx: 0, nz: 0 };

  constructor(spawn: THREE.Vector3) {
    this.teleport(spawn, Math.PI);
  }

  isAlive(): boolean {
    return !this.dead;
  }

  /**
   * 좀비 공격 피해. 무적 시간 중이거나 이미 죽었으면 무시.
   * 여러 좀비가 같은 순간 때려도 첫 번째만 들어가고 나머지는 무적 시간에 막힌다.
   */
  receiveAttack(hit: HitInfo): boolean {
    if (this.dead) return false;
    // 같은 공격 ID(보스 베기 한 번 · 착지 한 번 · 투사체 하나)는 한 번만
    if (hit.attackId !== undefined) {
      if (this.recentAttacks.includes(hit.attackId)) { this.blockedHits++; return false; }
    }
    if (this.invulnerable > 0) { this.blockedHits++; return false; }
    if (hit.attackId !== undefined) { this.recentAttacks[this.recentIdx] = hit.attackId; this.recentIdx = (this.recentIdx + 1) % this.recentAttacks.length; }
    // 전술 보급품 보호막: 지속 중 받는 피해 감소 (다른 감소와 곱연산)
    const dmg = hit.damage * (1 - this.damageReduction) * (1 - this.armorReduction) * (1 - this.gearReduction) * (hit.special ? 1 - this.specialReduction : 1) * (this.shieldTime > 0 ? 1 - this.shieldReduction : 1);
    this.health = Math.max(0, this.health - dmg);
    this.damageTaken += dmg;
    this.lastDamage = dmg;
    this.invulnerable = PLAYER_CONFIG.invulnerableTime;
    this.onDamaged?.(hit);
    if (this.health <= 0) {
      this.dead = true;
      this.velocity.set(0, 0, 0);
      this.onDeath?.();
    }
    return true;
  }

  /** 들고 있는 총에 따른 총구 앞뒤 보정 (짧은 총은 몸 쪽으로 당겨 잡음) */
  muzzleZOffset = 0;
  /** 3D 모델 체형에 따른 총구 보정 (옆 x · 높이 y · 앞 z, m): 모델이 든 총의 총구와 총알 시작점을 맞춤 */
  readonly muzzleAdjust = new THREE.Vector3();

  /** 최근 받은 공격 ID (중복 판정 방지) */
  private readonly recentAttacks: number[] = new Array(8).fill(-1);
  private recentIdx = 0;
  /** 보호막 생성기: 남은 시간 · 피해 감소율 */
  shieldTime = 0;
  shieldReduction = 0;

  /** 마지막으로 받은 실제 피해 (감소 적용 후) */
  lastDamage = 0;

  /** 회복 (최대 체력 초과 불가) */
  heal(amount: number): number {
    if (this.dead) return 0;
    const before = this.health;
    this.health = Math.min(this.maxHealth, this.health + amount);
    return this.health - before;
  }

  /** 최대 체력 변경. 늘어난 만큼 현재 체력도 회복할지 선택 */
  setMaxHealth(max: number): void {
    this.maxHealth = max;
    this.health = Math.min(this.health, max);
  }

  /** 다시 시작 (능력치 기본값 복원은 강화 시스템이 reset 으로 처리) */
  revive(spawn: THREE.Vector3): void {
    this.health = this.maxHealth;
    this.invulnerable = 0;
    this.dead = false;
    this.damageTaken = 0;
    this.blockedHits = 0;
    this.shieldTime = 0;
    this.recentAttacks.fill(-1);
    this.teleport(spawn, Math.PI);
  }

  teleport(p: THREE.Vector3, yaw: number): void {
    this.position.set(p.x, 0, p.z);
    this.prevPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.aimYaw = this.prevAimYaw = yaw;
    this.bodyAimYaw = yaw;
  }

  step(dt: number, cmd: PlayerCommand, collision: CollisionWorld): void {
    const c = PLAYER_CONFIG;
    this.prevPosition.copy(this.position);
    this.prevAimYaw = this.aimYaw;
    if (this.invulnerable > 0) this.invulnerable = Math.max(0, this.invulnerable - dt);
    if (this.shieldTime > 0) this.shieldTime = Math.max(0, this.shieldTime - dt);
    if (this.dead) return;

    // ── 이동: 목표 속도로 일정 가속/감속 (큰 관성 없음, 정지 시 미끄러짐 없음)
    let mx = cmd.moveX;
    let mz = cmd.moveZ;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; } // 대각선 정규화
    const tx = mx * this.moveSpeed;
    const tz = mz * this.moveSpeed;
    const dvx = tx - this.velocity.x;
    const dvz = tz - this.velocity.z;
    const dv = Math.hypot(dvx, dvz);
    const accelerating = len > 0.01;
    const rate = (accelerating ? c.acceleration : c.deceleration) * dt;
    if (dv <= rate) {
      this.velocity.x = tx;
      this.velocity.z = tz;
    } else {
      this.velocity.x += (dvx / dv) * rate;
      this.velocity.z += (dvz / dv) * rate;
    }
    if (!accelerating && Math.hypot(this.velocity.x, this.velocity.z) < c.stopEpsilon) this.velocity.set(0, 0, 0);

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // ── 충돌: 밀어낸 뒤 벽 안쪽 방향 속도를 제거 → 벽을 따라 미끄러진다
    collision.resolveCircle(this.position, this.radius, this.push);
    this.touchingWall = this.push.hit;
    if (this.push.hit) {
      const vn = this.velocity.x * this.push.nx + this.velocity.z * this.push.nz;
      if (vn < 0) {
        this.velocity.x -= vn * this.push.nx;
        this.velocity.z -= vn * this.push.nz;
      }
    }
    this.position.y = 0;

    // ── 조준: 총구선(캐릭터 중심에서 오른쪽으로 offset)이 조준점을 지나도록 회전
    if (cmd.hasAim) {
      const dx = cmd.aimPoint.x - this.position.x;
      const dz = cmd.aimPoint.z - this.position.z;
      const d = Math.hypot(dx, dz);
      this.aimDistance = d;
      if (d > 0.05) this.bodyAimYaw = Math.atan2(dx, dz);
      if (d > c.minAimDistance) {
        const o = WEAPON_CONFIG.muzzleOffset.x + this.muzzleAdjust.x;
        const target = Math.atan2(dx, dz) - Math.asin(Math.min(0.99, o / d));
        const k = c.aimTurnSharpness > 0 ? damp(c.aimTurnSharpness, dt) : 1;
        this.aimYaw = wrapAngle(this.aimYaw + wrapAngle(target - this.aimYaw) * k);
      }
    }
    if (this.facingOverride !== null) {
      // 즉시 회전 (보간은 interpolatedYaw 가 짧은 쪽으로) · 위치는 그대로
      this.aimYaw = this.facingOverride;
      this.bodyAimYaw = this.facingOverride;
    }
  }

  /**
   * 무기 소켓: 현재 조준 자세 기준 총구 위치와 발사 방향 (월드).
   * 발사 방향은 수평이며 캐릭터 정면 = 조준점 방향.
   */
  getMuzzle(outPos: THREE.Vector3, outDir: THREE.Vector3): void {
    const m = WEAPON_CONFIG.muzzleOffset;
    const s = Math.sin(this.aimYaw);
    const c = Math.cos(this.aimYaw);
    const mz = m.z + this.muzzleZOffset + this.muzzleAdjust.z;
    const mx = m.x + this.muzzleAdjust.x;
    outPos.set(this.position.x + mx * c + mz * s, m.y + this.muzzleAdjust.y, this.position.z - mx * s + mz * c);
    outDir.set(s, 0, c);
  }

  get speed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  /** 렌더 보간 위치 */
  interpolatedPosition(alpha: number, out: THREE.Vector3): THREE.Vector3 {
    return out.lerpVectors(this.prevPosition, this.position, alpha);
  }

  interpolatedYaw(alpha: number): number {
    return this.prevAimYaw + wrapAngle(this.aimYaw - this.prevAimYaw) * alpha;
  }
}
