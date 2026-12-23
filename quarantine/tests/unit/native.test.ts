import { afterEach, describe, expect, it } from 'vitest';
import { haptic, resetHaptics, setHapticSink, setHapticsEnabled, setWebHaptics, HapticKind } from '../../src/core/Haptics';
import { backAction, isNativeApp } from '../../src/native/NativeApp';

describe('Android 앱 연결', () => {
  afterEach(() => { setHapticSink(null); setHapticsEnabled(true); setWebHaptics(false); resetHaptics(); });

  it('뒤로 가기: 플레이 중 일시정지, 시작 화면 종료, 나머지는 무시', () => {
    expect(backAction('playing')).toBe('pause');
    expect(backAction('start')).toBe('exit');
    expect(backAction('error')).toBe('exit');
    for (const s of ['paused', 'levelup', 'gameover']) expect(backAction(s)).toBe('none');
  });

  it('웹(테스트 환경)은 앱이 아님', () => { expect(isNativeApp()).toBe(false); });

  it('진동: 연결된 출력으로 전달, 같은 종류는 최소 간격 안에서 한 번만', () => {
    const got: HapticKind[] = [];
    setHapticSink((k) => got.push(k));
    expect(haptic('hurt', 1000)).toBe(true);
    expect(haptic('hurt', 1100)).toBe(false);
    expect(haptic('explosion', 1100)).toBe(true);
    expect(haptic('hurt', 1200)).toBe(true);
    expect(got).toEqual(['hurt', 'explosion', 'hurt']);
  });

  it('진동 설정을 끄면 보내지 않음, 출력이 없고 웹 진동도 꺼져 있으면 보내지 않음', () => {
    const got: HapticKind[] = [];
    setHapticSink((k) => got.push(k));
    setHapticsEnabled(false);
    expect(haptic('boss', 0)).toBe(false);
    setHapticsEnabled(true);
    setHapticSink(null);
    expect(haptic('boss', 5000)).toBe(false);
    expect(got).toEqual([]);
  });

  it('출력에서 오류가 나도 게임은 계속', () => {
    setHapticSink(() => { throw new Error('no vibrator'); });
    expect(() => haptic('death', 0)).not.toThrow();
  });
});
