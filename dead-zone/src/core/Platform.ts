/**
 * 플랫폼(조작 방식) 판별.
 *
 * User-Agent 문자열만으로 판단하지 않고, 브라우저가 알려 주는 입력 장치 특성으로 판단한다.
 * - 주 포인터가 거친(coarse) 터치이고, 정밀 포인터(마우스 · 트랙패드)가 하나도 없으면 → 터치 조작
 * - 터치스크린이 있어도 마우스 · 트랙패드(any-pointer: fine) 가 있으면 → 키보드 · 마우스 조작
 *   (터치 노트북 · 키보드 달린 태블릿은 PC 조작을 유지)
 * - 판단이 애매하면 화면 크기(짧은 변 ≤ 900px)로 보조 판단
 *
 * 사용자가 설정에서 '터치' / '키보드·마우스' 를 직접 고를 수 있고,
 * 주소 뒤에 ?input=touch / ?input=mouse 를 붙여 강제할 수도 있다 (테스트 · 문제 해결용).
 */
export type ControlMode = 'auto' | 'touch' | 'mouse';

export const CONTROL_MODES: Record<ControlMode, string> = { auto: '자동', touch: '터치', mouse: '키보드·마우스' };

function media(q: string): boolean {
  try {
    return window.matchMedia?.(q).matches ?? false;
  } catch {
    return false;
  }
}

/** 기기 특성만으로 판단한 터치 기기 여부 */
export function detectTouchDevice(): boolean {
  const touchPoints = (navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
  if (!touchPoints) return false;
  const coarse = media('(pointer: coarse)');
  const anyFine = media('(any-pointer: fine)');
  const anyHover = media('(any-hover: hover)');
  if (coarse && !anyFine) return true; // 휴대폰 · 태블릿
  if (anyFine || anyHover) return false; // 터치 노트북 등 마우스가 있는 기기
  return Math.min(screen.width, screen.height) <= 900;
}

/** 주소창 강제 값 (?input=touch | mouse) */
function urlOverride(): ControlMode | null {
  try {
    const v = new URLSearchParams(location.search).get('input');
    if (v === 'touch') return 'touch';
    if (v === 'mouse' || v === 'pc') return 'mouse';
  } catch { /* file:// 등 */ }
  return null;
}

/** 실제로 터치 조작을 쓸지 */
export function resolveTouch(mode: ControlMode): boolean {
  const forced = urlOverride();
  const m = forced ?? mode;
  if (m === 'touch') return true;
  if (m === 'mouse') return false;
  return detectTouchDevice();
}

/** 세로 화면인지 (모바일 회전 안내용) */
export function isPortrait(): boolean {
  return window.innerHeight > window.innerWidth;
}

/**
 * 가로 화면 고정 시도. 지원하지 않는 브라우저(iPhone Safari 등)에서는 조용히 실패한다.
 * Android Chrome 은 전체 화면일 때만 방향 고정을 허용하므로 전체 화면을 먼저 요청한다.
 * 반드시 사용자 입력(탭) 처리 중에 호출해야 한다.
 */
export async function tryLockLandscape(): Promise<boolean> {
  try {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    }
  } catch { /* 전체 화면 불가 → 방향 고정만 시도 */ }
  try {
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    if (o?.lock) {
      await o.lock('landscape');
      return true;
    }
  } catch { /* 지원 안 함 → 회전 안내 화면으로 대체 */ }
  return false;
}
