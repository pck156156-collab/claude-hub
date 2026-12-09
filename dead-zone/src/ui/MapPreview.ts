import { CollisionWorld } from '../world/Collision';
import type { MapDef } from '../world/maps/MapDefs';

/**
 * 메뉴 카드용 맵 미리보기: 실제 맵의 충돌 배치(건물 · 컨테이너 · 차량 · 기둥)를 위에서 내려다본 그림.
 * 이미지 파일 없이 그 맵을 실제로 만든 결과(충돌 데이터)로 그린다. 높을수록 밝게.
 * 화면 방향은 게임 카메라와 같게 45° 돌려 그린다 (게임 화면에서 위쪽 = 미리보기 위쪽).
 */
export function drawMapPreview(canvas: HTMLCanvasElement, def: MapDef, collision: CollisionWorld, sites: { x: number; z: number }[]): void {
  const S = canvas.width;
  const g = canvas.getContext('2d');
  if (!g) return;
  const half = def.size / 2;
  g.fillStyle = def.preview.ground;
  g.fillRect(0, 0, S, S);
  g.save();
  g.translate(S / 2, S / 2);
  // 카메라는 +x · +z 쪽에서 원점을 본다 → 화면 위 = (-x, -z) 방향
  g.rotate(Math.PI / 4 + Math.PI);
  const k = (S * 0.68) / half;
  g.scale(k, k);
  // 경계
  g.strokeStyle = 'rgba(255,255,255,0.25)';
  g.lineWidth = 0.6;
  g.strokeRect(-half, -half, half * 2, half * 2);
  for (const c of collision.colliders) {
    const h = Math.min(1, c.height / 12);
    g.fillStyle = shade(def.preview.block, 0.45 + h * 0.6);
    if (c.kind === 'circle') {
      g.beginPath();
      g.arc(c.x, c.z, Math.max(0.35, c.r), 0, Math.PI * 2);
      g.fill();
    } else {
      g.save();
      g.translate(c.x, c.z);
      g.rotate(-c.rot);
      g.fillRect(-c.hx, -c.hz, c.hx * 2, c.hz * 2);
      g.restore();
    }
  }
  // 환경 이벤트 지점
  g.fillStyle = def.preview.accent;
  for (const s of sites) {
    g.beginPath();
    g.arc(s.x, s.z, 1.4, 0, Math.PI * 2);
    g.fill();
  }
  // 시작 위치
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(def.spawn[0], def.spawn[1], 1.8, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * k));
  const gg = Math.min(255, Math.round(((n >> 8) & 255) * k));
  const b = Math.min(255, Math.round((n & 255) * k));
  return `rgb(${r},${gg},${b})`;
}
