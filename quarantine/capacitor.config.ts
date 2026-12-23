import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Android 앱 포장 설정 (Capacitor).
 * 웹 빌드(dist/)를 그대로 앱 안에 넣어 오프라인으로 실행한다. 게임 코드는 웹과 같다.
 */
const config: CapacitorConfig = {
  appId: 'io.quarantine.game',
  appName: 'QUARANTINE',
  webDir: 'dist',
  backgroundColor: '#121314',
  android: {
    // 앱 안에서는 디버깅 도구 연결을 막는다 (디버그 빌드는 Capacitor 가 자동으로 허용)
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    // 상태 표시줄 · 내비게이션 바 숨김 = 전체 화면. 가장자리 안전 영역은 CSS env() 로 기존처럼 처리
    SystemBars: { hidden: true, style: 'DARK', insetsHandling: 'css' },
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: '#121314',
      androidScaleType: 'CENTER_INSIDE',
      showSpinner: false,
    },
  },
};

export default config;
