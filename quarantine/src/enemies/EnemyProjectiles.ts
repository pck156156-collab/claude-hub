import * as THREE from 'three';
import { fxTexture } from '../effects/FxTextures';
import { HitInfo } from '../combat/Damageable';
import { CollisionWorld, RayHit, segmentCircle } from '../world/Collision';
import { SPIT_LIMITS } from './EnemyData';
import { AttackTarget } from './Zombie';

interface Spit {
  active: boolean;
  x: number; y: number; z: number;
  px: number; pz: number;
  dx: number; dz: number;
  speed: number;
  radius: number;
  damage: number;
  traveled: number;
  range: number;
  sourceId: string;
  age: number;
  /** 착탄 범위 피해 반경 (보스 독성 투사체). 0 이면 직격만 */
  splash: number;
  /** 이 투사체의 공격 ID (직격 + 범위 피해가 겹쳐도 한 번만) */
  attackId: number;
}

let nextShotId = 2_000_000;

const CAPACITY = 20;

/**
 * 스피터의 독성 투사체 (객체 풀 + InstancedMesh).
 * - 직선 비행, 장애물(벽 · 건물)을 통과하지 않음 (이동 구간 전체를 레이캐스트)
 * - 플레이어와 닿으면 피해를 주고 사라짐 (무적 시간 중이어도 사라짐)
 * - 표시: 빛나는 독 덩어리 + 진행 반대쪽으로 늘어난 꼬리 + 바닥 그림자(위치 · 방향 확인용)
 * - 동시 비행 수 · 발사 간격 제한 (SPIT_LIMITS): 여러 마리가 한꺼번에 쏟아붓지 않도록
 */
export class EnemyProjectiles {
  private readonly pool: Spit[] = [];
  private readonly ball: THREE.InstancedMesh;
  private readonly trail: THREE.InstancedMesh;
  private readonly shadow: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly ray: RayHit = { t: 0, x: 0, z: 0, nx: 0, nz: 0, collider: null as never };
  private readonly hit: HitInfo = { damage: 0, point: new THREE.Vector3(), direction: new THREE.Vector3(), sourceId: '' };
  private lastFire = -10;
  /** 발사 예약 (준비 동작 시작 시점에 자리 확보 → 준비 중인 스피터 수까지 제한). 오래된 예약은 만료 */
  private readonly reservations: number[] = [];
  private clock = 0;
  private readonly disposables: { dispose(): void }[] = [];
  /** 통계 (테스트 · 디버그) */
  stats = { fired: 0, hitPlayer: 0, hitWall: 0, expired: 0, denied: 0, splashHit: 0, bossFired: 0 };

  /** 충돌 지점 (이펙트): 벽이면 wall=true */
  onImpact: ((x: number, y: number, z: number, wall: boolean, splash: number) => void) | null = null;

  constructor(private readonly scene: THREE.Scene, private readonly collision: CollisionWorld, private readonly target: AttackTarget) {
    for (let i = 0; i < CAPACITY; i++) {
      this.pool.push({ active: false, x: 0, y: 0, z: 0, px: 0, pz: 0, dx: 0, dz: 1, speed: 0, radius: 0.25, damage: 0, traveled: 0, range: 0, sourceId: '', age: 0, splash: 0, attackId: 0 });
    }
    const ballGeo = new THREE.IcosahedronGeometry(1, 1);
    const ballMat = new THREE.MeshBasicMaterial({ color: 0x9dff4a, toneMapped: false });
    const trailGeo = new THREE.ConeGeometry(1, 1, 8, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    const trailMat = new THREE.MeshBasicMaterial({ color: 0x6fe830, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const shadowGeo = new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false });
    this.disposables.push(ballGeo, ballMat, trailGeo, trailMat, shadowGeo, shadowMat);
    this.ball = this.instanced(ballGeo, ballMat, 'spit-ball');
    this.trail = this.instanced(trailGeo, trailMat, 'spit-trail');
    this.trail.renderOrder = 5;
    // Higgsfield 독 덩어리 그림: 카메라를 보는 판, 꼬리가 날아온 쪽으로 (없으면 공 · 원뿔만)
    const globTex = fxTexture('acidGlob', () => { this.globReady = true; });
    if (globTex) {
      const globGeo = new THREE.PlaneGeometry(1, 1);
      const globMat = new THREE.MeshBasicMaterial({ map: globTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      this.disposables.push(globGeo, globMat);
      this.glob = this.instanced(globGeo, globMat, 'spit-glob');
      this.glob.renderOrder = 6;
    }
    this.shadow = this.instanced(shadowGeo, shadowMat, 'spit-shadow');
    this.shadow.renderOrder = 2;
    for (let i = 0; i < CAPACITY; i++) this.shadow.setColorAt(i, this.safeColor);
  }

  private glob: THREE.InstancedMesh | null = null;
  private globReady = false;
  /** 독 덩어리 판을 카메라 쪽으로 돌리는 데 씀 (Game 이 넣어 줌) */
  camera: THREE.Camera | null = null;
  private readonly sp0 = new THREE.Vector3();
  private readonly sp1 = new THREE.Vector3();
  private readonly qz = new THREE.Quaternion();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  private readonly safeColor = new THREE.Color(0x2c5a10);
  private readonly dangerColor = new THREE.Color(0xff3a1a);
  private readonly tmpColor = new THREE.Color();
  /** 이번 프레임에 플레이어를 향해 오는 것으로 표시한 투사체 수 (테스트) */
  incoming = 0;

  /**
   * 이 투사체가 지금 경로 그대로 1.2초 안에 플레이어에게 닿는지 (0~1, 가까울수록 1).
   * 바닥 그림자를 붉게 · 크게 표시해 접근을 알린다 (판정에는 영향 없음)
   */
  private threat(p: Spit): number {
    const t = this.target;
    if (!t.isAlive()) return 0;
    const rx = t.position.x - p.x;
    const rz = t.position.z - p.z;
    const along = rx * p.dx + rz * p.dz;
    if (along <= 0) return 0;
    const lat = Math.abs(rx * p.dz - rz * p.dx);
    if (lat > t.radius + p.radius + 0.4) return 0;
    const time = along / p.speed;
    return time > 1.2 ? 0 : 1 - time / 1.2;
  }

  private instanced(g: THREE.BufferGeometry, mat: THREE.Material, name: string): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(g, mat, CAPACITY);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.name = name;
    this.scene.add(mesh);
    return mesh;
  }

  get activeCount(): number {
    let n = 0;
    for (const p of this.pool) if (p.active) n++;
    return n;
  }

  /**
   * 새 공격을 시작해도 되는지 확인하고 자리를 예약한다.
   * (비행 중 + 준비 중) 수가 maxInFlight 미만이고, 직전 예약과 minGap 이상 떨어져 있어야 한다.
   * 예약 순서대로 발사되므로 실제 발사 간격도 minGap 이상이 된다.
   */
  canFire(): boolean {
    while (this.reservations.length && this.clock - this.reservations[0] > SPIT_LIMITS.reserveTimeout) this.reservations.shift();
    const last = this.reservations.length ? this.reservations[this.reservations.length - 1] : this.lastFire;
    const ok = this.activeCount + this.reservations.length < SPIT_LIMITS.maxInFlight && this.clock - Math.max(last, this.lastFire) >= SPIT_LIMITS.minGap;
    if (!ok) { this.stats.denied++; return false; }
    this.reservations.push(this.clock);
    return true;
  }

  fire(x: number, y: number, z: number, dx: number, dz: number, speed: number, radius: number, damage: number, range: number, sourceId: string): boolean {
    this.reservations.shift(); // 가장 오래된 예약 사용
    const p = this.pool.find((o) => !o.active);
    if (!p) return false;
    p.active = true;
    p.x = p.px = x; p.y = y; p.z = p.pz = z;
    p.dx = dx; p.dz = dz;
    p.speed = speed; p.radius = radius; p.damage = damage;
    p.traveled = 0; p.range = range; p.sourceId = sourceId; p.age = 0;
    p.splash = 0; p.attackId = nextShotId++;
    this.lastFire = this.clock;
    this.stats.fired++;
    return true;
  }

  /**
   * 보스 독성 투사체: 스피터 발사 제한(예약 · 간격)과 별개. 착탄(플레이어 · 벽 · 사거리 끝) 지점 splash 반경 안이면 피해.
   * 직격과 범위 피해는 같은 공격 ID 라 한 번만 들어간다.
   */
  fireBoss(x: number, y: number, z: number, dx: number, dz: number, speed: number, radius: number, damage: number, range: number, splash: number, sourceId: string): boolean {
    const p = this.pool.find((o) => !o.active);
    if (!p) return false;
    p.active = true;
    p.x = p.px = x; p.y = y; p.z = p.pz = z;
    p.dx = dx; p.dz = dz;
    p.speed = speed; p.radius = radius; p.damage = damage;
    p.traveled = 0; p.range = range; p.sourceId = sourceId; p.age = 0;
    p.splash = splash; p.attackId = nextShotId++;
    this.stats.fired++;
    this.stats.bossFired++;
    return true;
  }

  /** 착탄 범위 피해 (플레이어 중심이 반경 안이면) */
  private splashAt(p: Spit, x: number, z: number): void {
    if (p.splash <= 0) return;
    const t = this.target;
    if (!t.isAlive() || Math.hypot(t.position.x - x, t.position.z - z) > p.splash) return;
    const h = this.hit;
    h.damage = p.damage;
    h.point.set(x, p.y, z);
    h.direction.set(p.dx, 0, p.dz);
    h.sourceId = p.sourceId;
    h.special = true;
    h.attackId = p.attackId;
    if (t.receiveAttack(h)) this.stats.splashHit++;
    h.attackId = undefined;
  }

  step(dt: number): void {
    this.clock += dt;
    const t = this.target;
    for (const p of this.pool) {
      if (!p.active) continue;
      p.px = p.x; p.pz = p.z;
      p.age += dt;
      let move = p.speed * dt;
      let expire = false;
      if (p.traveled + move >= p.range) { move = p.range - p.traveled; expire = true; }
      const x1 = p.x + p.dx * move;
      const z1 = p.z + p.dz * move;
      // 장애물: 같은 높이에서 이동 구간 레이캐스트
      const wall = this.collision.raycast(p.x, p.z, x1, z1, p.y, this.ray);
      const wallT = wall ? this.ray.t : Infinity;
      // 플레이어: 선분 vs 원 (플레이어 반경 + 투사체 반경)
      const pt = t.isAlive() ? segmentCircle(p.x, p.z, x1 - p.x, z1 - p.z, t.position.x, t.position.z, t.radius + p.radius) : null;
      if (pt !== null && pt <= wallT) {
        const hx = p.x + (x1 - p.x) * pt;
        const hz = p.z + (z1 - p.z) * pt;
        const h = this.hit;
        h.damage = p.damage;
        h.point.set(hx, p.y, hz);
        h.direction.set(p.dx, 0, p.dz);
        h.sourceId = p.sourceId;
        h.special = true;
        h.attackId = p.attackId;
        t.receiveAttack(h);
        h.attackId = undefined;
        this.stats.hitPlayer++;
        p.active = false;
        this.onImpact?.(hx, p.y, hz, false, p.splash);
        continue;
      }
      if (wall) {
        const hx = p.x + (x1 - p.x) * wallT;
        const hz = p.z + (z1 - p.z) * wallT;
        this.stats.hitWall++;
        p.active = false;
        this.splashAt(p, hx, hz);
        this.onImpact?.(hx, p.y, hz, true, p.splash);
        continue;
      }
      p.x = x1; p.z = z1;
      p.traveled += move;
      if (expire) {
        p.active = false;
        this.stats.expired++;
        this.splashAt(p, p.x, p.z);
        this.onImpact?.(p.x, 0.05, p.z, true, p.splash); // 바닥에 떨어짐
      }
    }
  }

  render(alpha: number): void {
    let n = 0;
    this.incoming = 0;
    for (const p of this.pool) {
      if (!p.active) continue;
      const x = p.px + (p.x - p.px) * alpha;
      const z = p.pz + (p.z - p.pz) * alpha;
      const wob = 1 + Math.sin(p.age * 30) * 0.08;
      this.q.identity();
      const fancy = this.globReady && this.glob && this.camera;
      this.m.compose(this.v.set(x, p.y, z), this.q, this.s.setScalar(p.radius * wob * (fancy ? 0.55 : 1)));
      this.ball.setMatrixAt(n, this.m);
      if (fancy) {
        const cam = this.camera!;
        // 화면에서 날아가는 방향 → 그림의 위(+Y)가 앞, 꼬리가 뒤
        this.sp0.set(x, p.y, z).project(cam);
        this.sp1.set(x + p.dx, p.y, z + p.dz).project(cam);
        const roll = Math.atan2(this.sp1.y - this.sp0.y, (this.sp1.x - this.sp0.x) * (cam as THREE.PerspectiveCamera).aspect) - Math.PI / 2;
        this.q.copy(cam.quaternion).multiply(this.qz.setFromAxisAngle(this.zAxis, roll));
        this.m.compose(this.v.set(x, p.y, z), this.q, this.s.set(p.radius * 4.2 * wob, p.radius * 4.2 / wob, 1));
        this.glob!.setMatrixAt(n, this.m);
      }
      // 꼬리: 진행 반대 방향으로 길게
      this.q.setFromAxisAngle(this.up, Math.atan2(p.dx, p.dz));
      const len = Math.min(1.6, 0.3 + p.traveled * 0.5);
      this.m.compose(this.v.set(x, p.y, z), this.q, this.s.set(p.radius * 0.85, p.radius * 0.85, len));
      this.trail.setMatrixAt(n, this.m);
      // 바닥 그림자: 높이와 관계없이 지면 위치를 보여 줌. 플레이어를 향해 오면 붉게 · 크게
      const danger = this.threat(p);
      if (danger > 0) this.incoming++;
      this.q.identity();
      const sc = p.radius * (1.4 + danger * 1.2);
      this.m.compose(this.v.set(x, 0.03, z), this.q, this.s.set(sc, 1, sc));
      this.shadow.setMatrixAt(n, this.m);
      this.shadow.setColorAt(n, this.tmpColor.copy(this.safeColor).lerp(this.dangerColor, Math.min(1, danger * 1.6)));
      n++;
    }
    if (this.glob) { this.glob.count = this.globReady && this.camera ? n : 0; this.glob.instanceMatrix.needsUpdate = true; }
    for (const mesh of [this.ball, this.trail, this.shadow]) {
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.shadow.instanceColor) this.shadow.instanceColor.needsUpdate = true;
  }

  clear(): void {
    for (const p of this.pool) p.active = false;
    this.lastFire = -10;
    this.reservations.length = 0;
    this.stats = { fired: 0, hitPlayer: 0, hitWall: 0, expired: 0, denied: 0, splashHit: 0, bossFired: 0 };
    this.render(1);
  }

  dispose(): void {
    for (const mesh of [this.ball, this.trail, this.shadow]) { this.scene.remove(mesh); mesh.dispose(); }
    if (this.glob) { this.scene.remove(this.glob); this.glob.dispose(); }
    for (const d of this.disposables) d.dispose();
  }
}
