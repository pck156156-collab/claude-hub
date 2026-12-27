/**
 * 배낭 착용값 (Higgsfield 배낭 모델 5종). OutfitRenderer.fitPack 이 이 값으로 등에 메운다.
 *
 * 모델 원본 방향 (pack.html 로 4방향 확인, 5종 모두 같음): 등판 · 어깨끈 = 모델 -Z, 바깥 주머니 = 모델 +Z, 위 = +Y.
 * 주인공은 몸 공간 +Z 를 바라보고 등은 -Z → 등판(-Z)이 몸(+Z)을 향하도록 Y 축 180° 돌림.
 *
 * 크기: 비율을 지키는 균일 스케일. height(실제 높이, m)로 정하고, 어깨 너비 대비 maxWidth 를 넘으면 그만큼 줄인다.
 * 위치: 가방 중심이 아니라 등판 접촉면(등 쪽 정점 85% 지점)을 몸(또는 조끼) 등 표면에 맞춘다.
 *   top        가방 윗면 높이 = 목 뼈 높이 + top (m, 음수면 목 아래)
 *   backContact 등 표면과 등판 사이 거리 (m, 음수면 그만큼 파묻힘 → 자세가 바뀌어도 틈이 안 보이게 살짝)
 *   offset     추가 보정 (몸 공간 x · y · z, m)
 */
export interface BackpackFit {
  modelId: string;
  /** 모델 회전 (라디안, XYZ) */
  rotation: [number, number, number];
  /** 가방 전체 높이 (m) — 균일 스케일의 기준 */
  height: number;
  /** 어깨 너비(몸통 상자 너비) 대비 최대 가방 너비 */
  maxWidth: number;
  top: number;
  backContact: number;
  offset: [number, number, number];
  /** 어깨끈 색 (몸 표면을 따라가는 띠: 등 위쪽 → 어깨 → 가슴). 없으면 끈 없음 */
  strap?: { color: number; width: number; frontDrop: number };
}

const BACK = Math.PI;

export const BACKPACK_FITS: Record<string, BackpackFit> = {
  // 낡은 배낭: 작은 데이팩, 어깨 바로 아래부터 등 가운데까지
  pack_old: { modelId: 'pack_old', rotation: [0.04, BACK, 0], height: 0.42, maxWidth: 0.7, top: -0.05, backContact: -0.014, offset: [0, 0, 0], strap: { color: 0x1d1b18, width: 0.05, frontDrop: 0.2 } },
  // 등산 배낭: 몸통보다 조금 긴 배낭 (밑에 침낭) — 위가 어깨 위로 조금 올라옴
  pack_hiking: { modelId: 'pack_hiking', rotation: [0.05, BACK, 0], height: 0.6, maxWidth: 0.72, top: 0.03, backContact: -0.016, offset: [0, 0, 0], strap: { color: 0x15181c, width: 0.06, frontDrop: 0.24 } },
  // 군용 배낭: 폭 · 두께가 있는 중형
  pack_mil: { modelId: 'pack_mil', rotation: [0.04, BACK, 0], height: 0.47, maxWidth: 0.74, top: -0.03, backContact: -0.016, offset: [0, 0, 0], strap: { color: 0x2c2f22, width: 0.06, frontDrop: 0.24 } },
  // 무전 배낭: 안테나 포함 높이, 무전기 몸체는 어깨 아래
  pack_radio: { modelId: 'pack_radio', rotation: [0.03, BACK, 0], height: 0.58, maxWidth: 0.7, top: 0.09, backContact: -0.014, offset: [0, 0, 0], strap: { color: 0x17181a, width: 0.06, frontDrop: 0.24 } },
  // 산소 공급 장치: 산소통 2개 + 등판 (모델 등판이 +Z 라 돌리지 않음), 위 밸브가 어깨 높이
  pack_qrf: { modelId: 'pack_qrf', rotation: [0.04, 0, 0], height: 0.6, maxWidth: 0.7, top: 0.04, backContact: -0.02, offset: [0, 0, 0], strap: { color: 0x1c1d1f, width: 0.06, frontDrop: 0.24 } },
};
