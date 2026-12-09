import * as THREE from 'three';
import { WEAPON_CONFIG } from '../config/GameConfig';
import { InputManager } from '../core/InputManager';
import type { TouchInput } from '../core/TouchInput';
import { PlayerCommand } from './Player';

/** 터치 조준 시 조준점을 플레이어 앞 이 거리(m)에 둔다 (카메라 앞당김 · 총구 보정이 마우스와 비슷하게) */
const TOUCH_AIM_DISTANCE = 8;

/**
 * 입력 장치 → 플레이어 명령 변환 (키보드·마우스와 터치가 같은 명령을 만든다).
 * 이동 속도 · 충돌 · 사격 규칙은 이 명령을 받는 Player · WeaponSystem 이 그대로 처리하므로
 * PC 와 모바일의 게임 규칙은 완전히 같다.
 *
 * - WASD 는 카메라 화면 기준 (W = 화면 위쪽) 으로 월드 방향을 계산한다.
 * - 마우스는 카메라에서 레이를 쏘아 총구 높이 평면과의 교차점을 조준점으로 쓴다.
 *   (지면이 아니라 총구 높이 평면을 쓰는 이유: 수평으로 날아가는 총알이
 *    화면상 커서 바로 위를 정확히 지나가게 하기 위해서)
 */
export class PlayerController {
  readonly command: PlayerCommand = { moveX: 0, moveZ: 0, aimPoint: new THREE.Vector3(), hasAim: false };
  /** 커서가 가리키는 지면 위치 (조준 표시용) */
  readonly groundPoint = new THREE.Vector3();
  fire = false;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WEAPON_CONFIG.muzzleOffset.y);
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();

  /** 터치 조작 (켜져 있을 때만 사용) */
  touch: TouchInput | null = null;
  /** 터치 조준 방향 (월드, 마지막 값 유지) */
  private readonly touchAim = new THREE.Vector3(0, 0, -1);
  private readonly screenPos = new THREE.Vector3();

  constructor(private readonly input: InputManager) {}

  get touchActive(): boolean {
    return this.touch !== null && this.touch.enabled;
  }

  /**
   * 프레임마다 한 번: 현재 카메라 기준으로 이동 방향과 조준점 갱신
   * @param origin 플레이어 위치 (터치 조준은 플레이어 기준 방향이라 필요)
   */
  update(camera: THREE.Camera, origin?: THREE.Vector3): PlayerCommand {
    const i = this.input;
    const cmd = this.command;

    // 화면 위쪽 = 카메라 정면을 지면에 투영한 방향
    camera.getWorldDirection(this.forward);
    this.forward.y = 0;
    this.forward.normalize();
    this.right.set(-this.forward.z, 0, this.forward.x); // 화면 오른쪽

    const up = (i.isDown('KeyW', 'ArrowUp') ? 1 : 0) - (i.isDown('KeyS', 'ArrowDown') ? 1 : 0);
    const side = (i.isDown('KeyD', 'ArrowRight') ? 1 : 0) - (i.isDown('KeyA', 'ArrowLeft') ? 1 : 0);
    let mx = this.forward.x * up + this.right.x * side;
    let mz = this.forward.z * up + this.right.z * side;
    const len = Math.hypot(mx, mz);
    if (len > 1e-6) { mx /= len; mz /= len; } // 대각선도 같은 속도
    const t = this.touchActive ? this.touch : null;
    if (t && len <= 1e-6 && (t.move.x !== 0 || t.move.y !== 0)) {
      // 왼쪽 조이스틱: WASD 와 같은 화면 기준 변환. 크기(0~1)는 아날로그로 유지 (Player 가 1 로 제한)
      mx = this.forward.x * t.move.y + this.right.x * t.move.x;
      mz = this.forward.z * t.move.y + this.right.z * t.move.x;
    }
    cmd.moveX = mx;
    cmd.moveZ = mz;

    if (t && origin) {
      // 오른쪽 조이스틱: 화면 기준 방향 → 월드 방향. 손을 떼도 마지막 방향 유지
      if (t.aim.active) {
        // 화면에서 민 방향 그대로 조준되도록: 플레이어의 화면 위치에서 그 방향으로 조금 떨어진 점을
        // 총구 높이 평면에 다시 투영해 월드 방향을 얻는다 (카메라 기울기로 인한 각도 왜곡 없음)
        this.screenPos.set(origin.x, WEAPON_CONFIG.muzzleOffset.y, origin.z).project(camera);
        const aspect = (camera as THREE.PerspectiveCamera).aspect || 1;
        this.ndc.set(this.screenPos.x + (t.aim.x * 0.25) / aspect, this.screenPos.y + t.aim.y * 0.25);
        this.raycaster.setFromCamera(this.ndc, camera);
        if (this.raycaster.ray.intersectPlane(this.aimPlane, this.screenPos)) {
          const dx = this.screenPos.x - origin.x;
          const dz = this.screenPos.z - origin.z;
          const l = Math.hypot(dx, dz);
          if (l > 1e-4) this.touchAim.set(dx / l, 0, dz / l);
        }
      } else if (!t.hasAimed && Math.hypot(mx, mz) > 0.05) {
        // 아직 한 번도 조준하지 않았다면 이동 방향을 바라봄
        this.touchAim.set(mx, 0, mz).normalize();
      }
      const d = TOUCH_AIM_DISTANCE;
      cmd.aimPoint.set(origin.x + this.touchAim.x * d, WEAPON_CONFIG.muzzleOffset.y, origin.z + this.touchAim.z * d);
      cmd.hasAim = true;
      this.groundPoint.set(cmd.aimPoint.x, 0, cmd.aimPoint.z);
      this.fire = t.aim.fire || i.leftButton;
      return cmd;
    }

    this.ndc.set(i.mouseNdc.x, i.mouseNdc.y);
    this.raycaster.setFromCamera(this.ndc, camera);
    cmd.hasAim = this.raycaster.ray.intersectPlane(this.aimPlane, cmd.aimPoint) !== null;
    this.raycaster.ray.intersectPlane(this.groundPlane, this.groundPoint);

    this.fire = i.leftButton;
    return cmd;
  }
}
