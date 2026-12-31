import './style.css';
import './ui-game.css';
import './ui-v4.css';
import { UI4 } from './ui/uiflags';
import './ui/i18n-en';
import { applyStatic, L } from './ui/i18n';
import WebGL from 'three/examples/jsm/capabilities/WebGL.js';
import { Game } from './core/Game';
import { initNativeApp, isNativeApp } from './native/NativeApp';

function showFatal(text: string): void {
  const screen = document.getElementById('screen-error');
  const msg = document.getElementById('error-text');
  document.getElementById('screen-start')?.setAttribute('hidden', '');
  if (screen && msg) {
    msg.textContent = text;
    screen.hidden = false;
  }
}

// ?ui=old : UI 개선 전 모습 (아이콘 · 탄약 강조 · 조이스틱 눈금 없음)
if (/[?&]ui=old\b/.test(location.search)) document.body.classList.add('ui-old');
// ?ui4=old : 비주얼 개편 4단계 UI 전 모습
if (UI4 && !document.body.classList.contains('ui-old')) document.body.classList.add('u4');

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

// iOS Safari: 두 손가락 확대(제스처) · 길게 눌러 확대경 · 두 번 탭 확대가 게임 조작을 가로채지 않게
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

applyStatic();
for (const el of document.querySelectorAll<HTMLElement>('[data-version]')) el.textContent = `v${__APP_VERSION__}`;

// PWA: 배포 빌드에서만 서비스 워커 등록 (오프라인 실행 · 홈 화면 설치). 단일 HTML 빌드 · 파일 직접 열기 · 개발 서버는 제외
// Android 앱은 파일이 앱 안에 들어 있으므로 서비스 워커가 필요 없다
if (import.meta.env.PROD && !isNativeApp() && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol) && document.querySelector('link[rel="manifest"]')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('서비스 워커 등록 실패 (온라인 실행에는 영향 없음):', err));
  });
}

if (!WebGL.isWebGL2Available()) {
  showFatal(L('이 브라우저 또는 그래픽 드라이버가 WebGL2 를 지원하지 않습니다. 최신 Chrome · Edge · Firefox 에서 실행하거나 하드웨어 가속을 켜 주세요.', 'This browser or graphics driver does not support WebGL2. Try the latest Chrome, Edge or Firefox, or turn on hardware acceleration.'));
} else {
  try {
    const game = new Game(canvas);
    game.start();
    initNativeApp(game);
    // 테스트 · 디버그용 접근
    (window as unknown as { __game: Game }).__game = game;
    if (import.meta.hot) import.meta.hot.dispose(() => game.dispose());
  } catch (err) {
    console.error(err);
    showFatal(L(`게임을 초기화하지 못했습니다: ${(err as Error).message}`, `Failed to start the game: ${(err as Error).message}`));
  }
}
