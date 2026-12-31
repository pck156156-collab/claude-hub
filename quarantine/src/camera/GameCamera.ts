import * as THREE from 'three';
import { FX3_OLD } from '../effects/Effects';
import { CAMERA_CONFIG } from '../config/GameConfig';
import { damp } from '../core/random';
import { Occluder } from '../world/World';

/**
 * 고정 방향 쿼터뷰 카메라 (원근).
 * - 월드 기준 방위각 · 내려다보는 각도가 고정 → 조준 방향이 바뀌어도 카메라는 회전하지 않는다
 * - 캐릭터(보간된 렌더 위치)를 부드럽게 추적하고, 조준 방향으로 화면을 살짝 밀어 앞을 더 보여 준다
 * - 캐릭터를 가리는 건물은 반투명하게 만든다
 */
export class GameCamera {
  readonly camera: THREE.PerspectiveCamera;
  /** 카메라가 바라보는 지면 위 지점 */
  readonly focus = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly lookAhead = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private readonly hit = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly probes = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  /** 화면 흔들림 세기 (폭발 · 보스 강타), 빠르게 감쇠 */
  private shakeAmount = 0;
  private shakeTime = 0;

  /** 사격 반동: 조준 반대 방향으로 화면이 아주 조금 밀렸다가 돌아옴 */
  private readonly kickOffset = new THREE.Vector3();
  private readonly savedPos = new THREE.Vector3();
  private readonly savedQuat = new THREE.Quaternion();
  private shaken = false;

  /** 설정: 화면 흔들림 · 반동 세기 (0 = 끔, 1 = 기본) */
  shakeScale = 1;

  /** 화면 흔들림 추가 (최대 0.5) */
  shake(amount: number): void {
    amount *= this.shakeScale;
    if (amount <= 0) return;
    // 비주얼 개편 3단계: 폭발 · 보스 강타의 흔들림 상한 0.5 → 0.32 (작은 흔들림은 그대로, 큰 것만 눌러 줌)
    if (!FX3_OLD && amount > 0.2) amount = 0.2 + (amount - 0.2) * 0.45;
    this.shakeAmount = Math.min(FX3_OLD ? 0.5 : 0.32, Math.max(this.shakeAmount, amount));
  }

  /** 사격 반동 (dirX/dirZ = 조준 방향, amount = 밀리는 거리). 쿼터뷰라 아주 약하게, 누적 상한 0.15 */
  kick(dirX: number, dirZ: number, amount: number): void {
    amount *= this.shakeScale;
    this.kickOffset.x -= dirX * amount;
    this.kickOffset.z -= dirZ * amount;
    const l = Math.hypot(this.kickOffset.x, this.kickOffset.z);
    if (l > 0.15) this.kickOffset.multiplyScalar(0.15 / l);
  }

  /**
   * 그리는 동안에만 흔들림 · 반동을 적용한다 (renderShaken → 그리기 → restoreShake).
   * 조준(마우스 → 지면 지점)은 흔들리지 않은 카메라로 계산되므로 화면이 흔들려도 총알 방향은 그대로다.
   */
  applyShake(): void {
    if (this.shakeAmount <= 0 && this.kickOffset.lengthSq() < 1e-6) return;
    this.savedPos.copy(this.camera.position);
    this.savedQuat.copy(this.camera.quaternion);
    const t = this.shakeTime * 40;
    const k = this.shakeAmount;
    this.camera.position.x += Math.sin(t * 1.3) * k + this.kickOffset.x;
    this.camera.position.y += Math.sin(t * 1.7 + 1) * k * 0.6;
    this.camera.position.z += Math.cos(t * 1.1) * k + this.kickOffset.z;
    this.camera.updateMatrixWorld();
    this.shaken = true;
  }

  restoreShake(): void {
    if (!this.shaken) return;
    this.camera.position.copy(this.savedPos);
    this.camera.quaternion.copy(this.savedQuat);
    this.camera.updateMatrixWorld();
    this.shaken = false;
  }

  constructor(aspect: number) {
    const c = CAMERA_CONFIG;
    this.camera = new THREE.PerspectiveCamera(c.fov, aspect, 0.5, 200);
    const pitch = THREE.MathUtils.degToRad(c.pitchDeg);
    const yaw = THREE.MathUtils.degToRad(c.yawDeg);
    // 초점에서 카메라까지의 방향: 방위각 yaw, 고도 pitch
    this.offsetDir.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    this.offset.copy(this.offsetDir).multiplyScalar(c.distance);
    this.resize(aspect);
  }

  /** 초점 → 카메라 방향 (단위 벡터, 쿼터뷰 각도 고정) */
  private readonly offsetDir = new THREE.Vector3();
  /** 현재 화면 구성 (디버그 · 테스트용) */
  framing = { fov: CAMERA_CONFIG.fov, distance: CAMERA_CONFIG.distance, portrait: false };

  /** 순간 이동 (시작 · 리스폰) */
  snap(target: THREE.Vector3): void {
    this.focus.set(target.x, 0, target.z);
    this.lookAhead.set(0, 0, 0);
    this.shakeAmount = 0;
    this.kickOffset.set(0, 0, 0);
    this.apply();
  }

  /**
   * @param target 캐릭터 렌더 위치
   * @param aimDirX/aimDirZ 조준 방향 (정규화)
   * @param aimStrength 0~1 (조준점이 가까우면 덜 민다)
   */
  update(dt: number, target: THREE.Vector3, aimDirX: number, aimDirZ: number, aimStrength: number): void {
    this.clearShowcase();
    const c = CAMERA_CONFIG;
    this.desiredLook.set(aimDirX, 0, aimDirZ).multiplyScalar(c.aimLookAhead * aimStrength);
    this.lookAhead.lerp(this.desiredLook, damp(c.lookAheadSharpness, dt));
    const k = damp(c.followSharpness, dt);
    this.focus.x += (target.x + this.lookAhead.x - this.focus.x) * k;
    this.focus.z += (target.z + this.lookAhead.z - this.focus.z) * k;
    this.focus.y = 0;
    this.shakeTime += dt;
    this.shakeAmount *= Math.exp(-7 * dt);
    this.kickOffset.multiplyScalar(Math.exp(-16 * dt));
    if (this.shakeAmount < 0.005) this.shakeAmount = 0;
    this.apply();
  }

  /**
   * 화면 비율 변경 (창 크기 · 화면 회전).
   * 가로 화면: 기존 FOV · 거리 그대로.
   * 세로 화면: 세로 FOV 를 그대로 두면 좌우로 6m 정도밖에 안 보이므로,
   *   '짧은 변(가로 폭)에 보이는 월드 길이' 가 가로 화면의 짧은 변(세로 높이)과 비슷하도록
   *   FOV 를 조금 넓히고(최대 portraitMaxFov) 나머지는 카메라 거리로 맞춘다.
   *   → 화면 픽셀 기준 캐릭터 크기는 가로 화면과 비슷하게 유지되고, 월드 비율 · 각도는 그대로.
   * 월드 스케일은 절대 바꾸지 않는다 (카메라 투영만 바꿈).
   */
  resize(aspect: number): void {
    const c = CAMERA_CONFIG;
    let fov: number = c.fov;
    let distance: number = c.distance;
    if (aspect < 1) {
      const tan0 = Math.tan(THREE.MathUtils.degToRad(c.fov / 2));
      // 가로 화면 짧은 변에 보이는 길이 (초점 거리 기준)
      const shortExtent = 2 * c.distance * tan0 * c.portraitShortSideScale;
      const wantTan = tan0 / aspect; // 가로 폭을 원래 세로 FOV 만큼 확보하려면 필요한 세로 FOV
      fov = Math.min(c.portraitMaxFov, THREE.MathUtils.radToDeg(2 * Math.atan(wantTan)));
      const hTan = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspect;
      distance = Math.min(c.portraitMaxDistance, Math.max(c.distance, shortExtent / (2 * hTan)));
    }
    this.framing = { fov, distance, portrait: aspect < 1 };
    this.camera.aspect = aspect;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.offset.copy(this.offsetDir).multiplyScalar(distance);
    this.apply();
  }

  /**
   * 카메라와 캐릭터 사이를 가리는 건물을 반투명하게.
   * 머리 · 가슴 · 발 세 지점으로 레이를 쏴서 하나라도 가리면 대상.
   */
  updateOcclusion(dt: number, character: THREE.Vector3, occluders: Occluder[]): void {
    const c = CAMERA_CONFIG;
    const camPos = this.camera.position;
    this.probes[0].set(character.x, 1.7, character.z);
    this.probes[1].set(character.x, 1.0, character.z);
    this.probes[2].set(character.x, 0.2, character.z);
    for (const o of occluders) {
      let blocked = false;
      for (const p of this.probes) {
        const dist = this.tmp.subVectors(p, camPos).length();
        this.ray.set(camPos, this.tmp.multiplyScalar(1 / dist));
        if (this.ray.intersectBox(o.box, this.hit) && this.hit.distanceTo(camPos) < dist - 0.3) { blocked = true; break; }
      }
      const target = blocked ? c.occluderOpacity : 1;
      const prev = o.opacity;
      o.opacity += (target - o.opacity) * damp(c.occluderFadeSpeed, dt);
      if (Math.abs(o.opacity - target) < 0.005) o.opacity = target;
      if (o.opacity === prev) continue;
      const transparent = o.opacity < 0.999;
      for (const m of o.materials) {
        m.opacity = o.opacity;
        if (m.transparent !== transparent) {
          m.transparent = transparent;
          m.needsUpdate = true;
        }
        // 반투명일 때 깊이를 쓰지 않아야 뒤의 캐릭터가 보인다
        m.depthWrite = !transparent;
      }
    }
  }

  private readonly lookPoint = new THREE.Vector3();

  /**
   * 타이틀 · 메인 메뉴 배경: 캐릭터 앞쪽 낮은 시점에서 천천히 흔들리며 도는 카메라.
   * shift 만큼 바라보는 점을 화면 왼쪽으로 밀어 캐릭터를 화면 오른쪽에 둔다 (세로 화면은 0).
   * 게임이 시작되면 snap · update 가 원래 쿼터뷰로 되돌린다.
   */
  cinematic(target: THREE.Vector3, facingYaw: number, t: number, shift: number, lookY = 1.2): void {
    this.clearShowcase();
    const a = facingYaw + 0.5 + Math.sin(t * 0.07) * 0.3;
    const r = (lookY > 1.5 ? 5.6 : 4.4) + Math.sin(t * 0.05) * 0.25;
    this.camera.position.set(target.x + Math.sin(a) * r, 1.45 + Math.sin(t * 0.11) * 0.06, target.z + Math.cos(a) * r);
    this.lookPoint.set(target.x - Math.cos(a) * shift, lookY, target.z + Math.sin(a) * shift);
    this.camera.lookAt(this.lookPoint);
    this.camera.updateMatrixWorld();
  }

  /**
   * 장비 화면: 캐릭터 전신이 화면의 stage 영역 가운데에 오도록 (앞쪽에서, facingYaw 로 회전).
   * 카메라 시야를 옆 · 위아래로 옮겨(렌즈 이동) 원근 왜곡 없이 영역 중심에 맞춘다.
   */
  showcase(target: THREE.Vector3, facingYaw: number, t: number, stage: DOMRect, view: DOMRect, zoom = 1): void {
    const cam = this.camera;
    const W = view.width || 1, H = view.height || 1;
    const vt = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    // 몸 2.1m 가 영역 높이의 85% 를 차지하도록 거리
    const frac = Math.max(0.2, (stage.height / H) * 0.85);
    const z = Math.max(1, zoom);
    const r = Math.min(9, 2.1 / (2 * vt * frac)) / z;
    const a = facingYaw + 0.32 + Math.sin(t * 0.25) * 0.04;
    const ly = 1.0 + (1.55 - 1.0) * Math.min(1, (z - 1) / 1.6);
    cam.position.set(target.x + Math.sin(a) * r, ly + 0.25 / z, target.z + Math.cos(a) * r);
    this.lookPoint.set(target.x, ly, target.z);
    cam.lookAt(this.lookPoint);
    // 영역 중심 (NDC)
    const cx = ((stage.left + stage.width / 2 - view.left) / W) * 2 - 1;
    const cy = 1 - ((stage.top + stage.height / 2 - view.top) / H) * 2;
    cam.setViewOffset(W, H, -cx * W / 2, cy * H / 2, W, H);
    cam.updateMatrixWorld();
    this.offsetOn = true;
  }

  /** 장비 화면에서 나오면 렌즈 이동 해제 */
  clearShowcase(): void {
    if (!this.offsetOn) return;
    this.offsetOn = false;
    this.camera.clearViewOffset();
  }
  private offsetOn = false;

  private apply(): void {
    // 캐릭터 몸통 높이를 바라봐야 화면 중앙에 캐릭터가 온다
    this.lookPoint.set(this.focus.x, 1.0, this.focus.z);
    this.camera.position.copy(this.lookPoint).add(this.offset);
    this.camera.lookAt(this.lookPoint);
    this.camera.updateMatrixWorld();
  }
}
