import * as THREE from 'three';
import { RayHit } from '../world/Collision';
import { DangerZone, EnemyBehavior, MoveInfo, Zombie, ZombieContext, ZombieState, emptyZone } from './Zombie';

/**
 * 종류별 특수 행동 모듈. 공통 AI(Zombie: 생성 · 추적 · 경로 · 피격 · 사망)는 그대로 쓰고
 * 각 모듈은 "추적 중 무엇을 시작하는가"와 "특수 행동 단계"만 정의한다.
 * 위험 범위(zone)는 바닥 표시와 피해 판정에 똑같이 쓰인다.
 */

const tmpDir = { x: 0, z: 0 };
const zoneTmp = emptyZone();
const ray: RayHit = { t: 0, x: 0, z: 0, nx: 0, nz: 0, collider: null as never };

// ─────────────────────────────────────────── 러너
const runner: EnemyBehavior = {
  interruptible: true,
  chase(z, _dt, _ctx, m) {
    const d = z.stats.dash!;
    // 일정 거리 + 시야 + 쿨다운 → 짧게 웅크린 뒤 가속
    if (z.cdA <= 0 && z.hasLos && m.dist >= d.minDist && m.dist <= d.maxDist) {
      z.setSpecial('dashPrep');
      return true;
    }
    return false;
  },
  special(z, dt, ctx, m) {
    const s = z.stats;
    const d = s.dash!;
    if (z.special === 'dashPrep') {
      // 반응 시간: 웅크리며 플레이어를 노려봄 (거의 정지)
      z.turnToward(m.toTarget, s.turnSpeed, dt);
      z.heading = z.yaw;
      m.mvx = Math.sin(z.yaw) * s.moveSpeed * 0.2;
      m.mvz = Math.cos(z.yaw) * s.moveSpeed * 0.2;
      if (z.specialTime >= d.prepTime) { z.setSpecial('dash'); ctx.events.emit('dash', z); }
      return;
    }
    // 가속: 방향 전환이 느려서 옆으로 피하면 지나쳐 간다
    z.steerHeading(m.toTarget, d.turnRate, dt);
    z.turnToward(z.heading, 12, dt);
    const sp = s.moveSpeed * d.speedMul;
    m.mvx = Math.sin(z.heading) * sp;
    m.mvz = Math.cos(z.heading) * sp;
    if (m.dist <= s.attackRange * 0.9 && z.attackCooldown <= 0) {
      z.cdA = d.cooldown;
      z.startAttack();
      return;
    }
    if (z.specialTime >= d.time || (z.blocked && z.specialTime > 0.15)) {
      z.cdA = d.cooldown;
      z.endSpecial();
    }
  },
};

// ─────────────────────────────────────────── 스피터
const spitter: EnemyBehavior = {
  interruptible: true,
  chase(z, dt, ctx, m) {
    const s = z.stats;
    const r = s.ranged!;
    // 시야가 없거나 멀면 기본 추적으로 접근
    if (!z.hasLos || m.dist > r.preferMax + 0.5) return false;
    z.turnToward(m.toTarget, s.turnSpeed, dt);
    // 사거리 안 + 쿨다운 + 전체 발사 제한 → 공격 준비
    if (z.attackCooldown <= 0 && m.dist <= r.range && ctx.events.canSpit()) {
      z.attackCooldown = s.attackInterval;
      z.setSpecial('spit');
      ctx.events.emit('spitWindup', z);
      return true;
    }
    // 거리 유지: 너무 가까우면 후퇴, 적정 거리면 옆으로 이동 (공격 후 재배치)
    const ux = m.dx / (m.dist || 1);
    const uz = m.dz / (m.dist || 1);
    let back = 0;
    if (m.dist < r.retreatDist) back = 1;
    else if (m.dist < r.preferMin) back = 0.45;
    const strafe = z.strafeTimer > 0 ? 0.75 : 0.25;
    let vx = -ux * back + -uz * z.strafeDir * strafe;
    let vz = -uz * back + ux * z.strafeDir * strafe;
    const l = Math.hypot(vx, vz);
    if (l > 1e-3) { vx /= l; vz /= l; }
    const sp = s.moveSpeed * (back >= 1 ? 1 : 0.6);
    m.mvx = vx * sp;
    m.mvz = vz * sp;
    // 벽에 막히면 반대쪽으로
    if (z.blocked && z.moveSpeed < sp * 0.3) z.strafeDir *= -1;
    return true;
  },
  special(z, dt, ctx, m) {
    const s = z.stats;
    const r = s.ranged!;
    z.turnToward(m.toTarget, s.turnSpeed, dt);
    if (!z.hitDone && z.specialTime >= r.windup) {
      z.hitDone = true;
      // 발사 순간의 플레이어 위치로 직선 발사 (예측 없음 → 움직이면 피할 수 있음)
      const sc = s.appearance.scale;
      const ox = z.position.x + Math.sin(z.yaw) * 0.35 * sc;
      const oz = z.position.z + Math.cos(z.yaw) * 0.35 * sc;
      const tx = ctx.target.position.x - ox;
      const tz = ctx.target.position.z - oz;
      const l = Math.hypot(tx, tz) || 1;
      ctx.events.spit(z, ox, 1.25 * sc, oz, tx / l, tz / l, r.projectileSpeed, r.projectileRadius, s.attackDamage);
    }
    if (z.specialTime >= r.windup + r.recover) {
      z.strafeDir = Math.random() < 0.5 ? -1 : 1;
      z.strafeTimer = r.repositionTime;
      z.endSpecial();
    }
  },
};

// ─────────────────────────────────────────── 폭발 좀비
function explodeZone(z: Zombie, out: DangerZone): DangerZone {
  const e = z.stats.explode!;
  out.shape = 'circle';
  out.x = z.position.x;
  out.z = z.position.z;
  out.radius = e.radius;
  out.half = 0;
  out.yaw = 0;
  out.progress = Math.min(1, z.specialTime / e.primeTime);
  out.mode = 'warn';
  out.color = 0xff7a1a;
  return out;
}

const exploder: EnemyBehavior = {
  interruptible: false,
  chase(z, _dt, ctx, m) {
    const e = z.stats.explode!;
    if (m.dist <= e.trigger && ctx.target.isAlive()) {
      z.setSpecial('prime');
      ctx.events.emit('prime', z);
      return true;
    }
    return false;
  },
  special(z, dt, ctx, m) {
    const s = z.stats;
    const e = s.explode!;
    // 준비: 느리게 따라오며 부풀고 빛남. 범위 밖으로 벗어나면 피할 수 있다
    z.pathDirection(ctx, m, tmpDir);
    m.mvx = tmpDir.x * s.moveSpeed * e.primeSpeedMul;
    m.mvz = tmpDir.z * s.moveSpeed * e.primeSpeedMul;
    z.turnToward(m.toTarget, s.turnSpeed, dt);
    if (z.specialTime >= e.primeTime) {
      const zone = explodeZone(z, zoneTmp);
      const hit = z.strike(ctx.target, zone, e.damage);
      ctx.events.emit('explode', z, hit ? 1 : 0);
      z.selfDestruct(); // 폭발 후 제거 (다른 좀비는 피해 없음 → 연쇄 폭발 없음)
      m.mvx = m.mvz = 0;
    }
  },
  zone(z, _ctx, out) {
    if (z.state !== ZombieState.Special || z.special !== 'prime') return false;
    explodeZone(z, out);
    return true;
  },
};

// ─────────────────────────────────────────── 보스 (BRUTE · REAPER · PLAGUE)
/**
 * 보스 공통 규칙
 * - 모든 공격: 준비 동작 + 바닥 경고(표시 범위 = 판정 범위) → 판정 1회(공격 ID) → 빈틈(약점 노출, 받는 피해 weakMul 배)
 * - 2페이즈: 체력 threshold(40%) 이하에서 한 번. 포효 전환 중 무적 아님(피해 그대로 받음, 공격 안 함).
 *   이동 +10% · 준비 시간 최대 -10% · 쿨다운 단축 · 전용 공격 하나 추가. 빈틈(회복) 시간은 바꾸지 않는다
 */
export const TOXIC_COLOR = 0x6cff3a;
function bp(z: Zombie) {
  return z.stats.boss!;
}
function p2(z: Zombie): boolean {
  return z.phase >= 2;
}
/** 쿨다운 (2페이즈 단축). 회복(빈틈) 시간에는 쓰지 않는다 */
function cool(z: Zombie, t: number): number {
  return t * (p2(z) ? bp(z).phase2.cooldownMul : 1);
}
/** 준비 시간 (2페이즈 최대 10% 단축) */
function wind(z: Zombie, t: number): number {
  return t * (p2(z) ? Math.max(0.9, bp(z).phase2.windupMul) : 1);
}
/** 지면 강타 반경 (2페이즈 증가). 표시와 판정이 같은 함수 사용 */
export function slamRadius(z: Zombie): number {
  return bp(z).slamRadius * (p2(z) ? bp(z).phase2.slamRadiusMul : 1);
}
/** 보스 이동 속도 (2페이즈 +10%) */
function bossSpeed(z: Zombie): number {
  return z.stats.moveSpeed * (p2(z) ? bp(z).phase2.speedMul : 1);
}
function chargeHalfWidth(z: Zombie, ctx: ZombieContext): number {
  return z.stats.radius + ctx.target.radius;
}
function warnColor(z: Zombie): number {
  return p2(z) ? 0xff2a40 : 0xff4020;
}
/** 공격 판정 뒤 빈틈: 이 특수 행동이 끝날 때까지 약점 노출 */
function openWeak(z: Zombie): void {
  z.weak = true;
}

// ── REAPER 계산 (표시 · 판정 공용)
function slashOf(z: Zombie) {
  const r = bp(z).reaper!;
  const i = Math.min(2, Math.max(0, z.stepNo));
  return { r, sl: r.slashes[i], i };
}
function slashWindup(z: Zombie): number {
  const { r, sl } = slashOf(z);
  const w = wind(z, sl.windup);
  return p2(z) ? Math.max(r.frenzyMinWindup, w * r.frenzyWindupMul) : w;
}
function slashRange(z: Zombie): number {
  const { r, sl, i } = slashOf(z);
  return sl.range * (p2(z) && i === 2 ? r.frenzyFinalRangeMul : 1);
}

// ── PLAGUE 계산
function spitCount(z: Zombie): number {
  return p2(z) ? bp(z).plague!.spitFan : 1;
}
function spitDir(z: Zombie, i: number): number {
  const pl = bp(z).plague!;
  const n = spitCount(z);
  return z.yaw + THREE.MathUtils.degToRad((i - (n - 1) / 2) * pl.spitFanDeg);
}
/** 투사체 비행 길이: 장애물까지 (표시 = 실제 비행) */
function spitLength(z: Zombie, ctx: ZombieContext, yaw: number): number {
  const pl = bp(z).plague!;
  const x1 = z.position.x + Math.sin(yaw) * pl.spitRange;
  const z1 = z.position.z + Math.cos(yaw) * pl.spitRange;
  if (ctx.collision.raycast(z.position.x, z.position.z, x1, z1, 1.4, ray)) return pl.spitRange * ray.t;
  return pl.spitRange;
}
export function poolRadius(z: Zombie): number {
  const pl = bp(z).plague!;
  return pl.poolRadius * (p2(z) ? pl.spreadRadiusMul : 1);
}

function bossZone(z: Zombie, ctx: ZombieContext, out: DangerZone): boolean {
  if (z.state !== ZombieState.Special) return false;
  const b = bp(z);
  out.x = z.position.x;
  out.z = z.position.z;
  out.yaw = z.yaw;
  out.mode = 'warn';
  out.color = warnColor(z);
  switch (z.special) {
    case 'melee':
      if (z.hitDone) return false;
      out.shape = 'sector';
      out.radius = b.meleeRange;
      out.half = THREE.MathUtils.degToRad(b.meleeArcDeg);
      out.progress = Math.min(1, z.specialTime / wind(z, b.meleeWindup));
      return true;
    case 'slam':
      if (z.hitDone) return false;
      out.shape = 'circle';
      out.radius = slamRadius(z);
      out.half = 0;
      out.progress = Math.min(1, z.specialTime / wind(z, b.slamWindup));
      return true;
    case 'chargePrep':
      // 직선 길이 = 보스 중심 이동 거리 + 몸이 닿는 거리 (끝에서도 몸에 닿으면 피해이므로)
      out.shape = 'lane';
      out.half = chargeHalfWidth(z, ctx);
      out.radius = z.lockLen + out.half;
      out.progress = Math.min(1, z.specialTime / chargeWindup(z));
      return true;
    case 'charge':
      out.shape = 'lane';
      out.yaw = z.heading;
      out.half = chargeHalfWidth(z, ctx);
      out.radius = Math.max(0, z.lockLen - z.travel) + out.half;
      out.progress = 1;
      out.mode = 'active';
      return !z.hitDone && z.lockLen - z.travel > 0.2;
    case 'slash1': case 'slash2': case 'slash3': {
      if (z.hitDone) return false;
      const { sl } = slashOf(z);
      out.shape = 'sector';
      out.yaw = z.yaw + THREE.MathUtils.degToRad(sl.offsetDeg);
      out.radius = slashRange(z);
      out.half = THREE.MathUtils.degToRad(sl.arcDeg);
      out.progress = Math.min(1, z.specialTime / slashWindup(z));
      return true;
    }
    case 'leapPrep': case 'leap': {
      const r = b.reaper!;
      out.shape = 'circle';
      out.x = z.lockPoint.x;
      out.z = z.lockPoint.z;
      out.radius = r.leapRadius;
      out.half = 0;
      const total = wind(z, r.leapWindup) + r.leapAir;
      out.progress = Math.min(1, (z.special === 'leap' ? wind(z, r.leapWindup) + z.specialTime : z.specialTime) / total);
      if (z.special === 'leap') out.mode = out.progress > 0.85 ? 'active' : 'warn';
      return true;
    }
    case 'spitPrep': {
      if (z.hitDone) return false;
      // 투사체 궤적 (가운데 줄). 2페이즈 부채꼴의 나머지 줄 · 착탄 범위는 bossExtraZones
      const pl = b.plague!;
      out.shape = 'lane';
      out.yaw = spitDir(z, (spitCount(z) - 1) / 2);
      out.half = pl.spitRadius + ctx.target.radius;
      out.radius = spitLength(z, ctx, out.yaw);
      out.progress = Math.min(1, z.specialTime / wind(z, pl.spitWindup));
      out.color = TOXIC_COLOR;
      return true;
    }
  }
  return false;
}

const extraTmp: DangerZone[] = Array.from({ length: 6 }, () => emptyZone());
/**
 * 보스가 한 번에 여러 범위를 보여 줄 때 (PLAGUE 투사체: 줄마다 착탄 범위 원 + 2페이즈 부채꼴의 양옆 줄).
 * 판정도 같은 값: 착탄 범위 = splashRadius, 줄 = 투사체 반경 + 플레이어 반경
 */
const extraOut: DangerZone[] = [];
export function bossExtraZones(z: Zombie, ctx: ZombieContext): readonly DangerZone[] {
  // 매 프레임 새 배열을 만들지 않음 (미리 만든 범위 객체를 다시 씀)
  const out = extraOut;
  out.length = 0;
  if (!z.alive || z.stats.kind !== 'boss' || z.state !== ZombieState.Special || z.special !== 'spitPrep' || z.hitDone) return out;
  const pl = bp(z).plague!;
  const n = spitCount(z);
  const prog = Math.min(1, z.specialTime / wind(z, pl.spitWindup));
  let k = 0;
  for (let i = 0; i < n && k < extraTmp.length; i++) {
    const yaw = spitDir(z, i);
    const len = spitLength(z, ctx, yaw);
    if (i !== (n - 1) / 2) {
      const l = extraTmp[k++];
      l.shape = 'lane'; l.x = z.position.x; l.z = z.position.z; l.yaw = yaw;
      l.half = pl.spitRadius + ctx.target.radius; l.radius = len; l.progress = prog; l.mode = 'warn'; l.color = TOXIC_COLOR;
      out.push(l);
    }
    const c = extraTmp[k++];
    c.shape = 'circle'; c.x = z.position.x + Math.sin(yaw) * len; c.z = z.position.z + Math.cos(yaw) * len; c.yaw = 0;
    c.half = 0; c.radius = pl.splashRadius; c.progress = prog; c.mode = 'warn'; c.color = TOXIC_COLOR;
    out.push(c);
  }
  return out;
}

/** 돌진 경로 길이: 앞쪽 장애물까지 (몸 반경만큼 여유) */
function chargeLength(z: Zombie, ctx: ZombieContext): number {
  const b = bp(z);
  const fx = Math.sin(z.yaw);
  const fz = Math.cos(z.yaw);
  const x1 = z.position.x + fx * b.chargeDistance;
  const z1 = z.position.z + fz * b.chargeDistance;
  let len = b.chargeDistance;
  if (ctx.collision.raycast(z.position.x, z.position.z, x1, z1, 0.6, ray)) len = b.chargeDistance * ray.t;
  return Math.max(0, len - z.stats.radius * 0.5);
}
/** 돌진 준비 시간: 첫 돌진은 chargeWindup, 2페이즈 연속 돌진의 두 번째는 chainWindup (방향을 바꿀 대응 시간) */
function chargeWindup(z: Zombie): number {
  const b = bp(z);
  return wind(z, z.stepNo > 0 ? b.phase2.chainWindup : b.chargeWindup);
}
/** 도약 착지 지점: 플레이어 위치 (최대 거리 · 장애물 앞까지) */
function leapTarget(z: Zombie, ctx: ZombieContext): void {
  const r = bp(z).reaper!;
  const t = ctx.target.position;
  const dx = t.x - z.position.x, dz = t.z - z.position.z;
  const d = Math.hypot(dx, dz) || 1;
  let len = Math.min(d, r.leapMaxDist);
  const x1 = z.position.x + (dx / d) * len, z1 = z.position.z + (dz / d) * len;
  if (ctx.collision.raycast(z.position.x, z.position.z, x1, z1, 0.6, ray)) len = Math.max(0, len * ray.t - z.stats.radius);
  z.lockLen = len;
  z.lockPoint.x = z.position.x + (dx / d) * len;
  z.lockPoint.z = z.position.z + (dz / d) * len;
}

const boss: EnemyBehavior = {
  interruptible: false,
  chase(z, dt, ctx, m) {
    if (tryPhase2(z, ctx)) return true;
    if (z.cdGap > 0) return bossMoveFor(z, dt, ctx, m);
    const type = bp(z).type;
    if (type === 'reaper') return reaperChase(z, dt, ctx, m);
    if (type === 'plague') return plagueChase(z, dt, ctx, m);
    return bruteChase(z, dt, ctx, m);
  },
  special(z, dt, ctx, m) {
    const s = z.stats;
    const b = bp(z);
    const t = ctx.target;
    m.mvx = m.mvz = 0;
    if (z.airY > 0 && z.special !== 'leap') z.airY = 0;
    // 공격 준비 · 회복 중에 체력이 기준 아래로 내려가도 바로 전환 (돌진 · 도약 중에는 끝난 뒤)
    if (z.special !== 'charge' && z.special !== 'leap' && z.special !== 'roar' && tryPhase2(z, ctx)) return;
    switch (z.special) {
      case 'roar':
        // 페이즈 전환 연출: 제자리에서 포효 (공격 없음 · 무적 아님)
        if (z.specialTime >= b.phase2.roarTime) { z.cdGap = 0.4; z.endSpecial(); }
        return;

      case 'melee': {
        // 근접 할퀴기: 준비(팔 들기) → 강타 → 빈틈
        const w = wind(z, b.meleeWindup);
        if (z.specialTime < w * 0.7) z.turnToward(m.toTarget, s.turnSpeed * 0.8, dt);
        if (!z.hitDone && z.specialTime >= w) {
          const zone = bossZone(z, ctx, zoneTmp) ? zoneTmp : null;
          z.hitDone = true;
          openWeak(z);
          const hit = zone ? z.strike(t, zone, s.attackDamage) : false;
          ctx.events.emit('bossSwing', z, hit ? 1 : 0);
        }
        if (z.specialTime >= w + b.meleeRecover) {
          z.cdA = cool(z, b.meleeInterval);
          z.cdGap = cool(z, b.patternGap);
          z.endSpecial();
        }
        return;
      }

      case 'slam': {
        // 지면 강타: 양팔을 들어 올림(바닥 원 표시) → 내려치는 순간 판정 · 충격파 → 빈틈
        const w = wind(z, b.slamWindup);
        if (!z.hitDone && z.specialTime >= w) {
          const zone = bossZone(z, ctx, zoneTmp) ? zoneTmp : null;
          z.hitDone = true;
          openWeak(z);
          const hit = zone ? z.strike(t, zone, s.attackDamage * b.slamDamageMul) : false;
          ctx.events.emit('slam', z, hit ? 1 : 0);
        }
        if (z.specialTime >= w + b.slamRecover) {
          z.cdC = cool(z, b.slamCooldown);
          z.cdGap = cool(z, b.patternGap);
          z.endSpecial();
        }
        return;
      }

      case 'chargePrep': {
        // 돌진 준비: 플레이어 쪽으로 몸을 돌리다가 마지막 chargeLock 초는 방향 고정 (경로 표시 그대로)
        const w = chargeWindup(z);
        if (z.specialTime < w - b.chargeLock) {
          z.turnToward(m.toTarget, 2.6, dt);
          z.lockLen = chargeLength(z, ctx);
        }
        if (z.specialTime >= w) {
          z.heading = z.yaw;
          z.travel = 0;
          const step = z.stepNo;
          z.setSpecial('charge');
          z.stepNo = step;
          ctx.events.emit('chargeStart', z);
        }
        return;
      }

      case 'charge': {
        // 돌진: 방향 고정. 플레이어에 닿거나 장애물에 부딪히거나 거리를 다 가면 종료
        z.steerHeading(m.toTarget, b.chargeTurnRate, dt);
        z.yaw = z.heading;
        m.mvx = Math.sin(z.heading) * b.chargeSpeed;
        m.mvz = Math.cos(z.heading) * b.chargeSpeed;
        z.travel += z.specialTime > dt * 1.5 ? z.moveSpeed * dt : b.chargeSpeed * dt;
        let hitPlayer = false;
        if (!z.hitDone && t.isAlive() && m.dist <= chargeHalfWidth(z, ctx) + 0.1) {
          z.hitDone = true;
          hitTmp.radius = m.dist + 1; // 몸이 닿은 순간 = 판정
          hitTmp.x = z.position.x; hitTmp.z = z.position.z;
          if (z.strike(t, hitTmp, s.attackDamage * b.chargeDamageMul)) ctx.events.emit('chargeHit', z);
          hitPlayer = true;
        }
        const wall = z.specialTime > 0.12 && z.blocked && z.moveSpeed < b.chargeSpeed * 0.5;
        const timeout = z.specialTime > z.lockLen / b.chargeSpeed + 0.5;
        if (hitPlayer || wall || z.travel >= z.lockLen || timeout) {
          if (wall) ctx.events.emit('chargeWall', z);
          // 2페이즈 연속 돌진: 빗나갔고 벽에 박히지 않았으면 한 번 더 (짧은 준비 + 경로 표시)
          if (p2(z) && !hitPlayer && !wall && z.stepNo + 1 < b.phase2.chain && t.isAlive()) {
            const next = z.stepNo + 1;
            z.setSpecial('chargePrep');
            z.stepNo = next;
            z.lockLen = chargeLength(z, ctx);
            ctx.events.emit('chargePrep', z, 1);
            return;
          }
          enterRecover(z, wall ? b.chargeWallRecover : b.chargeRecover);
          z.cdB = (p2(z) ? b.phase2.chargeCooldown : b.chargeCooldown) + z.aux;
        }
        return;
      }

      case 'slash1': case 'slash2': case 'slash3': {
        // REAPER 3연속 베기: 단계마다 준비(부채꼴 표시) → 판정 1회 → 다음 단계. 마지막 베기 뒤 빈틈
        const w = slashWindup(z);
        if (z.specialTime < w * 0.6) z.turnToward(m.toTarget, s.turnSpeed * 1.1, dt);
        // 베기마다 반 걸음 내딛음 (준비 중에만, 판정 범위는 판정 순간 위치 기준)
        if (z.specialTime < w && m.dist > 2) { m.mvx = Math.sin(z.yaw) * 1.2; m.mvz = Math.cos(z.yaw) * 1.2; }
        if (!z.hitDone && z.specialTime >= w) {
          const zone = bossZone(z, ctx, zoneTmp) ? zoneTmp : null;
          const { sl, i } = slashOf(z);
          z.hitDone = true;
          const hit = zone ? z.strike(t, zone, s.attackDamage * sl.damageMul) : false;
          ctx.events.emit('slash', z, i + (hit ? 10 : 0));
          if (i === 2) openWeak(z);
        }
        const follow = z.stepNo === 2 ? bp(z).reaper!.comboRecover : 0.12;
        if (z.hitDone && z.specialTime >= w + follow) {
          if (z.stepNo < 2) {
            const next = z.stepNo + 1;
            z.setSpecial(`slash${next + 1}`);
            z.stepNo = next;
          } else {
            z.cdA = cool(z, bp(z).reaper!.comboCooldown);
            z.cdGap = cool(z, b.patternGap);
            z.endSpecial();
          }
        }
        return;
      }

      case 'leapPrep': {
        // REAPER 도약 준비: 웅크리며 착지 지점(플레이어 위치)을 정하고, 마지막 leapLock 초는 지점 고정
        const r = b.reaper!;
        const w = wind(z, r.leapWindup);
        if (z.specialTime < w - r.leapLock) {
          z.turnToward(m.toTarget, 3, dt);
          leapTarget(z, ctx);
        }
        if (z.specialTime >= w) {
          z.heading = Math.atan2(z.lockPoint.x - z.position.x, z.lockPoint.z - z.position.z);
          z.yaw = z.heading;
          z.travel = 0;
          const lx = z.lockPoint.x, lz = z.lockPoint.z, len = z.lockLen;
          z.setSpecial('leap');
          z.lockPoint.x = lx; z.lockPoint.z = lz; z.lockLen = len;
          ctx.events.emit('leap', z);
        }
        return;
      }

      case 'leap': {
        // 공중: 착지 지점까지 포물선. 착지 순간 원 안이면 피해 (밖으로 나가면 회피)
        const r = b.reaper!;
        const k = Math.min(1, z.specialTime / r.leapAir);
        z.airY = Math.sin(Math.PI * k) * r.leapHeight;
        const rx = z.lockPoint.x - z.position.x, rz = z.lockPoint.z - z.position.z;
        const rem = Math.hypot(rx, rz);
        const left = Math.max(dt, r.leapAir - z.specialTime + dt);
        const sp = Math.min(rem / left, 30);
        if (rem > 0.05) { m.mvx = (rx / rem) * sp; m.mvz = (rz / rem) * sp; }
        if (z.specialTime >= r.leapAir) {
          z.airY = 0;
          const zone = bossZone(z, ctx, zoneTmp) ? zoneTmp : null;
          const hit = zone ? z.strike(t, zone, s.attackDamage * r.leapDamageMul) : false;
          ctx.events.emit('land', z, hit ? 1 : 0);
          z.cdB = cool(z, r.leapCooldown);
          enterRecover(z, r.leapRecover, 'land');
        }
        return;
      }

      case 'spitPrep': {
        // PLAGUE 독성 투사체: 몸을 돌려 조준(궤적 · 착탄 범위 표시) → 마지막 spitLock 초 고정 → 발사 → 빈틈
        const pl = b.plague!;
        const w = wind(z, pl.spitWindup);
        if (z.specialTime < w - pl.spitLock) z.turnToward(m.toTarget, s.turnSpeed * 1.2, dt);
        if (!z.hitDone && z.specialTime >= w) {
          z.hitDone = true;
          const n = spitCount(z);
          for (let i = 0; i < n; i++) {
            const yaw = spitDir(z, i);
            const len = spitLength(z, ctx, yaw);
            const fx = Math.sin(yaw), fz = Math.cos(yaw);
            ctx.events.bossSpit?.(z, z.position.x + fx * 0.6, 1.4, z.position.z + fz * 0.6, fx, fz, pl.spitSpeed, pl.spitRadius, s.attackDamage * 0.6, pl.splashRadius, Math.max(0.6, len - 0.6));
          }
          ctx.events.emit('toxicSpit', z, n);
          z.cdB = cool(z, pl.spitCooldown);
          enterRecover(z, pl.spitRecover);
        }
        return;
      }

      case 'poolPrep': {
        // PLAGUE 독성 장판: 몸을 부풀리는 동안 장판 위치에 녹색 원 표시 → 시간이 되면 장판 생성 (장판 시스템이 판정)
        const pl = b.plague!;
        const w = wind(z, pl.poolWindup);
        if (z.specialTime >= w) {
          ctx.events.emit('pools', z);
          z.cdC = cool(z, pl.poolCooldown);
          enterRecover(z, pl.poolRecover);
        }
        return;
      }

      case 'recover': case 'land':
        // 공격 후 빈틈 (약점 노출). 회복 시간은 2페이즈에도 그대로
        if (z.specialTime >= z.aux) {
          z.cdGap = cool(z, b.patternGap);
          z.endSpecial();
        }
        return;

      default:
        z.endSpecial();
    }
  },
  zone(z, ctx, out) {
    return bossZone(z, ctx, out);
  },
};

function enterRecover(z: Zombie, seconds: number, name = 'recover'): void {
  z.setSpecial(name);
  z.aux = seconds;
  openWeak(z);
}

// ── 유형별 추적 중 공격 선택
function bruteChase(z: Zombie, dt: number, ctx: ZombieContext, m: MoveInfo): boolean {
  const b = bp(z);
  const slamR = b.slamTrigger * (p2(z) ? b.phase2.slamRadiusMul : 1);
  if (m.dist <= b.meleeRange * 0.9 && z.cdA <= 0) {
    // 가까우면 근접. 지면 강타가 준비됐으면 가끔 강타로 섞음
    if (z.cdC <= 0 && Math.random() < 0.35) startSlam(z, ctx);
    else z.setSpecial('melee');
    return true;
  }
  if (m.dist <= slamR && z.cdC <= 0) {
    startSlam(z, ctx);
    return true;
  }
  if (z.cdB <= 0 && z.hasLos && m.dist >= b.chargeMinDist && m.dist <= b.chargeMaxDist) {
    z.setSpecial('chargePrep');
    z.stepNo = 0;
    z.lockLen = chargeLength(z, ctx);
    ctx.events.emit('chargePrep', z);
    return true;
  }
  return bossMove(z, dt, ctx, m);
}

function reaperChase(z: Zombie, dt: number, ctx: ZombieContext, m: MoveInfo): boolean {
  const r = bp(z).reaper!;
  if (m.dist <= r.comboTrigger && z.cdA <= 0) {
    z.setSpecial('slash1');
    z.stepNo = 0;
    return true;
  }
  if (z.cdB <= 0 && z.hasLos && m.dist >= r.leapMinDist && m.dist <= r.leapMaxDist + 3) {
    z.setSpecial('leapPrep');
    leapTarget(z, ctx);
    ctx.events.emit('leapPrep', z);
    return true;
  }
  return bossMove(z, dt, ctx, m);
}

function plagueChase(z: Zombie, dt: number, ctx: ZombieContext, m: MoveInfo): boolean {
  const b = bp(z);
  const pl = b.plague!;
  if (m.dist <= b.meleeRange * 0.9 && z.cdA <= 0) { z.setSpecial('melee'); return true; }
  if (z.cdC <= 0 && m.dist <= pl.spitRange) {
    z.setSpecial('poolPrep');
    ctx.events.bossPools?.(z, poolSpots(z, ctx), poolRadius(z), wind(z, pl.poolWindup), p2(z) ? pl.spreadMaxPools : pl.maxPools);
    ctx.events.emit('poolPrep', z);
    return true;
  }
  if (z.cdB <= 0 && z.hasLos && m.dist <= pl.spitRange) {
    z.setSpecial('spitPrep');
    ctx.events.emit('spitWindup', z);
    return true;
  }
  return plagueMove(z, dt, ctx, m);
}

const spotsTmp = [{ x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }];
/** 장판 위치: 하나는 플레이어 자리, 나머지는 그 둘레 (사이 간격 poolSpacing → 장판 사이로 빠져나갈 길이 남음) */
function poolSpots(z: Zombie, ctx: ZombieContext): { x: number; z: number }[] {
  const pl = bp(z).plague!;
  const n = Math.min(spotsTmp.length, p2(z) ? pl.spreadCount : pl.poolCount);
  const t = ctx.target.position;
  const out: { x: number; z: number }[] = [];
  const a0 = Math.random() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const sp = spotsTmp[i];
    if (i === 0) { sp.x = t.x; sp.z = t.z; }
    else {
      const a = a0 + ((i - 1) / Math.max(1, n - 1)) * Math.PI * 2;
      sp.x = t.x + Math.sin(a) * pl.poolSpacing * 1.4;
      sp.z = t.z + Math.cos(a) * pl.poolSpacing * 1.4;
    }
    out.push(sp);
  }
  return out;
}

/** PLAGUE 이동: 선호 거리 유지 (가까우면 물러나고, 멀거나 안 보이면 다가감, 사이면 옆걸음) */
function plagueMove(z: Zombie, dt: number, ctx: ZombieContext, m: MoveInfo): boolean {
  const pl = bp(z).plague!;
  if (m.dist > pl.preferMax || !z.hasLos) return bossMove(z, dt, ctx, m);
  const ax = Math.sin(m.toTarget), az = Math.cos(m.toTarget);
  const sp = bossSpeed(z);
  if (m.dist < pl.preferMin) { m.mvx = -ax * sp * 0.8; m.mvz = -az * sp * 0.8; }
  else { m.mvx = az * z.strafeDir * sp * 0.45; m.mvz = -ax * z.strafeDir * sp * 0.45; }
  if (z.blocked) z.strafeDir = -z.strafeDir as 1 | -1;
  z.turnToward(m.toTarget, z.stats.turnSpeed, dt);
  return true;
}

function bossMoveFor(z: Zombie, dt: number, ctx: ZombieContext, m: MoveInfo): boolean {
  return bp(z).type === 'plague' ? plagueMove(z, dt, ctx, m) : bossMove(z, dt, ctx, m);
}

/** 2페이즈 전환: 체력 기준(40%) 이하에서 단 한 번 (짧은 포효 연출, 무적 아님) */
function tryPhase2(z: Zombie, ctx: ZombieContext): boolean {
  if (z.phase !== 1 || z.health > z.maxHealth * bp(z).phase2.threshold) return false;
  z.phase = 2;
  z.phaseShifts++;
  z.setSpecial('roar');
  ctx.events.emit('phase2', z);
  return true;
}

const hitTmp: DangerZone = { ...emptyZone(), shape: 'circle' };

function startSlam(z: Zombie, ctx: ZombieContext): void {
  z.setSpecial('slam');
  ctx.events.emit('roar', z, 0);
}

/** 보스 기본 이동: 곡선 추적 (2페이즈 속도 증가) */
function bossMove(z: Zombie, dt: number, ctx: ZombieContext, m: MoveInfo): boolean {
  const s = z.stats;
  const contact = s.radius + ctx.target.radius + 0.3;
  if (m.dist < contact) {
    z.turnToward(m.toTarget, s.turnSpeed, dt);
    m.mvx = m.mvz = 0;
    return true;
  }
  z.pathDirection(ctx, m, tmpDir);
  const want = Math.atan2(tmpDir.x, tmpDir.z);
  const diff = z.steerHeading(want, s.steerRate, dt);
  const k = Math.max(0.35, Math.cos(Math.min(Math.PI / 2, Math.abs(diff))));
  const sp = bossSpeed(z) * k;
  m.mvx = Math.sin(z.heading) * sp;
  m.mvz = Math.cos(z.heading) * sp;
  z.turnToward(m.dist < 6 && z.hasLos ? m.toTarget : z.heading, s.turnSpeed, dt);
  return true;
}

/** 종류 → 행동 모듈 (워커 · 탱커는 공통 근접 AI 만 사용) */
export const ENEMY_BEHAVIORS: Partial<Record<string, EnemyBehavior>> = {
  runner,
  spitter,
  exploder,
  boss,
};

/** 지금 표시할 위험 범위 (행동 모듈 범위 + 탱커 등 일반 공격 범위) */
export function dangerZone(z: Zombie, ctx: ZombieContext, out: DangerZone): boolean {
  if (!z.alive) return false;
  const b = ENEMY_BEHAVIORS[z.stats.kind];
  if (b?.zone && b.zone(z, ctx, out)) return true;
  return z.meleeZone(out);
}

/** 지금 보스 특수 행동의 판정 시각 (준비 시간, 2페이즈 · 광폭 배율 적용). 애니메이션 타격 프레임을 여기에 맞춘다. 없으면 0 */
export function bossHitTime(z: Zombie): number {
  const b = z.stats.boss;
  if (!b || z.state !== ZombieState.Special) return 0;
  switch (z.special) {
    case 'melee': return wind(z, b.meleeWindup);
    case 'slam': return wind(z, b.slamWindup);
    case 'chargePrep': return chargeWindup(z);
    case 'slash1': case 'slash2': case 'slash3': return slashWindup(z);
    case 'leapPrep': return b.reaper ? wind(z, b.reaper.leapWindup) : 0;
    case 'spitPrep': return b.plague ? wind(z, b.plague.spitWindup) : 0;
    case 'poolPrep': return b.plague ? wind(z, b.plague.poolWindup) : 0;
  }
  return 0;
}
