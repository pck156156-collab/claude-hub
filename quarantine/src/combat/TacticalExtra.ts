import * as THREE from 'three';
import { kitMesh } from '../player/GearModels';
import { CollisionWorld, RayHit } from '../world/Collision';
import { TACTICAL, TacticalId } from '../meta/Tactical';
import type { Zombie } from '../enemies/Zombie';

/**
 * 5차 전술 보급품: 클레이모어 지뢰 · 바리케이드 · 아드레날린 · 연막탄(착탄 뒤) · 화염방사기 · 포격 요청.
 * 피해는 Game 이 공통 판정(combat.apply)으로 넣는다 (onHit · onBlast).
 */
export interface ExtraPlayer {
  readonly position: THREE.Vector3;
  readonly dead: boolean;
  readonly bodyAimYaw: number;
  readonly aimDistance: number;
}
export interface ExtraFx {
  shockwave(x: number, z: number, radius: number, color: number, life?: number, alpha?: number): void;
  explosion(center: THREE.Vector3, radius: number): void;
  dustBurst(center: THREE.Vector3, scale: number): void;
  flameJet?(x: number, y: number, z: number, dx: number, dz: number, len: number): void;
  smokeCloud?(x: number, z: number, radius: number): void;
}

type Claymore = { active: boolean; x: number; z: number; yaw: number; arm: number; fuse: number };

export class TacticalExtra {
  readonly claymores: Claymore[] = [{ active: false, x: 0, z: 0, yaw: 0, arm: 0, fuse: -1 }, { active: false, x: 0, z: 0, yaw: 0, arm: 0, fuse: -1 }];
  readonly barricade = { active: false, x: 0, z: 0, yaw: 0, hp: 0, t: 0, hitFx: 0 };
  readonly adrenaline = { active: false, t: 0 };
  readonly smokes = [{ active: false, x: 0, z: 0, t: 0, puff: 0 }, { active: false, x: 0, z: 0, t: 0, puff: 0 }];
  readonly flamer = { active: false, t: 0, tick: 0, fx: 0 };
  readonly strike = { active: false, x: 0, z: 0, t: 0, fired: 0, pulse: 0 };
  stats = { claymores: 0, claymoreBlasts: 0, barricades: 0, barricadeBlocked: 0, adrenaline: 0, smokes: 0, smokeSlowed: 0, flamerTicks: 0, strikes: 0, shells: 0 };
  /** 공통 피해 (Game → combat.apply) */
  onHit: ((z: Zombie, damage: number, source: string, dx: number, dz: number, knockback: number) => void) | null = null;
  /** 범위 폭발 (가운데 damage → 가장자리 절반), RPG 와 같음 */
  onBlast: ((x: number, z: number, radius: number, damage: number, source: string) => void) | null = null;
  onBarricadeBroken: (() => void) | null = null;
  /** 폭발 소리 · 화면 흔들림 (클레이모어) */
  onBoom: ((x: number, z: number) => void) | null = null;
  random: () => number = Math.random;

  private readonly mineMeshes: THREE.Group[] = [];
  private readonly wallMesh: THREE.Group;
  private readonly wallPanels: THREE.Mesh[] = [];
  private readonly markMesh: THREE.Mesh;
  private readonly res: { g: THREE.BufferGeometry[]; m: THREE.Material[] } = { g: [], m: [] };
  private readonly ray: RayHit = { t: 0, x: 0, z: 0, nx: 0, nz: 0, collider: null as never };
  private readonly v = new THREE.Vector3();
  private clock = 0;

  constructor(private readonly scene: THREE.Scene, private readonly collision: CollisionWorld, private readonly fx: ExtraFx) {
    const g = <T extends THREE.BufferGeometry>(x: T): T => { this.res.g.push(x); return x; };
    const m = <T extends THREE.Material>(x: T): T => { this.res.m.push(x); return x; };
    const olive = m(new THREE.MeshStandardMaterial({ color: 0x5d6236, roughness: 0.8 }));
    const dark = m(new THREE.MeshStandardMaterial({ color: 0x1c1f22, roughness: 0.7 }));
    const red = m(new THREE.MeshBasicMaterial({ color: 0xff3030, toneMapped: false }));
    // 클레이모어: 휘어진 몸통 + 가위 다리 + 빨간 불
    for (let i = 0; i < 2; i++) {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(g(new THREE.CylinderGeometry(0.42, 0.42, 0.16, 12, 1, true, -0.55, 1.1).translate(0, 0.2, -0.36)), olive);
      body.material = olive;
      const back = new THREE.Mesh(g(new THREE.BoxGeometry(0.4, 0.15, 0.05).translate(0, 0.2, 0.02)), olive);
      const legGeo = g(new THREE.CylinderGeometry(0.012, 0.012, 0.18, 4));
      for (const s of [-1, 1]) { const leg = new THREE.Mesh(legGeo, dark); leg.position.set(0.14 * s, 0.07, 0.02); leg.rotation.z = 0.35 * s; grp.add(leg); }
      const led = new THREE.Mesh(g(new THREE.SphereGeometry(0.025, 6, 4).translate(0.12, 0.3, 0.02)), red);
      led.name = 'led';
      grp.add(body, back, led);
      grp.scale.setScalar(1.3);
      grp.visible = false;
      scene.add(grp);
      this.mineMeshes.push(grp);
    }
    // 바리케이드: 철판 3장 + 받침 + 모래주머니
    this.wallMesh = new THREE.Group();
    const plate = m(new THREE.MeshStandardMaterial({ color: 0x6b6f72, roughness: 0.55, metalness: 0.55 }));
    const rust = m(new THREE.MeshStandardMaterial({ color: 0x7a5236, roughness: 0.8, metalness: 0.2 }));
    const sand = m(new THREE.MeshStandardMaterial({ color: 0x9c8a62, roughness: 0.95 }));
    const panelGeo = g(new THREE.BoxGeometry(1.0, 1.15, 0.07).translate(0, 0.72, 0));
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(panelGeo, i === 1 ? rust : plate);
      p.position.set((i - 1) * 1.05, 0, (i % 2) * 0.05);
      p.rotation.y = (i - 1) * 0.06;
      p.castShadow = true;
      this.wallPanels.push(p);
      this.wallMesh.add(p);
    }
    const bagGeo = g(new THREE.CapsuleGeometry(0.16, 0.42, 3, 8).rotateZ(Math.PI / 2));
    for (let i = 0; i < 6; i++) {
      const b = new THREE.Mesh(bagGeo, sand);
      b.position.set(-1.35 + i * 0.54, 0.15, -0.22);
      b.rotation.y = (i % 2 ? 0.1 : -0.08);
      this.wallMesh.add(b);
    }
    const strutGeo = g(new THREE.BoxGeometry(0.06, 0.06, 0.6));
    for (const x of [-1.05, 0, 1.05]) { const s = new THREE.Mesh(strutGeo, dark); s.position.set(x, 0.45, 0.28); s.rotation.x = 0.8; this.wallMesh.add(s); }
    this.wallMesh.visible = false;
    scene.add(this.wallMesh);
    // 포격 표시: 바닥 빨간 원
    this.markMesh = new THREE.Mesh(g(new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2)),
      m(new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false })));
    this.markMesh.visible = false;
    this.markMesh.renderOrder = 4;
    scene.add(this.markMesh);
  }

  /** Higgsfield 모델로 바꾸기 (클레이모어 · 바리케이드). 빨간 불은 그대로 */
  private wallModel: THREE.Mesh | null = null;
  applyModels(): void {
    for (const grp of this.mineMeshes) {
      const m = kitMesh('kit_claymore', 0.46, 'x', true);
      if (!m) break;
      const led = grp.getObjectByName('led')!;
      for (const c of grp.children) if (c !== led) c.visible = false;
      led.position.set(-0.12, 0.08, 0);
      grp.add(m);
    }
    const w = kitMesh('kit_barricade', 3.1, 'x', true, [0, Math.PI, 0]);
    if (w) {
      for (const c of this.wallMesh.children) c.visible = false;
      w.scale.y = 0.8;
      this.wallMesh.add(w);
      this.wallModel = w;
    }
  }

  reset(): void {
    for (const c of this.claymores) c.active = false;
    for (const s of this.smokes) s.active = false;
    this.barricade.active = this.adrenaline.active = this.flamer.active = this.strike.active = false;
    this.stats = { claymores: 0, claymoreBlasts: 0, barricades: 0, barricadeBlocked: 0, adrenaline: 0, smokes: 0, smokeSlowed: 0, flamerTicks: 0, strikes: 0, shells: 0 };
    this.render();
  }

  /** 지금 쓸 수 없는 이유 (작동 중 · 자리 없음) */
  blocked(id: TacticalId): 'active' | 'state' | null {
    if (id === 'adrenaline' && this.adrenaline.active) return 'active';
    if (id === 'flamer' && this.flamer.active) return 'active';
    if (id === 'airstrike' && this.strike.active) return 'active';
    if (id === 'claymore' && this.claymores.every((c) => c.active)) return 'state';
    return null;
  }

  /** 앞쪽 dist m (장애물 앞이면 그 앞) */
  private ahead(p: ExtraPlayer, dist: number, pad: number): { x: number; z: number } {
    const yaw = p.bodyAimYaw;
    let x1 = p.position.x + Math.sin(yaw) * dist, z1 = p.position.z + Math.cos(yaw) * dist;
    if (this.collision.raycast(p.position.x, p.position.z, x1, z1, 0.6, this.ray)) {
      const t = Math.max(0, this.ray.t * dist - pad) / dist;
      x1 = p.position.x + (x1 - p.position.x) * t;
      z1 = p.position.z + (z1 - p.position.z) * t;
    }
    return { x: x1, z: z1 };
  }

  /** 사용 (수량 검사 · 차감은 TacticalSystem). smoke 는 던진 뒤 land 에서 */
  use(id: TacticalId, p: ExtraPlayer): void {
    const def = TACTICAL[id];
    if (id === 'claymore') {
      const c = this.claymores.find((o) => !o.active)!;
      const a = this.ahead(p, def.range ?? 1.6, 0.4);
      Object.assign(c, { active: true, x: a.x, z: a.z, yaw: p.bodyAimYaw, arm: 0.8, fuse: -1 });
      this.stats.claymores++;
    } else if (id === 'barricade') {
      const a = this.ahead(p, def.range ?? 2.4, 0.5);
      Object.assign(this.barricade, { active: true, x: a.x, z: a.z, yaw: p.bodyAimYaw, hp: def.hp ?? 600, t: def.time ?? 40, hitFx: 0 });
      this.v.set(a.x, 0, a.z);
      this.fx.dustBurst(this.v, 1.4);
      this.stats.barricades++;
    } else if (id === 'adrenaline') {
      Object.assign(this.adrenaline, { active: true, t: def.time ?? 8 });
      this.fx.shockwave(p.position.x, p.position.z, 1.7, 0xff5d8f, 0.45, 0.75);
      this.stats.adrenaline++;
    } else if (id === 'flamer') {
      Object.assign(this.flamer, { active: true, t: def.time ?? 6, tick: 0, fx: 0 });
    } else if (id === 'airstrike') {
      const dist = Math.max(3, Math.min(def.range ?? 18, p.aimDistance));
      const a = this.ahead(p, dist, 0.3);
      Object.assign(this.strike, { active: true, x: a.x, z: a.z, t: 0, fired: 0, pulse: 0 });
      this.stats.strikes++;
    }
  }

  /** 던진 연막탄이 떨어진 곳 */
  landSmoke(x: number, z: number): void {
    const s = this.smokes.find((o) => !o.active) ?? this.smokes[0];
    Object.assign(s, { active: true, x, z, t: TACTICAL.smoke.time ?? 8, puff: 0 });
    this.fx.smokeCloud?.(x, z, TACTICAL.smoke.radius ?? 4.5);
    this.stats.smokes++;
  }

  /** 플레이어가 연막 안에 있는지 (원거리 좀비 조준 불가) */
  inSmoke(x: number, z: number): boolean {
    const r = TACTICAL.smoke.radius ?? 4.5;
    return this.smokes.some((s) => s.active && Math.hypot(x - s.x, z - s.z) <= r);
  }

  step(dt: number, zombies: readonly Zombie[], p: ExtraPlayer): void {
    this.clock += dt;
    // 아드레날린
    const ad = this.adrenaline;
    if (ad.active) { ad.t -= dt; if (ad.t <= 0 || p.dead) ad.active = false; }
    // 클레이모어: 앞쪽 부채꼴 3m 안에 적 (또는 1m 안) → 0.15초 뒤 폭발
    const cm = TACTICAL.claymore;
    for (const c of this.claymores) {
      if (!c.active) continue;
      if (c.arm > 0) { c.arm -= dt; continue; }
      if (c.fuse < 0) {
        const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
        for (const zb of zombies) {
          if (!zb.alive) continue;
          const dx = zb.position.x - c.x, dz = zb.position.z - c.z, d = Math.hypot(dx, dz);
          const r = zb.stats.kind === 'boss' ? 1.2 : 0.3;
          if (d < 1 + r || (d < 3 + r && (dx * fx + dz * fz) / Math.max(1e-6, d) > Math.cos(((cm.arcDeg ?? 55) * Math.PI) / 180))) { c.fuse = 0.15; break; }
        }
      } else {
        c.fuse -= dt;
        if (c.fuse <= 0) this.detonateClaymore(c, zombies);
      }
    }
    // 바리케이드: 좀비를 판 밖으로 밀어냄, 닿은 좀비가 때려 내구도 감소
    const b = this.barricade;
    if (b.active) {
      b.t -= dt;
      b.hitFx -= dt;
      const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
      const hw = 1.6, hd = 0.22;
      let dmg = 0;
      for (const zb of zombies) {
        if (!zb.alive) continue;
        const dx = zb.position.x - b.x, dz = zb.position.z - b.z;
        if (dx * dx + dz * dz > 16) continue;
        // 로컬: lx = 판 방향(옆), lz = 앞뒤
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        const r = zb.stats.radius ?? 0.4;
        if (Math.abs(lx) > hw + r || Math.abs(lz) > hd + r) continue;
        const pz = hd + r - Math.abs(lz), px = hw + r - Math.abs(lx);
        let nlx = lx, nlz = lz;
        if (pz < px) nlz = Math.sign(lz || 1) * (hd + r); else nlx = Math.sign(lx || 1) * (hw + r);
        zb.position.x = b.x + nlx * c + nlz * s;
        zb.position.z = b.z - nlx * s + nlz * c;
        this.stats.barricadeBlocked++;
        dmg += zb.stats.kind === 'boss' ? 140 : zb.stats.kind === 'tank' ? 60 : 22;
      }
      b.hp -= dmg * dt;
      if (dmg > 0 && b.hitFx <= 0) { b.hitFx = 0.35; this.v.set(b.x, 0.6, b.z); this.fx.dustBurst(this.v, 0.4); }
      if (b.hp <= 0 || b.t <= 0) {
        b.active = false;
        this.v.set(b.x, 0.3, b.z);
        this.fx.dustBurst(this.v, 1.6);
        if (b.hp <= 0) this.onBarricadeBroken?.();
      }
    }
    // 연막: 안의 좀비 감속 (보스는 조금만)
    const sr = TACTICAL.smoke.radius ?? 4.5;
    for (const sm of this.smokes) {
      if (!sm.active) continue;
      sm.t -= dt;
      sm.puff -= dt;
      if (sm.t <= 0) { sm.active = false; continue; }
      if (sm.puff <= 0) { sm.puff = 0.35; if (sm.t > 0.8) this.fx.smokeCloud?.(sm.x, sm.z, sr); }
      for (const zb of zombies) {
        if (!zb.alive || Math.hypot(zb.position.x - sm.x, zb.position.z - sm.z) > sr) continue;
        if (zb.slowT <= 0) this.stats.smokeSlowed++;
        zb.slowT = Math.max(zb.slowT, 0.25);
        zb.slowMul = Math.min(zb.slowT > 0 && zb.slowMul < 1 ? zb.slowMul : 1, zb.stats.kind === 'boss' ? 0.8 : 0.55);
      }
    }
    // 화염방사기: 조준 방향 부채꼴, 0.2초마다 피해
    const f = this.flamer;
    if (f.active) {
      f.t -= dt;
      if (f.t <= 0 || p.dead) f.active = false;
      else {
        const def = TACTICAL.flamer;
        const yaw = p.bodyAimYaw, fx = Math.sin(yaw), fz = Math.cos(yaw);
        let len = def.range ?? 5.5;
        if (this.collision.raycast(p.position.x, p.position.z, p.position.x + fx * len, p.position.z + fz * len, 1.0, this.ray)) len = Math.max(0.8, this.ray.t * len);
        f.fx -= dt;
        if (f.fx <= 0) { f.fx = 1 / 60; this.fx.flameJet?.(p.position.x + fx * 0.6, 1.1, p.position.z + fz * 0.6, fx, fz, len); }
        f.tick -= dt;
        if (f.tick <= 0) {
          f.tick = 0.2;
          this.stats.flamerTicks++;
          const cos = Math.cos(((def.arcDeg ?? 24) * Math.PI) / 180);
          for (const zb of zombies) {
            if (!zb.alive) continue;
            const dx = zb.position.x - p.position.x, dz = zb.position.z - p.position.z, d = Math.hypot(dx, dz);
            const r = zb.stats.kind === 'boss' ? 1.2 : 0.35;
            if (d > len + r || d < 1e-3) continue;
            if ((dx * fx + dz * fz) / d < cos && d > 1.2) continue;
            this.onHit?.(zb, (def.dps ?? 90) * 0.2, 'tactical:flamer', dx / d, dz / d, 0.6);
          }
        }
      }
    }
    // 포격: 표시 → delay 뒤 0.35초 간격으로 포탄
    const st = this.strike;
    if (st.active) {
      const def = TACTICAL.airstrike;
      st.t += dt;
      st.pulse -= dt;
      if (st.pulse <= 0 && st.fired === 0) { st.pulse = 0.4; this.fx.shockwave(st.x, st.z, def.radius ?? 3.5, 0xff3030, 0.35, 0.5); }
      const delay = def.delay ?? 1.8, n = def.shells ?? 3;
      while (st.fired < n && st.t >= delay + st.fired * 0.35) {
        const a = this.random() * Math.PI * 2, r = st.fired === 0 ? 0 : 0.8 + this.random() * 1.2;
        const x = st.x + Math.cos(a) * r, z = st.z + Math.sin(a) * r;
        this.v.set(x, 0, z);
        this.fx.explosion(this.v, def.radius ?? 3.5);
        this.onBlast?.(x, z, def.radius ?? 3.5, def.damage ?? 200, 'tactical:airstrike');
        st.fired++;
        this.stats.shells++;
      }
      if (st.fired >= n) st.active = false;
    }
  }

  private detonateClaymore(c: Claymore, zombies: readonly Zombie[]): void {
    const def = TACTICAL.claymore;
    c.active = false;
    this.stats.claymoreBlasts++;
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    const range = def.radius ?? 6, cos = Math.cos(((def.arcDeg ?? 55) * Math.PI) / 180), dmg = def.damage ?? 220;
    for (const zb of zombies) {
      if (!zb.alive) continue;
      const dx = zb.position.x - c.x, dz = zb.position.z - c.z, d = Math.hypot(dx, dz);
      const r = zb.stats.kind === 'boss' ? 1.2 : 0.3;
      if (d > range + r) continue;
      if (d > 1.2 && (dx * fx + dz * fz) / d < cos) continue;
      this.onHit?.(zb, dmg * (1 - 0.5 * Math.min(1, d / range)), 'tactical:claymore', d > 1e-3 ? dx / d : fx, d > 1e-3 ? dz / d : fz, 6);
    }
    this.v.set(c.x + fx * 0.6, 0.3, c.z + fz * 0.6);
    this.fx.explosion(this.v, 2.2);
    this.fx.shockwave(c.x + fx * 2.5, c.z + fz * 2.5, 3, 0xffa050, 0.3, 0.45);
    this.onBoom?.(c.x, c.z);
  }

  render(): void {
    for (let i = 0; i < this.claymores.length; i++) {
      const c = this.claymores[i], m = this.mineMeshes[i];
      m.visible = c.active;
      if (!c.active) continue;
      m.position.set(c.x, 0, c.z);
      m.rotation.y = c.yaw + Math.PI;
      const led = m.getObjectByName('led');
      if (led) led.visible = c.arm > 0 ? Math.sin(this.clock * 20) > 0 : Math.sin(this.clock * 5) > 0.3;
    }
    const b = this.barricade;
    this.wallMesh.visible = b.active;
    if (b.active) {
      this.wallMesh.position.set(b.x, 0, b.z);
      this.wallMesh.rotation.y = b.yaw + Math.PI;
      // 내구도가 줄면 철판이 기울어짐
      const k = 1 - Math.max(0, b.hp) / (TACTICAL.barricade.hp ?? 600);
      for (let i = 0; i < this.wallPanels.length; i++) this.wallPanels[i].rotation.x = k * (i === 1 ? 0.25 : 0.14) * (i % 2 ? 1 : -1);
      if (this.wallModel) this.wallModel.rotation.x = -k * 0.08;
    }
    const st = this.strike;
    this.markMesh.visible = st.active;
    if (st.active) {
      const r = TACTICAL.airstrike.radius ?? 3.5;
      this.markMesh.position.set(st.x, 0.06, st.z);
      this.markMesh.scale.setScalar(r * (0.9 + 0.1 * Math.sin(this.clock * 16)));
    }
  }

  dispose(): void {
    for (const m of this.mineMeshes) this.scene.remove(m);
    this.scene.remove(this.wallMesh, this.markMesh);
    for (const x of this.res.g) x.dispose();
    for (const x of this.res.m) x.dispose();
  }
}
