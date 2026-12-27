/**
 * 4차 에셋: 전술 보급품 아이콘 5종 · 업적 훈장 6종 · 잠금 아이콘.
 * 이 프로젝트에서 직접 그린 SVG (외부 에셋 아님). 이미지 파일 없이 HTML 안에 바로 넣음 → 추가 다운로드 · 텍스처 없음.
 * 전술 아이콘은 currentColor 로 그려서 버튼 색(--tac)을 그대로 따른다.
 */
import type { TacticalId } from '../meta/Tactical';

const svg = (body: string, cls: string): string =>
  `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const TAC: Record<TacticalId, string> = {
  // 삼각대 위 포탑 (몸통 + 총열 + 방패판)
  sentry: '<path d="M14 21h16v9H14z"/><path d="M30 25h12" stroke-width="3.4"/><path d="M12 18v15"/><path d="M22 30v4M22 34l-9 9M22 34l9 9M22 34v9"/>',
  // 비스듬한 로켓 + 날개 + 불꽃
  rpg: '<path d="M33 9l6 0 0 6-15 15-6-6z"/><path d="M18 24l-4 1-3 4 5 1M24 30l-1 4-4 3-1-5"/><path d="M13 35l-6 6" stroke-width="3.6"/><circle cx="34" cy="14" r="1.6" fill="currentColor"/>',
  // 수류탄 몸통 + 안전핀 + 번개
  emp: '<path d="M18 13h12v5H18z"/><path d="M30 15c4 0 6 2 6 5"/><circle cx="37" cy="22" r="2.5"/><path d="M14 22a10 10 0 0 1 20 0v12a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8z"/><path d="M26 24l-5 8h6l-5 8" stroke-width="2.6"/>',
  // 구급 상자 + 십자
  medkit: '<rect x="7" y="15" width="34" height="25" rx="4"/><path d="M18 15v-4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4"/><path d="M24 21v13M17.5 27.5h13" stroke-width="4"/>',
  // 방패 + 안쪽 육각 격자
  shield: '<path d="M24 5l16 6v11c0 10-7 18-16 21C15 40 8 32 8 22V11z"/><path d="M24 15l6 3.5v7L24 29l-6-3.5v-7z" stroke-width="2.4"/>',
  // 바닥 장치 + 퍼지는 신호
  decoy: '<path d="M19 42h10l-2-14h-6z"/><circle cx="24" cy="23" r="4" fill="currentColor"/><path d="M15.5 14.5a12 12 0 0 1 17 0M11 10a18 18 0 0 1 26 0" stroke-width="2.6"/><path d="M15.5 31.5a12 12 0 0 1-1.5-2M32.5 31.5a12 12 0 0 0 1.5-2" stroke-width="2.6"/>',
  // 불꽃
  // 위에서 본 쿼드콥터: 몸통 + 팔 4개 + 프로펠러 원 4개
  drone: '<rect x="19" y="19" width="10" height="10" rx="2.5"/><path d="M19 19l-6-6M29 19l6-6M19 29l-6 6M29 29l6 6"/><circle cx="12" cy="12" r="5.5" stroke-width="2.4"/><circle cx="36" cy="12" r="5.5" stroke-width="2.4"/><circle cx="12" cy="36" r="5.5" stroke-width="2.4"/><circle cx="36" cy="36" r="5.5" stroke-width="2.4"/><circle cx="24" cy="24" r="2" fill="currentColor"/>',
  // 휘어진 지뢰 몸통 + 다리 + 앞쪽 부채꼴
  claymore: '<path d="M12 22q12-6 24 0v8q-12-5-24 0z"/><path d="M16 28l-2 8M32 28l2 8"/><path d="M18 14l-4-5M24 13V7M30 14l4-5" stroke-width="2.4"/>',
  // 철판 3장 + 모래주머니
  barricade: '<path d="M8 12h10v20H8zM19 10h10v22H19zM30 12h10v20H30z"/><path d="M6 38q6-5 12 0q6-5 12 0q6-5 12 0"/>',
  // 주사기
  adrenaline: '<path d="M30 8l10 10M35 13l-17 17-6-6 17-17"/><path d="M15 27l-6 6M9 33l-3 3 6 6 3-3M20 22l4 4M24 18l4 4" stroke-width="2.4"/>',
  // 수류탄 + 연기 구름
  smoke: '<path d="M14 26h10v14H14z"/><path d="M16 22h6v4h-6z"/><path d="M26 20a6 6 0 0 1 10-4a6 6 0 0 1 6 8a5 5 0 0 1-4 8h-6"/><path d="M22 14a5 5 0 0 1 8-4" stroke-width="2.4"/>',
  // 노즐 + 연료통 + 불길
  flamer: '<path d="M6 30h18v6H6z"/><path d="M10 30v-6h8v6"/><path d="M24 32h6"/><path d="M30 33c4-3 8-2 12-6-1 5-3 6-1 10-4-1-6 1-11-1z" fill="currentColor" stroke-width="2"/>',
  // 조준점 + 떨어지는 포탄
  airstrike: '<circle cx="24" cy="32" r="9"/><path d="M24 20v5M24 39v5M12 32h5M31 32h5"/><path d="M34 4l-6 12M28 16l-3-1 2-4" stroke-width="2.6"/><circle cx="24" cy="32" r="2" fill="currentColor"/>',
  incendiary: '<path d="M24 5c2 7 11 11 11 22a11 11 0 0 1-22 0c0-6 3-9 5-12 1 4 3 5 4 5 0-6-1-10 2-15z"/><path d="M24 43a5 5 0 0 1-5-5c0-4 5-7 5-11 1 3 5 6 5 11a5 5 0 0 1-5 5z" fill="currentColor" stroke-width="2"/>',
};

/** 5차: Higgsfield 로 만든 컬러 아이콘 (src/assets/icons/tac_<id>.webp). 없으면 아래 SVG */
const TAC_IMG = Object.fromEntries(Object.entries(import.meta.glob('../assets/icons/tac_*.webp', { query: '?url', import: 'default', eager: true }) as Record<string, string>)
  .map(([k, v]) => [k.replace(/^.*tac_|\.webp$/g, ''), v])) as Partial<Record<TacticalId, string>>;
/** ?icons=old 면 예전 선 아이콘 */
const OLD_ICONS = typeof location !== 'undefined' && /[?&]icons=old\b/.test(location.search);

/** 전술 보급품 아이콘 (컬러 그림, 없으면 currentColor SVG) */
export function tacticalIcon(id: TacticalId): string {
  const u = OLD_ICONS ? undefined : TAC_IMG[id];
  return u ? `<img class="ico tac-ico tac-img" src="${u}" alt="" draggable="false">` : svg(TAC[id], 'ico tac-ico');
}

/** 훈장 안쪽 그림 (어두운 색) */
const GLYPH: Record<string, string> = {
  first_blood: '<path d="M24 13c4 6 7 9 7 13a7 7 0 0 1-14 0c0-4 3-7 7-13z" fill="#5a0b10" stroke="none"/>',
  boss_hunter: '<circle cx="24" cy="25" r="7"/><path d="M24 14v5M24 31v5M13 25h5M30 25h5"/><circle cx="24" cy="25" r="1.6" fill="currentColor"/>',
  untouchable: '<path d="M24 14l8 3v6c0 5-3.5 9-8 10.5-4.5-1.5-8-5.5-8-10.5v-6z"/><path d="M20.5 24l2.5 2.5 4.5-5"/>',
  speed_killer: '<path d="M26 13l-8 13h6l-2 11 8-14h-6z" fill="currentColor" stroke-width="1.6"/>',
  hardcore_slayer: '<path d="M16 24a8 8 0 0 1 16 0v3l-2 2v4H18v-4l-2-2z"/><circle cx="20.5" cy="25" r="1.8" fill="currentColor"/><circle cx="27.5" cy="25" r="1.8" fill="currentColor"/><path d="M22 33v-2M26 33v-2" stroke-width="2"/>',
  phase_breaker: '<circle cx="24" cy="25" r="9"/><path d="M25 16l-3 6 4 2-3 6 2 4" stroke-width="2.4"/>',
};
/** 훈장 바탕 색 (금속 · 리본) */
const TONE: Record<string, [string, string, string]> = {
  first_blood: ['#d8483f', '#ffd9a0', '#c2802c'],
  boss_hunter: ['#5f7bd6', '#ffe08a', '#c79a2c'],
  untouchable: ['#4fb3c9', '#e9f2f7', '#9fb3c0'],
  speed_killer: ['#e8b22e', '#fff1b0', '#c99a1e'],
  hardcore_slayer: ['#46464f', '#d9d2c4', '#8c8478'],
  phase_breaker: ['#e0662e', '#ffd2a8', '#c46a2c'],
};

/** 업적 훈장 (리본 + 둥근 메달 + 그림). 잠긴 업적은 회색 자물쇠 */
export function medalIcon(id: string, unlocked: boolean): string {
  if (!unlocked) {
    return svg('<rect x="13" y="22" width="22" height="18" rx="3" fill="#3a3d44"/><path d="M17 22v-5a7 7 0 0 1 14 0v5" stroke="#6b707a"/><circle cx="24" cy="30" r="2.5" fill="#6b707a" stroke="none"/><path d="M24 32v3" stroke="#6b707a" stroke-width="2.4"/>', 'ico medal-ico locked');
  }
  const [ribbon, face, rim] = TONE[id] ?? TONE.first_blood;
  const body =
    `<path d="M15 3h7l4 12-6 3z" fill="${ribbon}" stroke="none"/><path d="M33 3h-7l-4 12 6 3z" fill="${ribbon}" stroke="none" opacity="0.8"/>` +
    `<circle cx="24" cy="29" r="16" fill="${rim}" stroke="none"/><circle cx="24" cy="29" r="13" fill="${face}" stroke="none"/>` +
    `<g transform="translate(0 4)" stroke="#2a2016" color="#2a2016">${GLYPH[id] ?? ''}</g>`;
  return svg(body, 'ico medal-ico');
}
