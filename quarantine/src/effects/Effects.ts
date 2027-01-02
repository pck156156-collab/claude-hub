import * as THREE from 'three';
import { EFFECTS_CONFIG } from '../config/GameConfig';
import { ParticlePool } from './ParticlePool';
import { GroundDecals } from './GroundDecals';
import { FX_OFF, fxTexture, type FxKind } from './FxTextures';
import type { Surface } from '../world/Collision';

/** 비주얼 개편 3단계 이전 전투 연출 (?hitfx=old) */
export const FX3_OLD = typeof location !== 'undefined' && /[?&]hitfx=old\b/.test(location.search);
/** 표면별 탄착 (불꽃 수 · 속도 · 수명 · 색, 섬광, 먼지 수 · 색, 파편 수 · 속도 · 크기 · 색) */
const SURF: Record<Surface, { sparks: number; sparkSpeed: number; sparkLife: number; spark: number[]; flash: number; dust: number; dustCol: number[]; chips: number; chipSpeed: number; chipSize: number; chipCol: number[] }> = {
  metal: { sparks: 10, sparkSpeed: 8, sparkLife: 0.2, spark: [1.5, 0.78, 0.3], flash: 1.2, dust: 1, dustCol: [0.42, 0.41, 0.4], chips: 0, chipSpeed: 0, chipSize: 0, chipCol: [0, 0, 0] },
  concrete: { sparks: 2, sparkSpeed: 6, sparkLife: 0.08, spark: [1.4, 1.0, 0.6], flash: 0.5, dust: 3, dustCol: [0.62, 0.6, 0.56], chips: 5, chipSpeed: 3.2, chipSize: 0.045, chipCol: [0.26, 0.255, 0.24] },
  wood: { sparks: 0, sparkSpeed: 0, sparkLife: 0, spark: [0, 0, 0], flash: 0, dust: 2, dustCol: [0.55, 0.45, 0.32], chips: 6, chipSpeed: 3, chipSize: 0.03, chipCol: [0.3, 0.18, 0.08] },
  sand: { sparks: 0, sparkSpeed: 0, sparkLife: 0, spark: [0, 0, 0], flash: 0, dust: 4, dustCol: [0.7, 0.62, 0.46], chips: 7, chipSpeed: 2.2, chipSize: 0.025, chipCol: [0.4, 0.33, 0.21] },
};

const tmpColor = new THREE.Color();

/**
 * 사격 관련 시각 효과 모음: 총구 화염, 탄피, 불꽃, 먼지, 파편, 파괴 효과.
 * 모든 파티클은 풀(InstancedMesh)로 관리되어 오래 사격해도 개수가 늘지 않는다.
 */
export class Effects {
  readonly sparks: ParticlePool;
  readonly debris: ParticlePool;
  readonly casings: ParticlePool;
  readonly smoke: ParticlePool;
  /** 빛나는 불덩이 (가산 혼합 판) */
  readonly fire: ParticlePool;
  /** 독 튀김 (Higgsfield 산성액 텍스처, 가산 혼합 판) */
  readonly acid: ParticlePool;
  /** 바닥 핏자국 · 피 웅덩이 · 그을음 */
  readonly decals = new GroundDecals();
  private readonly flash: THREE.Group;
  private readonly flashLight: THREE.PointLight;
  private flashTimer = 0;
  private flashDuration = EFFECTS_CONFIG.muzzleFlashTime;

  /** 그래픽 품질: 파티클 양 배율 */
  setDensity(d: number): void {
    for (const p of [this.sparks, this.debris, this.casings, this.smoke, this.fire, this.acid]) p.density = d;
    this.decals.density = Math.min(1, d * 1.3);
  }
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.sparks = new ParticlePool(
      EFFECTS_CONFIG.sparkPoolSize,
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }),
    );
    this.debris = new ParticlePool(
      EFFECTS_CONFIG.debrisPoolSize,
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
      { castShadow: true },
    );
    this.casings = new ParticlePool(
      EFFECTS_CONFIG.casingPoolSize,
      new THREE.CylinderGeometry(0.5, 0.5, 1, 6).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.9 }),
    );
    this.smoke = new ParticlePool(160, new THREE.PlaneGeometry(1, 1), smokeMaterial(), { billboard: true });
    this.fire = new ParticlePool(180, new THREE.PlaneGeometry(1, 1), smokeMaterial(true), { billboard: true });
    // 보스 공격 텍스처 미리 불러오기 (첫 공격 때 비어 보이지 않도록)
    fxTexture('ring'); fxTexture('slash');
    this.acid = new ParticlePool(48, new THREE.PlaneGeometry(1, 1), smokeMaterial(true, 'acidSplash'), { billboard: true });
    scene.add(this.acid.mesh);
    this.acid.mesh.renderOrder = 5;
    scene.add(this.fire.mesh);
    this.fire.mesh.renderOrder = 5;
    for (const p of [this.debris, this.casings, this.smoke, this.sparks]) scene.add(p.mesh);
    scene.add(this.decals.mesh);
    this.smoke.mesh.renderOrder = 4;
    this.sparks.mesh.renderOrder = 6;

    this.flash = muzzleFlashMesh();
    this.flash.visible = false;
    scene.add(this.flash);
    this.flashLight = new THREE.PointLight(0xffb45c, 0, 9, 2);
    scene.add(this.flashLight);
    this.initArcs();
    this.initBolts();
    this.initClaws();
  }

  /** 좀비 할퀴기 (Higgsfield 발톱 자국 텍스처, 가산 혼합 판 4장을 돌려 씀) */
  private readonly claws: { mesh: THREE.Mesh; life: number; roll: number; size: number }[] = [];
  private initClaws(): void {
    const tex = fxTexture('claw');
    if (!tex) return;
    const geo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: tex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, toneMapped: false, opacity: 0 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false; mesh.renderOrder = 9; mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.claws.push({ mesh, life: 0, roll: 0, size: 1 });
    }
  }
  /** 좀비 근접 공격이 플레이어에 맞은 순간: 맞은 자리에 발톱 자국이 번쩍 + 피 튐 */
  clawSlash(point: THREE.Vector3, direction: THREE.Vector3, heavy = false): void {
    const c = this.claws.find((k) => k.life <= 0) ?? this.claws[0];
    if (c) {
      c.life = 0.26; c.roll = (Math.random() - 0.5) * 1.2 + (Math.random() < 0.5 ? 0 : Math.PI);
      c.size = heavy ? 2.6 : 1.9;
      c.mesh.position.set(point.x - direction.x * 0.25, Math.max(0.9, Math.min(1.5, point.y)), point.z - direction.z * 0.25);
      c.mesh.visible = true;
    }
    this.impactFlesh(point, direction, heavy ? 1.1 : 0.7);
  }
  private updateClaws(dt: number, camera: THREE.Camera): void {
    for (const c of this.claws) {
      if (c.life <= 0) continue;
      c.life -= dt;
      const k = Math.max(0, c.life / 0.26);
      c.mesh.quaternion.copy(camera.quaternion);
      c.mesh.rotateZ(c.roll);
      const s = c.size * (0.75 + 0.45 * (1 - k));
      c.mesh.scale.set(s, s, s);
      (c.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, k * 2.2);
      if (c.life <= 0) c.mesh.visible = false;
    }
  }

  get particleCount(): number {
    return this.sparks.activeCount + this.debris.activeCount + this.casings.activeCount + this.smoke.activeCount + this.fire.activeCount + this.acid.activeCount;
  }

  /** 총구 화염 + 섬광 + 연기 + 탄피 배출 */
  /**
   * @param scale 총기별 화염 크기 (권총 0.7 ~ 샷건 1.6)
   * @param shell 샷건 = 붉은 산탄 탄피
   */
  /** 총구 불꽃이 켜져 있는 동안 총구를 따라감 (반동으로 총이 뒤로 밀려도 불꽃이 총구에 붙어 있게) */
  followMuzzle(pos: THREE.Vector3): void {
    if (!this.flash.visible || this.flashTimer <= 0) return;
    this.flash.position.copy(pos);
    this.flashLight.position.copy(pos);
  }

  muzzleFlash(pos: THREE.Vector3, yaw: number, ejectPos: THREE.Vector3, scale = 1, shell = false, flashTime = EFFECTS_CONFIG.muzzleFlashTime): void {
    this.flash.position.copy(pos);
    this.flash.rotation.set(0, yaw, Math.random() * Math.PI);
    const s = (0.8 + Math.random() * 0.45) * scale;
    this.flash.scale.set(s, s, s * (0.9 + Math.random() * 0.5));
    this.flash.visible = true;
    this.flashTimer = this.flashDuration = flashTime;
    this.flashLight.position.copy(pos);
    this.flashLight.color.setHex(0xffb45c);
    this.lightTimer = 0;
    // 3단계: 위에서 볼 때 바닥에 커다란 주황 원이 번지던 것 → 총 주변만 짧게 밝힘
    this.flashLight.intensity = (FX3_OLD ? 14 : 7) * Math.min(1.6, scale);
    this.flashLight.distance = FX3_OLD ? 9 : 4.5;

    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // 총구 불빛 (짧은 가산 판)
    this.fire.spawn({ x: pos.x, y: pos.y, z: pos.z, vx: fx * 0.5, vy: 0, vz: fz * 0.5, life: 0.07, size: 0.45 * scale, endScale: 1.6, color: tmpColor.setRGB(1, 0.55, 0.18) });
    // 총구 연기
    this.smoke.spawn({
      x: pos.x + fx * 0.15, y: pos.y, z: pos.z + fz * 0.15,
      vx: fx * 1.2 + (Math.random() - 0.5) * 0.3, vy: 0.4, vz: fz * 1.2 + (Math.random() - 0.5) * 0.3,
      life: 0.45, size: 0.35, endScale: 2.6, drag: 3, spin: 1, color: tmpColor.setRGB(0.75, 0.73, 0.7),
    });
    // 탄피: 캐릭터 오른쪽(로컬 -x) 위로 튀어 바닥에서 구른다
    const rx = -Math.cos(yaw);
    const rz = Math.sin(yaw);
    const side = 2.2 + Math.random() * 1.2;
    this.casings.spawn({
      x: ejectPos.x, y: ejectPos.y, z: ejectPos.z,
      vx: rx * side - fx * 0.6, vy: 2.4 + Math.random(), vz: rz * side - fz * 0.6,
      life: 1.8, size: 1, endScale: 1, gravity: 16, bounce: 0.35, spin: 22, shape: shell ? [0.04, 0.04, 0.1] : [0.025, 0.025, 0.07],
      color: shell ? tmpColor.setRGB(0.6, 0.12, 0.1) : tmpColor.setRGB(0.85, 0.62, 0.25),
    });
  }

  /** 장애물 피격: 불꽃 + 먼지 + 작은 파편 */
  /**
   * @param scale 탄착 효과 크기 (산탄은 작게)
   * @param surface 비주얼 개편 3단계: 표면마다 다른 탄착 — 금속 = 불꽃 많이 · 콘크리트 = 먼지 · 돌가루 · 나무 = 갈색 파편 · 모래주머니 = 모래 튐
   */
  impactSurface(point: THREE.Vector3, normal: THREE.Vector3, scale = 1, surface: Surface = 'concrete'): void {
    if (FX3_OLD) { this.impactSurfaceOld(point, normal, scale); return; }
    const S = SURF[surface];
    const n = Math.round(S.sparks * scale);
    for (let i = 0; i < n; i++) {
      const v = randomHemisphere(normal, 0.85);
      const speed = S.sparkSpeed * (0.6 + Math.random() * 0.8);
      this.sparks.spawn({
        x: point.x, y: point.y, z: point.z, vx: v.x * speed, vy: v.y * speed + 1, vz: v.z * speed,
        life: 0.08 + Math.random() * S.sparkLife, size: 1, endScale: 0.25, gravity: 11, drag: 2, stretch: 0.022, shape: [0.018, 0.018, 0.045],
        color: tmpColor.setRGB(S.spark[0], S.spark[1], S.spark[2]),
      });
    }
    // 맞은 순간 작은 섬광 (금속은 밝게, 그 밖은 아주 짧고 약하게)
    if (S.flash > 0) this.fire.spawn({ x: point.x + normal.x * 0.05, y: point.y, z: point.z + normal.z * 0.05, vx: 0, vy: 0, vz: 0, life: 0.05, size: 0.22 * S.flash * Math.max(0.7, scale), endScale: 1.4, color: tmpColor.setRGB(1, 0.7, 0.35) });
    // 먼지: 표면에서 법선 방향으로 뿜고 천천히 퍼짐 (색은 표면 색)
    for (let i = 0; i < S.dust; i++) {
      const sp = 0.7 + Math.random() * 1.1;
      this.smoke.spawn({
        x: point.x + normal.x * 0.08, y: point.y + (Math.random() - 0.3) * 0.1, z: point.z + normal.z * 0.08,
        vx: normal.x * sp + (Math.random() - 0.5) * 0.4, vy: 0.25 + Math.random() * 0.45, vz: normal.z * sp + (Math.random() - 0.5) * 0.4,
        life: 0.55 + Math.random() * 0.45, size: 0.2 + Math.random() * 0.12, endScale: 3.4, drag: 3, spin: 0.8,
        color: tmpColor.setRGB(S.dustCol[0], S.dustCol[1], S.dustCol[2]),
      });
    }
    // 파편: 콘크리트 돌가루 · 나무 조각(길쭉) · 모래 알갱이
    for (let i = 0; i < Math.round(S.chips * Math.max(0.6, scale)); i++) {
      const v = randomHemisphere(normal, 0.9);
      const sp = S.chipSpeed * (0.5 + Math.random());
      const sz = S.chipSize * (0.6 + Math.random() * 0.8);
      this.debris.spawn({
        x: point.x, y: point.y, z: point.z, vx: v.x * sp, vy: 1.2 + Math.random() * 2.2, vz: v.z * sp,
        life: 0.8, size: 1, endScale: 0.7, gravity: 14, bounce: 0.2, spin: 12,
        shape: surface === 'wood' ? [sz * 0.4, sz * 0.4, sz * 2.4] : [sz, sz * 0.8, sz],
        color: tmpColor.setRGB(S.chipCol[0] * (0.85 + Math.random() * 0.3), S.chipCol[1] * (0.85 + Math.random() * 0.3), S.chipCol[2] * (0.85 + Math.random() * 0.3)),
      });
    }
  }

  private impactSurfaceOld(point: THREE.Vector3, normal: THREE.Vector3, scale = 1): void {
    const n = Math.max(2, Math.round(7 * scale));
    for (let i = 0; i < n; i++) {
      const v = randomHemisphere(normal, 0.8);
      const speed = 5 + Math.random() * 7;
      this.sparks.spawn({
        x: point.x, y: point.y, z: point.z, vx: v.x * speed, vy: v.y * speed + 1, vz: v.z * speed,
        life: 0.12 + Math.random() * 0.18, size: 1, endScale: 0.3, gravity: 9, drag: 2, stretch: 0.02, shape: [0.025, 0.025, 0.05],
        color: tmpColor.setRGB(1.6, 1.05, 0.45),
      });
    }
    for (let i = 0; i < 2; i++) {
      this.smoke.spawn({
        x: point.x + normal.x * 0.1, y: point.y, z: point.z + normal.z * 0.1,
        vx: normal.x * (0.8 + Math.random()), vy: 0.3 + Math.random() * 0.4, vz: normal.z * (0.8 + Math.random()),
        life: 0.6 + Math.random() * 0.3, size: 0.3, endScale: 3.2, drag: 2.5, spin: 0.8, color: tmpColor.setRGB(0.55, 0.53, 0.5),
      });
    }
    for (let i = 0; i < 3; i++) {
      const v = randomHemisphere(normal, 0.9);
      this.debris.spawn({
        x: point.x, y: point.y, z: point.z, vx: v.x * 3, vy: 1.5 + Math.random() * 2, vz: v.z * 3,
        life: 0.9, size: 0.05 + Math.random() * 0.04, endScale: 0.6, gravity: 14, bounce: 0.2, spin: 10,
        color: tmpColor.setRGB(0.4, 0.39, 0.37),
      });
    }
  }

  /**
   * 좀비 피격: 피격 지점의 짙은 색 튐 + 작은 먼지. 잔혹함보다 "맞았다" 는 피드백 위주.
   */
  impactFlesh(point: THREE.Vector3, direction: THREE.Vector3, scale = 1): void {
    // 명중 순간 밝은 섬광 (항상 표시 → 피해가 들어가면 반드시 보이는 반응)
    // (3단계: 흰 정육면체 섬광 → 짙은 붉은 피 안개 한 번. ?hitfx=old 로 예전)
    if (FX3_OLD) this.sparks.spawn({
      x: point.x - direction.x * 0.05, y: point.y, z: point.z - direction.z * 0.05, vx: 0, vy: 0, vz: 0,
      life: 0.06, size: 1, endScale: 0.3, shape: [0.22 * scale, 0.22 * scale, 0.22 * scale], color: tmpColor.setRGB(1.6, 0.9, 0.7),
    }, true);
    else this.smoke.spawn({
      x: point.x - direction.x * 0.08, y: point.y, z: point.z - direction.z * 0.08, vx: direction.x * 0.6, vy: 0.1, vz: direction.z * 0.6,
      life: 0.22, size: 0.28 * Math.max(0.7, scale), endScale: 2.0, drag: 4, spin: 1, color: tmpColor.setRGB(0.36, 0.035, 0.03),
    }, true);
    const n = Math.max(2, Math.round(6 * scale));
    for (let i = 0; i < n; i++) {
      this.debris.spawn({
        x: point.x, y: point.y, z: point.z,
        vx: direction.x * (1.5 + Math.random() * 2.5) + (Math.random() - 0.5) * 2.2,
        vy: 0.8 + Math.random() * 2.2,
        vz: direction.z * (1.5 + Math.random() * 2.5) + (Math.random() - 0.5) * 2.2,
        life: 0.7, size: 0.04 + Math.random() * 0.04, endScale: 0.4, gravity: 14, bounce: 0.1, spin: 8,
        color: tmpColor.setRGB(0.12, 0.012, 0.01),
      });
    }
    // 뒤로 뿜어지는 가는 피 줄기 (진행 방향으로 늘어남)
    for (let i = 0; i < Math.max(1, Math.round(4 * scale)); i++) {
      this.debris.spawn({
        x: point.x, y: point.y, z: point.z,
        vx: direction.x * (3 + Math.random() * 3) + (Math.random() - 0.5) * 1.5,
        vy: 0.5 + Math.random() * 1.8,
        vz: direction.z * (3 + Math.random() * 3) + (Math.random() - 0.5) * 1.5,
        life: 0.4, size: 1, endScale: 0.4, gravity: 12, bounce: 0, stretch: 0.01, shape: [0.035, 0.035, 0.04],
        color: tmpColor.setRGB(0.07, 0.004, 0.004),
      });
    }
    this.smoke.spawn({
      x: point.x, y: point.y, z: point.z, vx: direction.x * 1.1, vy: 0.15, vz: direction.z * 1.1,
      life: 0.45, size: 0.32, endScale: 2.6, drag: 3, spin: 1, color: tmpColor.setRGB(0.42, 0.06, 0.05),
    });
    // 바닥에 튄 피 (맞은 자리 뒤쪽)
    if (Math.random() < 0.35 + 0.35 * Math.min(1, scale)) {
      const d = 0.3 + Math.random() * 0.8;
      this.decals.add(Math.random() < 0.3 ? 'drip' : 'splat', point.x + direction.x * d, point.z + direction.z * d, (0.35 + Math.random() * 0.4) * Math.max(0.6, Math.min(1.3, scale)));
    }
    for (let i = 0; i < 3; i++) {
      const v = randomHemisphere(direction.clone().negate(), 0.8);
      this.sparks.spawn({
        x: point.x, y: point.y, z: point.z, vx: v.x * 3, vy: v.y * 3, vz: v.z * 3,
        life: 0.08, size: 1, endScale: 0.2, drag: 4, stretch: 0.02, shape: [0.03, 0.03, 0.05], color: tmpColor.setRGB(1.3, 1.1, 0.9),
      });
    }
  }

  /** 처치 확인: 몸 높이의 짧은 흰 고리 + 불꽃 (엘리트는 금색 · 크게) */
  killPop(center: THREE.Vector3, scale = 1, elite = false): void {
    // 3단계: 일반 좀비는 바닥에 번지는 흰 고리를 아주 옅고 작게 (엘리트 금색 고리는 그대로 = 보상 신호)
    if (FX3_OLD || elite) this.shockwave(center.x, center.z, 1.2 * scale, elite ? 0xffc23a : 0xfff0e0, 0.25, elite ? 0.9 : 0.5);
    else this.shockwave(center.x, center.z, 0.85 * scale, 0xd8cfc4, 0.2, 0.16);
    for (let i = 0; i < (elite ? 16 : FX3_OLD ? 6 : 3); i++) {
      const v = randomHemisphere(new THREE.Vector3(0, 1, 0), 1);
      const sp = 2 + Math.random() * 3;
      this.sparks.spawn({
        x: center.x, y: 1.0 * scale, z: center.z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp,
        life: 0.25, size: 1, endScale: 0.2, drag: 3, stretch: 0.02, shape: [0.04, 0.04, 0.08],
        color: elite ? tmpColor.setRGB(1.8, 1.3, 0.3) : tmpColor.setRGB(1.4, 1.3, 1.2),
      });
    }
  }

  /** 치명타: 노란 불꽃 + 작은 노란 고리 */
  critSpark(point: THREE.Vector3): void {
    this.shockwave(point.x, point.z, 0.9, 0xffd23a, 0.18, 0.9);
    for (let i = 0; i < 10; i++) {
      const v = randomHemisphere(new THREE.Vector3(0, 1, 0), 1);
      const sp = 3 + Math.random() * 4;
      this.sparks.spawn({
        x: point.x, y: point.y + 0.1, z: point.z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp,
        life: 0.22, size: 1, endScale: 0.2, drag: 3, gravity: 6, stretch: 0.03, shape: [0.04, 0.04, 0.07], color: tmpColor.setRGB(1.8, 1.4, 0.2),
      });
    }
  }

  /** 좀비 사망: 쓰러지는 자리 먼지 */
  zombieDeath(center: THREE.Vector3, scale = 1): void {
    // 쓰러진 자리에 천천히 번지는 피 웅덩이 + 주변 튄 피
    this.decals.add('pool', center.x + (Math.random() - 0.5) * 0.3, center.z + (Math.random() - 0.5) * 0.3, (1.1 + Math.random() * 0.5) * scale, 32, 2.4);
    this.decals.add('splat', center.x + (Math.random() - 0.5) * 0.9, center.z + (Math.random() - 0.5) * 0.9, (0.6 + Math.random() * 0.4) * scale, 30);
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke.spawn({
        x: center.x + Math.cos(a) * 0.4, y: 0.25, z: center.z + Math.sin(a) * 0.4,
        vx: Math.cos(a) * 0.9, vy: 0.25, vz: Math.sin(a) * 0.9,
        life: 0.9 + Math.random() * 0.4, size: 0.5, endScale: 2.6, drag: 2.2, spin: 0.5, color: tmpColor.setRGB(0.5, 0.47, 0.42),
      });
    }
  }

  /**
   * 근접 공격 궤적: 실제 판정 범위(부채꼴 · 사거리)를 그대로 그린다.
   * 메시 3개를 돌려 쓰고, 부채꼴 모양은 각도별로 한 번만 만든다.
   */
  meleeArc(x: number, z: number, yaw: number, range: number, arcDeg: number, color: number, style: string): void {
    const slot = this.arcs[this.arcCursor];
    this.arcCursor = (this.arcCursor + 1) % this.arcs.length;
    let g = this.arcGeometries.get(arcDeg);
    if (!g) {
      const a = THREE.MathUtils.degToRad(arcDeg);
      // XY 평면 링 → 눕히면 각도 -90° 방향이 +Z (정면)
      g = new THREE.RingGeometry(0.3, 1, 28, 1, -Math.PI / 2 - a / 2, a).rotateX(-Math.PI / 2);
      this.arcGeometries.set(arcDeg, g);
    }
    slot.mesh.geometry = g;
    slot.mesh.position.set(x, style === 'chop' ? 0.35 : 1.0, z);
    slot.mesh.rotation.set(0, yaw, 0);
    slot.mesh.scale.set(range, 1, range);
    (slot.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    slot.life = slot.maxLife = 0.18;
    slot.mesh.visible = true;
  }

  /** 근접 명중: 흰 베기 불꽃 + 피격 */
  meleeHit(point: THREE.Vector3, direction: THREE.Vector3, heavy: boolean): void {
    this.impactFlesh(point, direction);
    const n = heavy ? 10 : 6;
    for (let i = 0; i < n; i++) {
      const v = randomHemisphere(direction, 1);
      const sp = 3 + Math.random() * (heavy ? 6 : 3);
      this.sparks.spawn({
        x: point.x, y: point.y, z: point.z, vx: v.x * sp, vy: v.y * sp + 1, vz: v.z * sp,
        life: 0.14, size: 1, endScale: 0.2, drag: 4, stretch: 0.03, shape: [0.03, 0.03, 0.08], color: tmpColor.setRGB(1.5, 1.45, 1.3),
      });
    }
    if (heavy) {
      this.smoke.spawn({
        x: point.x, y: 0.4, z: point.z, vx: direction.x, vy: 0.3, vz: direction.z,
        life: 0.5, size: 0.5, endScale: 2.4, drag: 3, spin: 0.6, color: tmpColor.setRGB(0.55, 0.5, 0.45),
      });
    }
  }

  // ── 6단계: 특수 좀비 · 보스 효과
  private readonly waves: { mesh: THREE.Mesh; life: number; maxLife: number; radius: number; alpha: number }[] = [];
  private waveCursor = 0;
  private waveGeometry: THREE.BufferGeometry | null = null;
  private lightTimer = 0;
  private lightMax = 1;
  private lightPeak = 0;

  /** 바닥을 따라 퍼지는 충격파 고리 (반경 radius 까지) */
  shockwave(x: number, z: number, radius: number, color: number, life = 0.45, alpha = 0.85): void {
    if (!this.waveGeometry) {
      // Higgsfield 먼지 · 기운 고리 (바깥 가장자리 ≈ 판 반지름의 0.82) — 없으면 예전 부드러운 고리
      const hfRing = fxTexture('ring');
      this.waveGeometry = hfRing ? new THREE.PlaneGeometry(2 / 0.82, 2 / 0.82).rotateX(-Math.PI / 2) : new THREE.RingGeometry(0.6, 1, 48).rotateX(-Math.PI / 2);
      const ringTex = hfRing ?? softRingTexture();
      for (let i = 0; i < 6; i++) {
        const m = new THREE.Mesh(this.waveGeometry, new THREE.MeshBasicMaterial({ color: 0xffffff, map: ringTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
        m.visible = false;
        m.renderOrder = 6;
        m.frustumCulled = false;
        this.scene.add(m);
        this.waves.push({ mesh: m, life: 0, maxLife: 1, radius: 1, alpha: 1 });
      }
    }
    const w = this.waves[this.waveCursor];
    this.waveCursor = (this.waveCursor + 1) % this.waves.length;
    w.mesh.position.set(x, 0.06, z);
    (w.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    w.life = w.maxLife = life;
    w.radius = radius;
    w.alpha = alpha;
    w.mesh.visible = true;
  }

  /** 순간 섬광 (폭발 · 강타) */
  private burstLight(x: number, y: number, z: number, color: number, intensity: number, time: number): void {
    this.flashLight.position.set(x, y, z);
    this.flashLight.color.setHex(color);
    this.flashLight.intensity = this.lightPeak = intensity;
    this.flashLight.distance = 9;
    this.lightTimer = this.lightMax = time;
    this.flashTimer = 0;
  }

  /** 폭발 좀비 폭발: 불꽃 + 연기 + 파편 + 충격파 (반경 = 실제 피해 반경) */
  explosion(center: THREE.Vector3, radius: number): void {
    const y = 0.9;
    for (let i = 0; i < 30; i++) {
      const v = randomHemisphere(new THREE.Vector3(0, 0.6, 0), 1);
      const sp = 4 + Math.random() * 9;
      const hot = Math.random();
      this.sparks.spawn({
        x: center.x, y, z: center.z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp,
        life: 0.25 + Math.random() * 0.35, size: 1, endScale: 0.15, drag: 3, gravity: 9, stretch: 0.025,
        shape: [0.04, 0.04, 0.08], color: tmpColor.setRGB(1.9, 0.55 + hot * 0.5, 0.08 + hot * 0.12),
      });
    }
    // 불덩이: 가운데서 부풀어 오르며 위로 (짧게)
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * radius * 0.25;
      const hot = Math.random();
      this.fire.spawn({
        x: center.x + Math.cos(a) * r, y: 0.5 + Math.random() * 0.8, z: center.z + Math.sin(a) * r,
        vx: Math.cos(a) * radius * 0.5, vy: 1.4 + Math.random() * 1.6, vz: Math.sin(a) * radius * 0.5,
        life: 0.3 + Math.random() * 0.3, size: 0.6 + radius * 0.16, endScale: 2.2, drag: 3.2, spin: 1.5,
        color: tmpColor.setRGB(0.95, 0.32 + hot * 0.22, 0.05),
      }, i < 6);
    }
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const sp = radius * (0.8 + Math.random() * 0.6);
      this.smoke.spawn({
        x: center.x, y: 0.5 + Math.random() * 0.6, z: center.z, vx: Math.cos(a) * sp, vy: 0.6 + Math.random(), vz: Math.sin(a) * sp,
        life: 1.0 + Math.random() * 0.6, size: 0.9, endScale: 3.2, drag: 2.6, spin: 0.6, color: tmpColor.setRGB(0.32, 0.26, 0.2),
      });
    }
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 5;
      this.debris.spawn({
        x: center.x, y: 0.8, z: center.z, vx: Math.cos(a) * sp, vy: 3 + Math.random() * 4, vz: Math.sin(a) * sp,
        life: 1.6, size: 1, endScale: 1, gravity: 18, bounce: 0.3, spin: 10, shape: [0.12, 0.08, 0.1],
        color: tmpColor.setRGB(0.45, 0.2, 0.15),
      });
    }
    this.shockwave(center.x, center.z, radius, 0xff7a30, 0.35, 0.45);
    this.decals.add('scorch', center.x, center.z, radius * 0.9, 40, 0.15, true);
    // 피어오르는 검은 연기 기둥 (천천히)
    for (let i = 0; i < 8; i++) {
      this.smoke.spawn({
        x: center.x + (Math.random() - 0.5) * 0.8, y: 0.8 + i * 0.25, z: center.z + (Math.random() - 0.5) * 0.8,
        vx: (Math.random() - 0.5) * 0.4, vy: 1.2 + Math.random() * 0.8, vz: (Math.random() - 0.5) * 0.4,
        life: 2.2 + Math.random() * 0.8, size: 0.8, endScale: 3.6, drag: 0.8, spin: 0.3, color: tmpColor.setRGB(0.12, 0.11, 0.1),
      });
    }
    this.burstLight(center.x, 1.4, center.z, 0xff9040, 40, 0.25);
  }

  /** 보스 지면 강타: 먼지 고리 + 바위 파편 + 충격파 (반경 = 실제 피해 반경) */
  groundSlam(center: THREE.Vector3, radius: number, color = 0xff5a30): void {
    const n = Math.round(10 + radius * 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const sp = radius * (1.0 + Math.random() * 0.5);
      this.smoke.spawn({
        x: center.x + Math.cos(a) * 0.8, y: 0.3, z: center.z + Math.sin(a) * 0.8, vx: Math.cos(a) * sp, vy: 0.4, vz: Math.sin(a) * sp,
        life: 0.9 + Math.random() * 0.5, size: 0.8, endScale: 2.8, drag: 2.8, spin: 0.5, color: tmpColor.setRGB(0.5, 0.45, 0.38),
      });
    }
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius * 0.7;
      this.debris.spawn({
        x: center.x + Math.cos(a) * r, y: 0.1, z: center.z + Math.sin(a) * r, vx: Math.cos(a) * 1.5, vy: 4 + Math.random() * 4, vz: Math.sin(a) * 1.5,
        life: 1.4, size: 1, endScale: 1, gravity: 20, bounce: 0.25, spin: 8, shape: [0.16, 0.1, 0.14], color: tmpColor.setRGB(0.35, 0.33, 0.3),
      });
    }
    this.shockwave(center.x, center.z, radius, color, 0.5);
    if (!FX_OFF) {
      this.shockwave(center.x, center.z, radius * 0.6, 0xffffff, 0.3, 0.5);
      this.decals.add('crack', center.x, center.z, radius * 1.5, 14, 0.06);
    }
    this.burstLight(center.x, 1, center.z, 0xffa060, 18, 0.18);
  }

  // ── 보스 휘두르기 · 베기: 바닥에 깔리는 초승달 호 (Higgsfield). 없으면 예전 충격파 고리
  private readonly slashes: { mesh: THREE.Mesh; life: number; max: number; size: number }[] = [];
  private slashCursor = 0;
  groundSlash(x: number, z: number, yaw: number, size: number, color: number, life = 0.3): void {
    const tex = fxTexture('slash');
    if (!tex) { this.shockwave(x, z, size, color, life, 0.5); return; }
    if (!this.slashes.length) {
      const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
      for (let i = 0; i < 4; i++) {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
        m.visible = false; m.renderOrder = 7; m.frustumCulled = false;
        this.scene.add(m);
        this.slashes.push({ mesh: m, life: 0, max: 1, size: 1 });
      }
    }
    const s = this.slashes[this.slashCursor];
    this.slashCursor = (this.slashCursor + 1) % this.slashes.length;
    s.mesh.position.set(x, 0.5, z);
    s.mesh.rotation.set(0, yaw, 0);
    (s.mesh.material as THREE.MeshBasicMaterial).color.setHex(color).lerp(tmpColor.setRGB(1, 1, 1), 0.35);
    s.life = s.max = life;
    s.size = size * 2.2;
    s.mesh.visible = true;
  }
  private updateSlashes(dt: number): void {
    for (const s of this.slashes) {
      if (s.life <= 0) continue;
      s.life -= dt;
      const k = Math.max(0, s.life / s.max);
      const g = 0.75 + 0.25 * easeOutCubic(1 - k);
      s.mesh.scale.set(s.size * g, 1, s.size * g * 0.8);
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, k * 1.8);
      if (s.life <= 0) s.mesh.visible = false;
    }
  }

  // ── 9단계: 환경 이벤트
  /** 전기 스파크 방출: 푸른 불꽃 + 섬광 + 충격파 (반경 = 실제 피해 반경) */
  electricBurst(x: number, z: number, radius: number): void {
    for (let i = 0; i < 36; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius;
      const sp = 3 + Math.random() * 6;
      this.sparks.spawn({
        x: x + Math.cos(a) * r * 0.3, y: 0.3 + Math.random() * 1.5, z: z + Math.sin(a) * r * 0.3,
        vx: Math.cos(a) * sp, vy: 1 + Math.random() * 4, vz: Math.sin(a) * sp,
        life: 0.25 + Math.random() * 0.2, size: 1, endScale: 0.2, drag: 3, gravity: 8, stretch: 0.05, shape: [0.04, 0.04, 0.14],
        color: tmpColor.setRGB(0.8, 1.4, 2.2),
      }, i < 10);
    }
    this.shockwave(x, z, radius, 0x6fd8ff, 0.3, 0.9);
    this.burstLight(x, 1.2, z, 0x80d8ff, 30, 0.2);
  }

  /** 경고 중 작은 전기 튐 (전기 설비가 지직거림) */
  electricCrackle(x: number, z: number): void {
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      this.sparks.spawn({
        x, y: 0.6 + Math.random() * 2, z, vx: Math.cos(a) * 2.5, vy: 1.5, vz: Math.sin(a) * 2.5,
        life: 0.12, size: 1, endScale: 0.2, drag: 3, stretch: 0.03, shape: [0.03, 0.03, 0.09], color: tmpColor.setRGB(0.9, 1.4, 2),
      });
    }
  }

  /** 증기 분출: 밸브에서 진행 방향으로 흰 증기 (dirX/dirZ = 분출 방향, len = 실제 피해 길이) */
  steamJet(x: number, z: number, dirX: number, dirZ: number, len: number, dt: number): void {
    const n = Math.max(1, Math.round(dt * 40));
    for (let i = 0; i < n; i++) {
      const sp = len * (1.6 + Math.random() * 0.6);
      const side = (Math.random() - 0.5) * 1.2;
      this.smoke.spawn({
        x: x + dirX * 0.3, y: 1.0 + Math.random() * 0.6, z: z + dirZ * 0.3,
        vx: dirX * sp - dirZ * side, vy: 0.6 + Math.random() * 0.6, vz: dirZ * sp + dirX * side,
        life: 0.55 + Math.random() * 0.2, size: 0.6, endScale: 3.4, drag: 2.6, spin: 0.6, color: tmpColor.setRGB(0.92, 0.94, 0.96),
      }, i === 0);
    }
  }

  /** 감염 가스: 반경 안에서 초록 연기가 낮게 피어오름 */
  gasCloud(x: number, z: number, radius: number, dt: number): void {
    const n = Math.max(1, Math.round(dt * 14));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius * 0.9;
      this.smoke.spawn({
        x: x + Math.cos(a) * r, y: 0.2, z: z + Math.sin(a) * r, vx: (Math.random() - 0.5) * 0.4, vy: 0.25 + Math.random() * 0.25, vz: (Math.random() - 0.5) * 0.4,
        life: 1.4 + Math.random() * 0.6, size: 1.2, endScale: 2.6, drag: 1.5, spin: 0.3, color: tmpColor.setRGB(0.45, 0.85, 0.35),
      }, i === 0);
    }
  }

  /** 독성 투사체 충돌: 초록 방울 */
  toxicSplash(x: number, y: number, z: number): void {
    for (let i = 0; i < 12; i++) {
      const v = randomHemisphere(new THREE.Vector3(0, 1, 0), 1.2);
      const sp = 1.5 + Math.random() * 3;
      this.sparks.spawn({
        x, y, z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp,
        life: 0.35, size: 1, endScale: 0.3, drag: 2, gravity: 10, stretch: 0.02, shape: [0.06, 0.06, 0.06], color: tmpColor.setRGB(0.45, 1.5, 0.2),
      });
    }
    this.smoke.spawn({ x, y: Math.max(0.2, y - 0.3), z, vx: 0, vy: 0.3, vz: 0, life: 0.7, size: 0.5, endScale: 2.2, drag: 2, spin: 0.4, color: tmpColor.setRGB(0.35, 0.6, 0.2) });
    // Higgsfield 산성액 튀김 2장 + 바닥에 남는 독 자국
    for (let i = 0; i < (FX_OFF ? 0 : 2); i++) {
      this.acid.spawn({ x, y: Math.max(0.35, y), z, vx: 0, vy: 0.4, vz: 0, life: 0.38 + i * 0.1, size: 1.1 + i * 0.4, endScale: 1.7, drag: 2, spin: (Math.random() - 0.5) * 2, color: tmpColor.setRGB(1, 1, 1) });
    }
    if (!FX_OFF) this.decals.add('acid', x, z, 1.3 + Math.random() * 0.5, 9, 0.15);
  }

  /** 보스 등장 · 2페이즈 포효: 붉은 충격파 2겹 */
  bossRoar(center: THREE.Vector3, color: number): void {
    this.shockwave(center.x, center.z, 7, color, 0.6, 0.9);
    this.shockwave(center.x, center.z, 11, color, 0.9, 0.5);
    this.burstLight(center.x, 3, center.z, color, 30, 0.4);
    for (let i = 0; i < 24; i++) {
      const v = randomHemisphere(new THREE.Vector3(0, 1, 0), 1);
      const sp = 3 + Math.random() * 5;
      this.sparks.spawn({
        x: center.x, y: 3, z: center.z, vx: v.x * sp, vy: v.y * sp, vz: v.z * sp,
        life: 0.5, size: 1, endScale: 0.2, drag: 2, stretch: 0.03, shape: [0.06, 0.06, 0.12], color: tmpColor.setHex(color).multiplyScalar(1.6),
      });
    }
  }

  /** 보스가 땅에서 올라올 때 · 돌진이 벽에 부딪힐 때 먼지 */
  /** 로켓 꼬리 연기 (빠르게 흩어짐) + 작은 불꽃 */
  trailPuff(x: number, y: number, z: number): void {
    this.smoke.spawn({
      x, y, z, vx: (Math.random() - 0.5) * 0.4, vy: 0.3 + Math.random() * 0.3, vz: (Math.random() - 0.5) * 0.4,
      life: 0.7 + Math.random() * 0.3, size: 0.28, endScale: 3.2, drag: 2, spin: 0.8, color: tmpColor.setRGB(0.62, 0.6, 0.57),
    });
    this.fire.spawn({ x, y, z, vx: 0, vy: 0, vz: 0, life: 0.08, size: 0.3, endScale: 1.4, color: tmpColor.setRGB(1, 0.5, 0.15) });
  }

  /** 화염방사기 불길: 노즐에서 앞으로 퍼지며 커지는 불덩이 (한 프레임 분량) */
  flameJet(x: number, y: number, z: number, dx: number, dz: number, len: number): void {
    // 줄기 전체에 고르게: 노즐 쪽은 작고 밝게, 끝으로 갈수록 크고 붉게 · 위로 피어오름
    for (let i = 0; i < 4; i++) {
      const t = Math.pow(Math.random(), 0.8);
      const side = (Math.random() - 0.5) * (0.15 + t * 1.1);
      const sp = 3 + Math.random() * 3;
      this.fire.spawn({
        x: x + dx * len * t - dz * side, y: y - 0.1 + t * 0.25 + Math.random() * 0.2, z: z + dz * len * t + dx * side,
        vx: dx * sp, vy: 0.6 + t * 1.2, vz: dz * sp,
        life: 0.12 + Math.random() * 0.1, size: 0.25 + t * 0.6, endScale: 2.2, drag: 1.5, spin: 3,
        color: tmpColor.setRGB(1, 0.62 - t * 0.3, 0.18 - t * 0.12),
      });
    }
    if (Math.random() < 0.35) {
      this.smoke.spawn({
        x: x + dx * len * 0.9, y: y + 0.4, z: z + dz * len * 0.9, vx: dx * 0.8, vy: 1, vz: dz * 0.8,
        life: 0.9, size: 0.6, endScale: 3, drag: 1.5, spin: 0.6, color: tmpColor.setRGB(0.16, 0.14, 0.13),
      });
    }
  }

  /** 연막: 넓게 깔리는 회색 연기 (여러 번 불러 유지) */
  smokeCloud(x: number, z: number, radius: number): void {
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * radius * 0.85;
      this.smoke.spawn({
        x: x + Math.cos(a) * r, y: 0.5 + Math.random() * 0.9, z: z + Math.sin(a) * r,
        vx: Math.cos(a) * 0.25, vy: 0.12, vz: Math.sin(a) * 0.25,
        life: 2.2 + Math.random() * 0.8, size: 1.6, endScale: 2.2, drag: 0.8, spin: 0.3, color: tmpColor.setRGB(0.72, 0.74, 0.76),
      });
    }
  }

  /** 달릴 때 발밑 흙먼지 (작고 낮게) */
  footDust(x: number, z: number, vx: number, vz: number): void {
    this.smoke.spawn({
      x: x + (Math.random() - 0.5) * 0.2, y: 0.08, z: z + (Math.random() - 0.5) * 0.2,
      vx: -vx * 0.12 + (Math.random() - 0.5) * 0.3, vy: 0.25 + Math.random() * 0.2, vz: -vz * 0.12 + (Math.random() - 0.5) * 0.3,
      life: 0.55 + Math.random() * 0.25, size: 0.22, endScale: 3, drag: 2.5, spin: 0.6, color: tmpColor.setRGB(0.48, 0.45, 0.4),
    });
  }

  dustBurst(center: THREE.Vector3, radius: number): void {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke.spawn({
        x: center.x + Math.cos(a) * radius * 0.5, y: 0.3, z: center.z + Math.sin(a) * radius * 0.5,
        vx: Math.cos(a) * 1.4, vy: 0.5, vz: Math.sin(a) * 1.4,
        life: 1.1, size: 0.9, endScale: 2.6, drag: 2.2, spin: 0.5, color: tmpColor.setRGB(0.45, 0.42, 0.36),
      });
    }
  }

  /** 전기 줄기 (전격 탄): 지그재그 선, 짧게 번쩍 */
  private readonly bolts: { line: THREE.Line; life: number }[] = [];
  private boltCursor = 0;
  private initBolts(): void {
    for (let i = 0; i < 8; i++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9 * 3), 3));
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x9fe6ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      line.visible = false;
      line.frustumCulled = false;
      line.renderOrder = 7;
      this.scene.add(line);
      this.bolts.push({ line, life: 0 });
    }
  }
  bolt(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const b = this.bolts[this.boltCursor];
    this.boltCursor = (this.boltCursor + 1) % this.bolts.length;
    const pos = b.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    const len = Math.hypot(bx - ax, bz - az);
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      const j = i === 0 || i === 8 ? 0 : (Math.random() - 0.5) * Math.min(0.7, len * 0.18);
      pos.setXYZ(i, ax + (bx - ax) * t + j, ay + (by - ay) * t + (Math.random() - 0.5) * 0.3 * (j ? 1 : 0), az + (bz - az) * t - j);
    }
    pos.needsUpdate = true;
    b.life = 0.14;
    b.line.visible = true;
    (b.line.material as THREE.LineBasicMaterial).opacity = 1;
    this.electricCrackle(bx, bz);
  }

  private readonly arcs: { mesh: THREE.Mesh; life: number; maxLife: number }[] = [];
  private arcCursor = 0;
  private readonly arcGeometries = new Map<number, THREE.BufferGeometry>();

  private initArcs(): void {
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(
        new THREE.BufferGeometry(),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
      );
      m.visible = false;
      m.renderOrder = 6;
      m.frustumCulled = false;
      this.scene.add(m);
      this.arcs.push({ mesh: m, life: 0, maxLife: 1 });
    }
  }

  update(dt: number, camera: THREE.Camera): void {
    this.updateSlashes(dt);
    for (const w of this.waves) {
      if (w.life <= 0) continue;
      w.life -= dt;
      const k = Math.max(0, w.life / w.maxLife);
      const r = w.radius * (0.25 + 0.75 * easeOutCubic(1 - k));
      w.mesh.scale.set(r, 1, r);
      w.mesh.rotation.y += dt * 1.2;
      (w.mesh.material as THREE.MeshBasicMaterial).opacity = w.alpha * k;
      if (w.life <= 0) w.mesh.visible = false;
    }
    if (this.lightTimer > 0) {
      this.lightTimer -= dt;
      const k = Math.max(0, this.lightTimer / this.lightMax);
      this.flashLight.intensity = this.lightPeak * k * k;
      if (this.lightTimer <= 0) { this.flashLight.intensity = 0; this.flashLight.color.setHex(0xffb45c); }
    }
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      (b.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, b.life / 0.14);
      if (b.life <= 0) b.line.visible = false;
    }
    for (const a of this.arcs) {
      if (a.life <= 0) continue;
      a.life -= dt;
      const k = Math.max(0, a.life / a.maxLife);
      (a.mesh.material as THREE.MeshBasicMaterial).opacity = 0.45 * k;
      if (a.life <= 0) a.mesh.visible = false;
    }
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      const k = Math.max(0, this.flashTimer / this.flashDuration);
      this.flashLight.intensity = 14 * k;
      if (this.flashTimer <= 0) {
        this.flash.visible = false;
        this.flashLight.intensity = 0;
      }
    }
    this.updateClaws(dt, camera);
    this.sparks.update(dt, camera);
    this.debris.update(dt, camera);
    this.casings.update(dt, camera);
    this.smoke.update(dt, camera);
    this.fire.update(dt, camera);
    this.acid.update(dt, camera);
    this.decals.update(dt);
  }

  clear(): void {
    for (const b of this.bolts) { b.life = 0; b.line.visible = false; }
    for (const a of this.arcs) { a.life = 0; a.mesh.visible = false; }
    for (const w of this.waves) { w.life = 0; w.mesh.visible = false; }
    for (const sl of this.slashes) { sl.life = 0; sl.mesh.visible = false; }
    for (const c of this.claws) { c.life = 0; c.mesh.visible = false; }
    this.lightTimer = 0;
    this.flashLight.color.setHex(0xffb45c);
    for (const p of [this.sparks, this.debris, this.casings, this.smoke, this.fire, this.acid]) p.clear();
    this.decals.clear();
    this.flash.visible = false;
    this.flashLight.intensity = 0;
    this.flashTimer = 0;
  }

  dispose(): void {
    for (const a of this.arcs) { this.scene.remove(a.mesh); (a.mesh.material as THREE.Material).dispose(); }
    for (const w of this.waves) { this.scene.remove(w.mesh); (w.mesh.material as THREE.Material).dispose(); }
    for (const sl of this.slashes) { this.scene.remove(sl.mesh); (sl.mesh.material as THREE.Material).dispose(); }
    this.slashes[0]?.mesh.geometry.dispose();
    for (const c of this.claws) { this.scene.remove(c.mesh); (c.mesh.material as THREE.Material).dispose(); }
    this.claws[0]?.mesh.geometry.dispose();
    this.waveGeometry?.dispose();
    for (const g of this.arcGeometries.values()) g.dispose();
    for (const p of [this.sparks, this.debris, this.casings, this.smoke, this.fire, this.acid]) p.dispose();
    this.scene.remove(this.acid.mesh);
    this.scene.remove(this.decals.mesh); this.decals.mesh.geometry.dispose(); (this.decals.mesh.material as THREE.ShaderMaterial).uniforms.map.value.dispose(); (this.decals.mesh.material as THREE.Material).dispose();
    this.flash.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    });
    this.scene.remove(this.flash, this.flashLight);
    this.flashLight.dispose();
  }
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

const hemi = new THREE.Vector3();
function randomHemisphere(normal: THREE.Vector3, spread: number): THREE.Vector3 {
  hemi.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize().multiplyScalar(spread);
  hemi.add(normal).normalize();
  return hemi;
}

/** 총구 화염: 앞으로 뻗은 별 모양 판 3장 (가산 혼합) */
function muzzleFlashMesh(): THREE.Group {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,235,1)');
  g.addColorStop(0.25, 'rgba(255,210,120,0.95)');
  g.addColorStop(0.6, 'rgba(255,120,30,0.4)');
  g.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = i % 2 ? 12 : 32;
    ctx.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
  }
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const group = new THREE.Group();
  // 앞을 향한 원판 + 길쭉한 가로판 · 세로판
  const front = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.45), mat);
  front.position.z = 0.05;
  const h = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.75).rotateX(-Math.PI / 2), mat);
  h.position.z = 0.3;
  const v = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.4).rotateY(Math.PI / 2), mat);
  v.position.z = 0.3;
  group.add(front, h, v);
  group.renderOrder = 7;
  for (const m of [front, h, v]) m.renderOrder = 7;
  return group;
}

/** 부드러운 원형 연기 (인스턴스별 투명도) */
function smokeMaterial(additive = false, kind: FxKind = additive ? 'fire' : 'smoke'): THREE.ShaderMaterial {
  // Higgsfield 불 · 연기 텍스처 (2×2 네 모양, 판마다 하나). 읽기 전 · ?fx=old 면 예전 둥근 모양
  const uni = { map: { value: null as THREE.Texture | null }, useMap: { value: 0 } };
  const tex = fxTexture(kind, () => { uni.map.value = tex; uni.useMap.value = 1; });
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    toneMapped: false,
    defines: additive ? { ADDITIVE: 1 } : {},
    uniforms: uni,
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      varying float vAlpha;
      varying vec2 vUv;
      varying vec2 vCellUv;
      varying vec3 vColor;
      void main() {
        vUv = uv;
        float c = mod(float(gl_InstanceID), 4.0);
        vCellUv = (vec2(mod(c, 2.0), floor(c / 2.0)) + uv) * 0.5;
        vAlpha = aAlpha;
        vColor = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float useMap;
      varying float vAlpha;
      varying vec2 vUv;
      varying vec2 vCellUv;
      varying vec3 vColor;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        if (useMap > 0.5) {
          vec3 t = texture2D(map, vCellUv).rgb;
          #ifdef ADDITIVE
            // 사진 불덩이: 색은 텍스처, 입자 색으로 조금 물들임
            vec3 col = mix(t, t * vColor * 1.8, 0.35) * vAlpha * 1.15;
            if (max(col.r, max(col.g, col.b)) < 0.004) discard;
            gl_FragColor = vec4(col, 1.0);
          #else
            float a = t.r * vAlpha * 1.0;
            if (a < 0.004) discard;
            gl_FragColor = vec4(vColor * (0.65 + 0.6 * t.r), a);
          #endif
          return;
        }
        float a = smoothstep(1.0, 0.2, d) * vAlpha * 0.55;
        if (a < 0.003) discard;
        #ifdef ADDITIVE
          // 가운데가 더 하얗게 타는 불덩이
          float core = smoothstep(0.6, 0.0, d);
          gl_FragColor = vec4(mix(vColor, vec3(1.3, 1.0, 0.6), core * 0.35) * a * 1.25, 1.0);
        #else
          gl_FragColor = vec4(vColor, a);
        #endif
      }`,
  });
}

/** 바깥 가장자리가 밝고 안쪽으로 부드럽게 사라지는 고리 (RingGeometry 의 평면 UV 기준) */
function softRingTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.78, 'rgb(0,0,0)');
  g.addColorStop(0.92, 'rgb(110,110,110)');
  g.addColorStop(0.97, 'rgb(255,255,255)');
  g.addColorStop(1, 'rgb(0,0,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}
