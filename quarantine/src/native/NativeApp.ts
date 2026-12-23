import { L } from '../ui/i18n';
/**
 * Android 앱(Capacitor)에서만 동작하는 부분. 웹브라우저에서는 아무것도 하지 않는다.
 * - 뒤로 가기 버튼: 플레이 중 → 일시정지, 시작 화면 → 앱 종료, 그 밖의 화면 → 무시 (실수로 판을 잃지 않게)
 * - 앱이 백그라운드로 가면 일시정지 (웹의 탭 숨김 처리와 같은 동작을 한 번 더 보장)
 * - 진동: 피격 · 폭발 · 레벨 업 · 보스 등장 · 사망
 * 화면 꺼짐 방지는 Android 쪽(MainActivity)에서 처리한다.
 */
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { HapticKind, setHapticSink } from '../core/Haptics';

/** Android · iOS 앱 안에서 실행 중인지 */
export function isNativeApp(): boolean {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}

export type BackAction = 'pause' | 'exit' | 'none';

/** 뒤로 가기 버튼을 눌렀을 때 할 일 (게임 상태별) */
export function backAction(state: string): BackAction {
  if (state === 'playing') return 'pause';
  if (state === 'start' || state === 'error') return 'exit';
  return 'none'; // 일시정지 · 레벨 업 선택 · 게임 오버 화면은 화면 안의 버튼으로
}

/** 진동 종류 → 네이티브 진동 */
export function nativeHaptic(kind: HapticKind): void {
  const run = (p: Promise<void>) => { p.catch(() => { /* 진동 미지원 기기 */ }); };
  switch (kind) {
    case 'hurt': run(Haptics.impact({ style: ImpactStyle.Medium })); break;
    case 'explosion': run(Haptics.impact({ style: ImpactStyle.Heavy })); break;
    case 'levelup': run(Haptics.notification({ type: NotificationType.Success })); break;
    case 'boss': run(Haptics.notification({ type: NotificationType.Warning })); break;
    case 'death': run(Haptics.vibrate({ duration: 300 })); break;
  }
}

interface GameLike {
  state: string;
  pause(reason: string): void;
}

/** 앱 기능 연결. 웹에서는 즉시 false */
export function initNativeApp(game: GameLike): boolean {
  if (!isNativeApp()) return false;
  document.documentElement.classList.add('native-app');
  setHapticSink(nativeHaptic);
  void App.addListener('pause', () => game.pause(L('앱이 백그라운드로 전환되어 일시정지했습니다.', 'Paused because the app went to the background.')));
  void App.addListener('backButton', () => {
    const a = backAction(game.state);
    if (a === 'pause') game.pause(L('일시정지했습니다.', 'Game paused.'));
    else if (a === 'exit') void App.exitApp();
  });
  return true;
}
