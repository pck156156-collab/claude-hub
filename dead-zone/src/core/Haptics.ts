/**
 * 진동(햅틱) 신호. 게임은 종류만 알리고, 실제 진동은 연결된 출력이 한다.
 * - Android 앱: NativeApp 이 @capacitor/haptics 를 출력으로 연결
 * - 휴대폰 웹브라우저: navigator.vibrate (지원하는 브라우저만, 터치 조작일 때만)
 * 같은 종류가 짧은 시간에 몰리면 한 번만 울린다 (연속 피격 · 연쇄 폭발에 손이 계속 떨리지 않게).
 */
export type HapticKind = 'hurt' | 'explosion' | 'levelup' | 'boss' | 'death';

/** 종류별 최소 간격 (ms) */
const MIN_GAP: Record<HapticKind, number> = { hurt: 180, explosion: 250, levelup: 400, boss: 1000, death: 1000 };
/** 웹 진동 패턴 (ms) */
const WEB_PATTERN: Record<HapticKind, number | number[]> = { hurt: 35, explosion: 70, levelup: [20, 60, 20], boss: [60, 80, 60], death: 220 };

export type HapticSink = (kind: HapticKind) => void;

let sink: HapticSink | null = null;
let enabled = true;
let webAllowed = false;
const last: Partial<Record<HapticKind, number>> = {};

/** 앱 진동 출력 연결 (null = 해제 → 웹 진동으로) */
export function setHapticSink(fn: HapticSink | null): void { sink = fn; }
/** 설정의 진동 켬/끔 */
export function setHapticsEnabled(on: boolean): void { enabled = on; }
/** 웹 진동 허용 (터치 조작일 때만 켬. PC 에서는 의미 없음) */
export function setWebHaptics(on: boolean): void { webAllowed = on; }

/** 진동 요청. 실제로 신호를 보냈으면 true */
export function haptic(kind: HapticKind, now = performance.now()): boolean {
  if (!enabled) return false;
  const prev = last[kind];
  if (prev !== undefined && now - prev < MIN_GAP[kind]) return false;
  try {
    if (sink) sink(kind);
    else if (webAllowed && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(WEB_PATTERN[kind]);
    else return false;
  } catch {
    return false; // 진동 실패는 게임에 영향 없음
  }
  last[kind] = now;
  return true;
}

/** 테스트용: 간격 기록 초기화 */
export function resetHaptics(): void { for (const k of Object.keys(last) as HapticKind[]) delete last[k]; }
