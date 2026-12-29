import * as THREE from 'three';
import { gearModelsDone, kitMesh } from '../player/GearModels';
import { CollisionWorld, RayHit } from '../world/Collision';
import { TACTICAL, TacticalId, TacticalKit, UseResult } from '../meta/Tactical';
import type { GroundHazards } from './GroundHazards';
import type { Zombie } from '../enemies/Zombie';
import { ExtraFx, ExtraPlayer, TacticalExtra } from './TacticalExtra';

/**
 * 전술 보급품 사용 (판 안). 수량 · 사용 가능 판정은 TacticalKit, 효과 · 투척 · 표시는 여기.
 * - 던지는 물건(EMP · 소이탄 · 유인 장치): 조준 방향으로, 조준 거리(최대 range)까지. 장애물에 막히면 그 앞에 떨어짐
 *   0.45초 포물선 비행 뒤 효과 (비행체 · 유인 장치는 미리 만든 메시를 다시 씀)
 * - 메디킷 · 보호막: 즉시
 * - 드론: 즉시 띄움. time 초 동안 플레이어 머리 위를 따라다니며 가까운 적에게 자동 사격 (총알은 Game 의 onDroneFire 가 쏨)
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
export interface TacticalFx extends ExtraFx {
  shockwave(x: number, z: number, radius: number, color: number, life?: number, alpha?: number): void;
  explosion(center: THREE.Vector3, radius: number): void;
  dustBurst(center: THREE.Vector3, scale: number): void;
  /** 로켓 꼬리 연기 */
  trailPuff?(x: number, y: number, z: number): void;
}

interface Flight { active: boolean; id: TacticalId; x0: number; z0: number; x1: number; z1: number; t: number }

const UP = new THREE.Vector3(0, 1, 0);
const FLIGHT_TIME = 0.45;
/** 드론 비행 높이 · 플레이어 뒤쪽 거리 · 따라가는 빠르기 */
const DRONE_H = 2.3, DRONE_BACK = 1.1, DRONE_FOLLOW = 5;

/** 드론이 노리는 적 (Zombie 의 일부) */
type DroneTarget = Pick<Zombie, 'alive' | 'position' | 'id'> & { stats: { kind: string } };

export class TacticalSystem {
  readonly kit = new TacticalKit();
  /** 5차 추가 보급품 (지뢰 · 방벽 · 아드레날린 · 연막 · 화염방사기 · 포격) */
  readonly extra: TacticalExtra;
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
  /** 전투 드론 (한 번에 하나) */
  readonly drone = { active: false, t: 0, x: 0, y: 0, z: 0, yaw: 0, cool: 0, targetId: -1, shots: 0, scanT: 0 };
  private droneTarget: DroneTarget | null = null;
  private readonly droneMesh: THREE.Group;
  private readonly rotors: THREE.Object3D[] = [];
  private readonly droneLight: THREE.Mesh;
  private readonly droneFlash: THREE.Mesh;
  private flashT = 0;
  /** 센트리건 (한 번에 하나) */
  readonly sentry = { active: false, t: 0, x: 0, z: 0, yaw: 0, cool: 0, targetId: -1, shots: 0, scanT: 0, rise: 0 };
  private sentryTarget: DroneTarget | null = null;
  private readonly sentryMesh: THREE.Group;
  private readonly sentryHead: THREE.Group;
  private readonly sentryFlash: THREE.Mesh;
  private readonly sentryLight: THREE.Mesh;
  private sentryFlashT = 0;
  /** RPG 로켓 (동시에 2발까지) */
  private readonly rockets: { active: boolean; x: number; z: number; dx: number; dz: number; traveled: number; puff: number }[] = [];
  private readonly rocketMeshes: THREE.Group[] = [];
  /** 센트리 한 발 (드론과 같은 방식: Game 이 총알 시스템으로 쏨) */
  onSentryFire: ((origin: THREE.Vector3, dir: THREE.Vector3, fromY: number, dropDist: number) => void) | null = null;
  /** RPG 폭발: 범위 피해는 Game 이 (가운데 damage → 가장자리 절반) */
  onBlast: ((x: number, z: number, radius: number, damage: number) => void) | null = null;
  private readonly shotOrigin = new THREE.Vector3();
  private readonly shotDir = new THREE.Vector3();
  /** 드론 한 발 (Game 이 총알 시스템으로 쏨): 출발점 · 방향(정규화) */
  onDroneFire: ((origin: THREE.Vector3, dir: THREE.Vector3, fromY: number, dropDist: number) => void) | null = null;
  random: () => number = Math.random;
  /** 통계 (테스트) */
  stats = { thrown: 0, empStunned: 0, empBossSlowed: 0, lured: 0, fires: 0, healed: 0, shields: 0, drones: 0, droneShots: 0, sentries: 0, sentryShots: 0, rockets: 0, blasts: 0 };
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
    this.extra = new TacticalExtra(scene, collision, fx);
    const smokeBody = cyl(0.06, 0.06, 0.2, 0), smokeCap = cyl(0.04, 0.05, 0.05, 0.12, 8);
    const smokeMat = m(new THREE.MeshStandardMaterial({ color: 0x7c8a6a, roughness: 0.7 }));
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
      const smk = build([[smokeBody, smokeMat], [smokeCap, dark]]);
      emp.name = 'emp'; fire.name = 'incendiary'; dec.name = 'decoy'; smk.name = 'smoke';
      slot.add(emp, fire, dec, smk);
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

    // 전투 드론: 쿼드콥터 (몸통 · 팔 4 · 모터 · 회전 날개 · 아래 총열 · 상태 등)
    this.droneMesh = new THREE.Group();
    const olive = m(new THREE.MeshStandardMaterial({ color: 0x8c9a86, roughness: 0.5, metalness: 0.25 }));
    const droneGlow = glow(0x9ff0c8);
    const blade = m(new THREE.MeshBasicMaterial({ color: 0x15181a, transparent: true, opacity: 0.55, depthWrite: false }));
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.droneMesh) => { const x = new THREE.Mesh(geo, mat); x.castShadow = mat !== blade; parent.add(x); return x; };
    add(g(new THREE.BoxGeometry(0.34, 0.12, 0.42)), olive);
    add(g(new THREE.BoxGeometry(0.24, 0.06, 0.3).translate(0, 0.09, -0.02)), dark);
    add(g(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 8).rotateX(Math.PI / 2).translate(0, -0.1, 0.18)), metal);
    add(g(new THREE.BoxGeometry(0.1, 0.08, 0.14).translate(0, -0.08, 0.02)), dark);
    const armGeo = g(new THREE.BoxGeometry(0.05, 0.035, 0.42).translate(0, 0, 0.21));
    const motorGeo = cyl(0.045, 0.05, 0.07, 0, 8);
    const bladeGeo = g(new THREE.CylinderGeometry(0.2, 0.2, 0.006, 16));
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const arm = add(armGeo, olive);
      arm.rotation.y = a;
      const mx = Math.sin(a) * 0.4, mz = Math.cos(a) * 0.4;
      add(motorGeo, dark).position.set(mx, 0.03, mz);
      const r = add(bladeGeo, blade);
      r.position.set(mx, 0.08, mz);
      this.rotors.push(r);
    }
    this.droneLight = add(g(new THREE.SphereGeometry(0.03, 8, 6).translate(0, 0.02, -0.22)), droneGlow);
    this.droneFlash = add(g(new THREE.SphereGeometry(0.07, 8, 6)), m(new THREE.MeshBasicMaterial({ color: 0xfff0b0, toneMapped: false })));
    this.droneFlash.position.set(0, -0.1, 0.36);
    // 쿼터뷰에서 어두운 바닥 위에도 잘 보이게: 아래쪽 빛 고리
    const ring = add(g(new THREE.TorusGeometry(0.3, 0.018, 6, 24).rotateX(Math.PI / 2).translate(0, -0.03, 0)), droneGlow);
    ring.castShadow = false;
    this.droneMesh.scale.setScalar(1.1);
    this.droneMesh.traverse((o) => { o.frustumCulled = false; });
    this.droneMesh.visible = false;
    scene.add(this.droneMesh);

    // 센트리건: 삼각대 + 받침 + 도는 머리(몸통 · 총열 · 탄통 · 방패판) + 상태 등
    const sand = m(new THREE.MeshStandardMaterial({ color: 0x7d7461, roughness: 0.7, metalness: 0.3 }));
    const sentryGlow = glow(0xffb35c);
    this.sentryMesh = new THREE.Group();
    const sAdd = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D) => { const x = new THREE.Mesh(geo, mat); x.castShadow = true; parent.add(x); return x; };
    for (let i = 0; i < 3; i++) {
      const leg = sAdd(g(new THREE.CylinderGeometry(0.025, 0.03, 0.62, 6).translate(0, -0.31, 0)), metal, this.sentryMesh);
      leg.position.set(0, 0.55, 0);
      leg.rotation.set(0.5, (i * Math.PI * 2) / 3, 0, 'YXZ');
    }
    sAdd(g(new THREE.CylinderGeometry(0.09, 0.11, 0.14, 10).translate(0, 0.58, 0)), dark, this.sentryMesh);
    this.sentryHead = new THREE.Group();
    this.sentryHead.position.y = 0.72;
    this.sentryMesh.add(this.sentryHead);
    sAdd(g(new THREE.BoxGeometry(0.26, 0.2, 0.42)), sand, this.sentryHead);
    sAdd(g(new THREE.BoxGeometry(0.34, 0.26, 0.03).translate(0, 0.02, 0.2)), metal, this.sentryHead);
    sAdd(g(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 8).rotateX(Math.PI / 2).translate(0, 0.01, 0.46)), dark, this.sentryHead);
    sAdd(g(new THREE.CylinderGeometry(0.045, 0.045, 0.1, 8).rotateX(Math.PI / 2).translate(0, 0.01, 0.7)), dark, this.sentryHead);
    sAdd(g(new THREE.BoxGeometry(0.14, 0.14, 0.18).translate(0.2, -0.03, -0.04)), dark, this.sentryHead);
    this.sentryLight = sAdd(g(new THREE.SphereGeometry(0.03, 8, 6).translate(0, 0.12, -0.15)), sentryGlow, this.sentryHead);
    this.sentryFlash = sAdd(g(new THREE.SphereGeometry(0.09, 8, 6).translate(0, 0.01, 0.8)), m(new THREE.MeshBasicMaterial({ color: 0xfff0b0, toneMapped: false })), this.sentryHead);
    const sRing = sAdd(g(new THREE.TorusGeometry(0.45, 0.02, 6, 28).rotateX(Math.PI / 2).translate(0, 0.02, 0)), sentryGlow, this.sentryMesh);
    sRing.castShadow = false;
    this.sentryMesh.scale.setScalar(1.25);
    this.sentryMesh.traverse((o) => { o.frustumCulled = false; });
    this.sentryMesh.visible = false;
    scene.add(this.sentryMesh);

    // RPG 로켓: 몸통 · 탄두 · 날개 4 · 빛나는 꼬리
    const warhead = m(new THREE.MeshStandardMaterial({ color: 0x4e5a3c, roughness: 0.5, metalness: 0.3 }));
    const flame = glow(0xffa040);
    for (let i = 0; i < 2; i++) {
      const rk = new THREE.Group();
      const body = new THREE.Mesh(g(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 8).rotateX(Math.PI / 2)), metal);
      const head = new THREE.Mesh(g(new THREE.ConeGeometry(0.075, 0.26, 8).rotateX(Math.PI / 2).translate(0, 0, 0.36)), warhead);
      const tail = new THREE.Mesh(g(new THREE.SphereGeometry(0.07, 8, 6).scale(1, 1, 2.4).translate(0, 0, -0.38)), flame);
      rk.add(body, head, tail);
      for (let k = 0; k < 4; k++) {
        const fin = new THREE.Mesh(g(new THREE.BoxGeometry(0.01, 0.12, 0.14).translate(0, 0.08, -0.2)), dark);
        fin.rotation.z = (k * Math.PI) / 2;
        rk.add(fin);
      }
      rk.traverse((o) => { o.frustumCulled = false; });
      rk.visible = false;
      scene.add(rk);
      this.rocketMeshes.push(rk);
      this.rockets.push({ active: false, x: 0, z: 0, dx: 0, dz: 1, traveled: 0, puff: 0 });
    }
    // 맵을 다시 만들 때 새로 생기므로, 모델을 이미 불러왔으면 바로 바꿈
    if (gearModelsDone()) this.applyModels();
  }

  /**
   * Higgsfield 모델로 바꾸기 (모델을 불러온 뒤 Game 이 부름). 빛나는 부분(상태 등 · 섬광 · 꼬리 불꽃 · 날개 회전판)은 그대로 둠.
   * 모델이 없거나 ?kit=old 면 아무것도 안 함 (예전 도형 그대로)
   */
  private modelsApplied = false;
  applyModels(): void {
    if (this.modelsApplied) return;
    const hideExcept = (grp: THREE.Object3D, keep: THREE.Object3D[]) => { for (const c of grp.children) if (!keep.includes(c)) c.visible = false; };
    const Q = Math.PI / 2;
    // 던지는 수류탄 3종 (유인 장치 몸통은 그대로)
    for (const slot of this.flightMeshes) {
      for (const [nm, file, h] of [['emp', 'kit_emp', 0.28], ['incendiary', 'kit_fire', 0.3], ['smoke', 'kit_smoke', 0.3]] as const) {
        const grp = slot.getObjectByName(nm);
        const mesh = grp && kitMesh(file, h, 'y');
        if (!grp || !mesh) continue;
        hideExcept(grp, []);
        grp.add(mesh);
      }
    }
    const bc = kitMesh('kit_beacon', 0.98, 'y', true);
    if (bc) { hideExcept(this.beacon, [this.beaconLight]); this.beaconLight.position.y = 0.1; this.beaconLight.scale.setScalar(0.8); this.beacon.add(bc); }
    const dr = kitMesh('kit_drone', 1.1, 'z', false, [0, Q, 0]);
    if (dr) {
      hideExcept(this.droneMesh, [this.droneLight, this.droneFlash, ...this.rotors, ...this.droneMesh.children.filter((c) => (c as THREE.Mesh).geometry?.type === 'TorusGeometry')]);
      this.droneMesh.add(dr);
      // 모델에 붙어 있는 날개 4개를 떼어 따로 돌린다 (둥근 원판만 돌면 도는 게 안 보였음). 원판은 흐린 잔상으로만
      const props = splitProps(dr);
      if (props.length === 4) {
        for (let i = 0; i < 4; i++) {
          const disc = this.rotors[i];
          disc.position.set(props[i].position.x, 0.19, props[i].position.z);
          disc.scale.set(1.3, 1, 1.3);
          ((disc as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.16;
          this.droneMesh.add(props[i]);
        }
        this.rotors.splice(0, 4, ...props);
      } else {
        for (const r of this.rotors) { r.scale.setScalar(0.85); r.position.y = 0.11; }
      }
    }
    const se = kitMesh('kit_sentry', 0.95, 'z', false, [0, Q, 0]);
    if (se) {
      hideExcept(this.sentryHead, [this.sentryLight, this.sentryFlash]);
      se.position.set(0, 0.02, 0.15);
      this.sentryFlash.position.z = -0.12;
      this.sentryHead.add(se);
    }
    for (const rk of this.rocketMeshes) {
      const m = kitMesh('kit_rocket', 0.95, 'z', false, [0, Q, 0]);
      if (!m) break;
      const tail = rk.children[2];
      hideExcept(rk, [tail]);
      rk.add(m);
    }
    this.extra.applyModels();
    this.modelsApplied = true;
  }

  reset(loadout: [TacticalId, TacticalId]): void {
    this.kit.reset(loadout);
    for (const f of this.flights) f.active = false;
    this.decoy.active = false;
    this.drone.active = false;
    this.droneTarget = null;
    this.stats = { thrown: 0, empStunned: 0, empBossSlowed: 0, lured: 0, fires: 0, healed: 0, shields: 0, drones: 0, droneShots: 0, sentries: 0, sentryShots: 0, rockets: 0, blasts: 0 };
    this.sentry.active = false;
    this.sentryTarget = null;
    for (const r of this.rockets) r.active = false;
    this.extra.reset();
    this.render(1);
  }

  /** 슬롯 사용 (0 · 1) */
  use(slot: 0 | 1, p: TacticalPlayer): UseResult & { id: TacticalId } {
    const id = this.kit.slots[slot];
    // 드론은 작동 중이면 수량과 관계없이 '작동 중' (보호막과 같은 규칙)
    if (id === 'drone' && this.drone.active && !p.dead) return { ok: false, reason: 'active', id };
    if (id === 'sentry' && this.sentry.active && !p.dead) return { ok: false, reason: 'active', id };
    const blk = p.dead ? null : this.extra.blocked(id);
    if (blk && this.kit.counts[id] > 0) return { ok: false, reason: blk, id };
    const r = this.kit.check(id, p);
    if (!r.ok) return { ...r, id };
    const def = TACTICAL[id];
    if (id === 'medkit') {
      this.stats.healed += p.heal(p.maxHealth * (def.heal ?? 0.3));
    } else if (id === 'shield') {
      p.shieldTime = def.time ?? 5;
      p.shieldReduction = def.reduction ?? 0.3;
      this.stats.shields++;
    } else if (id === 'drone') {
      const d = this.drone;
      Object.assign(d, { active: true, t: def.time ?? 15, x: p.position.x, y: 0.6, z: p.position.z, yaw: p.bodyAimYaw, cool: 0.35, targetId: -1, shots: 0, scanT: 0 });
      this.droneTarget = null;
      this.stats.drones++;
    } else if (id === 'sentry') {
      this.deploySentry(p);
    } else if (id === 'claymore' || id === 'barricade' || id === 'adrenaline' || id === 'flamer' || id === 'airstrike') {
      this.extra.use(id, p);
    } else if (id === 'rpg') {
      const r = this.rockets.find((o) => !o.active);
      if (!r) return { ok: false, reason: 'state', id };
      const yaw = p.bodyAimYaw;
      Object.assign(r, { active: true, x: p.position.x + Math.sin(yaw) * 0.6, z: p.position.z + Math.cos(yaw) * 0.6, dx: Math.sin(yaw), dz: Math.cos(yaw), traveled: 0, puff: 0 });
      this.stats.rockets++;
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

  /**
   * 센트리건 설치: 조준 방향 앞 range m (장애물 앞이면 그 앞). 레벨업 '지원 포탑'도 이걸 쓴다.
   * 이미 작동 중이면 그 자리에서 시간만 다시 채운다.
   */
  deploySentry(p: { readonly position: THREE.Vector3; readonly bodyAimYaw: number }): void {
    const def = TACTICAL.sentry;
    if (this.sentry.active) { this.sentry.t = def.time ?? 25; return; }
    const yaw = p.bodyAimYaw, dist = def.range ?? 2.6;
    let x1 = p.position.x + Math.sin(yaw) * dist, z1 = p.position.z + Math.cos(yaw) * dist;
    if (this.collision.raycast(p.position.x, p.position.z, x1, z1, 0.6, this.ray)) {
      const t = Math.max(0, this.ray.t * dist - 0.5) / dist;
      x1 = p.position.x + (x1 - p.position.x) * t;
      z1 = p.position.z + (z1 - p.position.z) * t;
    }
    Object.assign(this.sentry, { active: true, t: def.time ?? 25, x: x1, z: z1, yaw, cool: 0.5, targetId: -1, shots: 0, scanT: 0, rise: 0 });
    this.sentryTarget = null;
    this.v.set(x1, 0, z1);
    this.fx.dustBurst(this.v, 0.7);
    this.stats.sentries++;
  }

  /** 드론 발사 속도 배율 (레벨업 '드론 과급') */
  droneRateMul = 1;

  step(dt: number, zombies: readonly Zombie[], player?: ExtraPlayer): void {
    this.clock += dt;
    if (player) this.extra.step(dt, zombies, player);
    if (this.drone.active) this.stepDrone(dt, zombies, player);
    if (this.sentry.active) this.stepSentry(dt, zombies);
    for (const r of this.rockets) if (r.active) this.stepRocket(r, dt, zombies);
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

  /** 드론: 플레이어 뒤 위쪽으로 따라가며, 사거리 안 가장 가까운(장애물에 가리지 않은) 적을 향해 돌고 쏜다 */
  private stepDrone(dt: number, zombies: readonly DroneTarget[], player?: { readonly position: THREE.Vector3; readonly dead: boolean }): void {
    const d = this.drone;
    const def = TACTICAL.drone;
    d.t -= dt;
    if (d.t <= 0 || !player || player.dead) { d.active = false; this.droneTarget = null; return; }
    const P = player.position;
    // 따라갈 자리: 플레이어 뒤쪽(드론이 바라보는 반대쪽) · 위로, 천천히 좌우로 흔들림
    const sway = Math.sin(this.clock * 1.3) * 0.6;
    const tx = P.x - Math.sin(d.yaw) * DRONE_BACK + Math.cos(d.yaw) * sway;
    const tz = P.z - Math.cos(d.yaw) * DRONE_BACK - Math.sin(d.yaw) * sway;
    const k = 1 - Math.exp(-DRONE_FOLLOW * dt);
    d.x += (tx - d.x) * k;
    d.z += (tz - d.z) * k;
    d.y += (DRONE_H + Math.sin(this.clock * 2.1) * 0.08 - d.y) * k;
    // 표적 고르기 (0.2초마다, 자동 조준): 캐릭터에게서 사거리 안, 장애물에 가리지 않은 적 중 캐릭터에게 가장 가까운 적부터
    const range = def.range ?? 14;
    d.scanT -= dt;
    let tg = this.droneTarget;
    if (tg && (!tg.alive || Math.hypot(tg.position.x - P.x, tg.position.z - P.z) > range + 1)) tg = null;
    if (!tg || d.scanT <= 0) {
      d.scanT = 0.2;
      let best: DroneTarget | null = null, bestD = range;
      for (const z of zombies) {
        if (!z.alive) continue;
        const dist = Math.hypot(z.position.x - P.x, z.position.z - P.z);
        if (dist >= bestD) continue;
        if (this.collision.raycast(d.x, d.z, z.position.x, z.position.z, 1.0, this.ray) && this.ray.t < 0.98) continue;
        best = z; bestD = dist;
      }
      tg = best;
    }
    this.droneTarget = tg;
    d.targetId = tg ? tg.id : -1;
    if (tg) {
      const want = Math.atan2(tg.position.x - d.x, tg.position.z - d.z);
      let diff = want - d.yaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      d.yaw += diff * (1 - Math.exp(-12 * dt));
      d.cool -= dt;
      // 거의 바라볼 때만 쏨 (돌아서는 중 허공에 쏘지 않게)
      while (d.cool <= 0 && Math.abs(diff) < 0.35) {
        d.cool += 1 / ((def.fireRate ?? 10) * this.droneRateMul);
        this.fireDrone(tg);
      }
      if (d.cool < 0) d.cool = 0;
    } else {
      d.cool = Math.max(0, d.cool - dt);
    }
  }

  /** 센트리: 제자리에서 포탑 주변 radius m 안, 가리지 않은 가장 가까운 적을 향해 돌고 쏜다 */
  private stepSentry(dt: number, zombies: readonly DroneTarget[]): void {
    const s = this.sentry;
    const def = TACTICAL.sentry;
    s.t -= dt;
    s.rise = Math.min(1, s.rise + dt * 3);
    if (s.t <= 0) { s.active = false; this.sentryTarget = null; this.v.set(s.x, 0, s.z); this.fx.dustBurst(this.v, 0.5); return; }
    const range = def.radius ?? 12;
    s.scanT -= dt;
    let tg = this.sentryTarget;
    if (tg && (!tg.alive || Math.hypot(tg.position.x - s.x, tg.position.z - s.z) > range + 0.5)) tg = null;
    if (!tg || s.scanT <= 0) {
      s.scanT = 0.25;
      let best: DroneTarget | null = null, bestD = range;
      for (const z of zombies) {
        if (!z.alive) continue;
        const dist = Math.hypot(z.position.x - s.x, z.position.z - s.z);
        if (dist >= bestD) continue;
        if (this.collision.raycast(s.x, s.z, z.position.x, z.position.z, 1.0, this.ray) && this.ray.t < 0.98) continue;
        best = z; bestD = dist;
      }
      tg = best;
    }
    this.sentryTarget = tg;
    s.targetId = tg ? tg.id : -1;
    if (tg && s.rise >= 1) {
      const want = Math.atan2(tg.position.x - s.x, tg.position.z - s.z);
      let diff = Math.atan2(Math.sin(want - s.yaw), Math.cos(want - s.yaw));
      s.yaw += diff * (1 - Math.exp(-9 * dt));
      diff = Math.atan2(Math.sin(want - s.yaw), Math.cos(want - s.yaw));
      s.cool -= dt;
      while (s.cool <= 0 && Math.abs(diff) < 0.25) {
        s.cool += 1 / (def.fireRate ?? 5);
        const sp = THREE.MathUtils.degToRad(def.spreadDeg ?? 2.5);
        const aimY = tg.stats.kind === 'boss' ? 1.6 : 1.1;
        this.shotOrigin.set(s.x + Math.sin(s.yaw) * 0.7, aimY, s.z + Math.cos(s.yaw) * 0.7);
        this.shotDir.set(tg.position.x - this.shotOrigin.x, 0, tg.position.z - this.shotOrigin.z);
        const dist = this.shotDir.length();
        this.shotDir.normalize().applyAxisAngle(UP, (this.random() * 2 - 1) * sp);
        s.shots++;
        this.stats.sentryShots++;
        this.sentryFlashT = 0.05;
        // 보이는 탄은 총구 높이(약 0.9 m)에서 나감 (판정은 가슴 높이)
        this.onSentryFire?.(this.shotOrigin, this.shotDir, 0.92, Math.max(1, dist));
      }
      if (s.cool < 0) s.cool = 0;
    } else {
      s.cool = Math.max(0, s.cool - dt);
    }
  }

  /** RPG 로켓: 직진, 처음 닿는 적(몸 반경) · 장애물 · 최대 거리에서 폭발 */
  private stepRocket(r: { active: boolean; x: number; z: number; dx: number; dz: number; traveled: number; puff: number }, dt: number, zombies: readonly Zombie[]): void {
    const def = TACTICAL.rpg;
    const step = (def.speed ?? 28) * dt;
    const nx = r.x + r.dx * step, nz = r.z + r.dz * step;
    let hit = false;
    let ex = nx, ez = nz;
    if (this.collision.raycast(r.x, r.z, nx, nz, 1.0, this.ray)) {
      hit = true;
      ex = r.x + (nx - r.x) * this.ray.t; ez = r.z + (nz - r.z) * this.ray.t;
    }
    if (!hit) {
      for (const z of zombies) {
        if (!z.alive) continue;
        const rad = z.stats.kind === 'boss' ? 1.4 : 0.6 * (z.stats.appearance?.scale ?? 1);
        // 선분(r → n) 과 좀비 중심 거리
        const px = z.position.x - r.x, pz = z.position.z - r.z;
        const t = Math.max(0, Math.min(1, (px * r.dx + pz * r.dz) / step));
        const cx = r.x + r.dx * step * t, cz = r.z + r.dz * step * t;
        if (Math.hypot(z.position.x - cx, z.position.z - cz) < rad) { hit = true; ex = cx; ez = cz; break; }
      }
    }
    r.x = ex; r.z = ez;
    r.traveled += step;
    r.puff -= dt;
    if (r.puff <= 0) { r.puff = 0.025; this.fx.trailPuff?.(r.x - r.dx * 0.45, 1.25, r.z - r.dz * 0.45); }
    if (hit || r.traveled >= (def.range ?? 24)) {
      r.active = false;
      this.v.set(r.x, 0, r.z);
      this.fx.explosion(this.v, def.radius ?? 4);
      this.stats.blasts++;
      this.onBlast?.(r.x, r.z, def.radius ?? 4, def.damage ?? 260);
      this.onLanded?.('rpg', r.x, r.z);
    }
  }

  private fireDrone(tg: DroneTarget): void {
    const d = this.drone;
    const sp = THREE.MathUtils.degToRad(TACTICAL.drone.spreadDeg ?? 4);
    // 탄은 쏜 높이 그대로 수평으로 날아가며 그 높이에서만 맞는다 → 드론 높이(2.3 m)에서 쏘면 좀비 머리 위로 지나감.
    // 드론 바로 아래 앞에서 적 가슴 높이로 쏜다 (보스는 더 높이)
    const aimY = tg.stats.kind === 'boss' ? 1.6 : 1.1;
    this.shotOrigin.set(d.x + Math.sin(d.yaw) * 0.4, aimY, d.z + Math.cos(d.yaw) * 0.4);
    this.shotDir.set(tg.position.x - this.shotOrigin.x, 0, tg.position.z - this.shotOrigin.z);
    const dist = this.shotDir.length();
    this.shotDir.normalize();
    this.shotDir.applyAxisAngle(UP, (this.random() * 2 - 1) * sp);
    d.shots++;
    this.stats.droneShots++;
    this.flashT = 0.04;
    // 보이는 탄은 드론 총구(드론 높이)에서 나가 표적까지 내려가며 날아감 (판정은 가슴 높이 수평)
    this.onDroneFire?.(this.shotOrigin, this.shotDir, d.y - 0.12, Math.max(1, dist));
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
    } else if (id === 'smoke') {
      this.extra.landSmoke(x, z);
    } else if (id === 'decoy') {
      Object.assign(this.decoy, { active: true, x, z, t: def.time ?? 6, pulse: 0 });
      this.fx.dustBurst(this.v, 0.6);
    }
    this.onLanded?.(id, x, z);
  }

  render(_alpha: number, dt = 0): void {
    this.extra.render();
    const dr = this.drone;
    this.droneMesh.visible = dr.active;
    if (dr.active) {
      this.droneMesh.position.set(dr.x, dr.y, dr.z);
      this.droneMesh.rotation.set(this.droneTarget ? 0.12 : 0.04, dr.yaw, Math.sin(this.clock * 1.3) * 0.08);
      for (let i = 0; i < this.rotors.length; i++) {
        // 2날개라 너무 빠르면 프레임마다 반 바퀴 가까이 돌아 멈춘 듯 · 거꾸로 보임 → 60fps 에서 한 프레임 약 36도
        const r = this.rotors[i], dir = r.userData.dir as number | undefined;
        r.rotation.y = dir !== undefined ? this.clock * 38 * dir : this.clock * (i % 2 ? -60 : 60);
      }
      // 남은 시간 3초부터 상태 등이 깜빡임
      this.droneLight.visible = dr.t > 3 || Math.sin(this.clock * 14) > 0;
      this.flashT -= dt;
      this.droneFlash.visible = this.flashT > 0;
    }
    const st = this.sentry;
    this.sentryMesh.visible = st.active;
    if (st.active) {
      // 설치할 때 살짝 내려앉음 · 머리가 표적 쪽으로
      this.sentryMesh.position.set(st.x, (1 - st.rise) * 0.4, st.z);
      this.sentryHead.rotation.y = st.yaw;
      this.sentryFlashT -= dt;
      this.sentryFlash.visible = this.sentryFlashT > 0;
      this.sentryLight.visible = st.t > 4 || Math.sin(this.clock * 14) > 0;
    }
    for (let i = 0; i < this.rockets.length; i++) {
      const r = this.rockets[i], mesh = this.rocketMeshes[i];
      mesh.visible = r.active;
      if (r.active) { mesh.position.set(r.x, 1.25, r.z); mesh.rotation.set(0, Math.atan2(r.dx, r.dz), this.clock * 9); }
    }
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
    this.extra.dispose();
    for (const m of this.flightMeshes) this.scene.remove(m);
    this.scene.remove(this.beacon, this.droneMesh, this.sentryMesh, ...this.rocketMeshes);
    for (const x of this.kitRes.geos) x.dispose();
    for (const x of this.kitRes.mats) x.dispose();
  }
}

/**
 * 드론 모델에서 프로펠러(위쪽 · 네 모서리 모터 둘레 삼각형)를 떼어 4개의 메시로 만든다.
 * 각 메시는 모터 축이 원점이라 rotation.y 로 제자리에서 돈다. 본체 메시에서는 그 삼각형을 뺀다.
 */
function splitProps(body: THREE.Mesh): THREE.Object3D[] {
  const src = body.geometry as THREE.BufferGeometry;
  const idx = src.index;
  if (!idx) return [];
  const P = src.attributes.position;
  src.computeBoundingBox();
  const bb = src.boundingBox!;
  const y0 = bb.min.y + (bb.max.y - bb.min.y) * 0.74;
  const n = idx.count / 3;
  const quad = new Int8Array(n).fill(-1);
  const cen = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const cx = new Float32Array(n), cz = new Float32Array(n), ok = new Uint8Array(n);
  for (let t = 0; t < n; t++) {
    let x = 0, z = 0, ymin = Infinity;
    for (let k = 0; k < 3; k++) { const i = idx.getX(t * 3 + k); x += P.getX(i); z += P.getZ(i); ymin = Math.min(ymin, P.getY(i)); }
    x /= 3; z /= 3; cx[t] = x; cz[t] = z;
    if (ymin > y0 && Math.abs(x) > 0.2) {
      ok[t] = 1;
      if (Math.hypot(x, z) > 0.3) { const q = (x > 0 ? 1 : 0) + (z > 0 ? 2 : 0); cen[q][0] += x; cen[q][1] += z; cen[q][2]++; }
    }
  }
  if (cen.some((c) => c[2] < 20)) return [];
  const C = cen.map((c) => [c[0] / c[2], c[1] / c[2]]);
  for (let t = 0; t < n; t++) {
    if (!ok[t]) continue;
    const q = (cx[t] > 0 ? 1 : 0) + (cz[t] > 0 ? 2 : 0);
    if (Math.hypot(cx[t] - C[q][0], cz[t] - C[q][1]) < 0.34) quad[t] = q;
  }
  const out: THREE.Object3D[] = [];
  const keep: number[] = [];
  const lists: number[][] = [[], [], [], []];
  for (let t = 0; t < n; t++) {
    const a = idx.getX(t * 3), b = idx.getX(t * 3 + 1), c = idx.getX(t * 3 + 2);
    if (quad[t] < 0) keep.push(a, b, c); else lists[quad[t]].push(a, b, c);
  }
  for (let q = 0; q < 4; q++) {
    // 모터 축 = 이 날개 꼭짓점들의 xz 상자 가운데 (날개가 대칭이라 축과 맞음)
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const i of lists[q]) { const x = P.getX(i), z = P.getZ(i); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const ax = (x0 + x1) / 2, az = (z0 + z1) / 2;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', src.attributes.position);
    for (const k of ['normal', 'uv']) if (src.attributes[k]) g.setAttribute(k, src.attributes[k]);
    g.setIndex(lists[q]);
    const m = new THREE.Mesh(g, body.material);
    // 공유 꼭짓점을 그대로 쓰므로 메시 위치로 축을 옮긴다: 축이 원점에 오게 안쪽 그룹으로 감싼다
    const inner = m;
    inner.position.set(-ax, 0, -az);
    const pivot = new THREE.Group();
    pivot.position.set(ax, 0, az);
    // 대각선끼리 같은 방향 (실제 쿼드콥터처럼)
    pivot.userData.dir = q === 0 || q === 3 ? 1 : -1;
    pivot.add(inner);
    inner.castShadow = true;
    inner.frustumCulled = false;
    out.push(pivot);
  }
  const g = new THREE.BufferGeometry();
  for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.attributes[k]);
  g.setIndex(keep);
  g.computeBoundingBox(); g.computeBoundingSphere();
  body.geometry = g;
  return out;
}
