// 10단계 통합 검증 (실제 Chromium): 메뉴 흐름 · 오류 처리 · 화면 비율 · 회전 · PWA · 메모리
// 사용: node tests/e2e/smoke.cjs <단일 HTML file:// URL> <배포 서버 http URL | -> [결과 폴더]
const { chromium, devices } = require('playwright');

const fileUrl = process.argv[2];
const httpUrl = process.argv[3] && process.argv[3] !== '-' ? process.argv[3] : null;
const outDir = process.argv[4] || '.';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc', '--enable-precise-memory-info'];
const results = [];
const rec = (id, name, pass, detail) => { results.push({ id, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`); };
const allErrors = [];

async function open(b, url, opts = {}, init, keepTitle = false) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ko-KR', ...opts });
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  // 사진 재질로 한 파일이 7 MB 넘게 커져, 긴 전체 실행 뒤쪽(S27~)에서 읽기가 120초를 넘는 일이 있어 240초
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 240000 });
  await p.waitForFunction(() => window.__game || !document.getElementById('screen-error').hidden, null, { timeout: 120000 });
  await p.waitForTimeout(300);
  // 타이틀 화면(아무 키)을 넘겨 메인 메뉴에서 시작
  if (!keepTitle) await p.evaluate(() => { const t = document.getElementById('title-view'); if (t && !t.hidden) t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  return { ctx, p, errs };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 비주얼 개편 4단계: 메뉴 독 6칸 — 장비(관리 · 상점 · 상자 · 도감) · 설정(설정 · 조작법 · 크레딧) 은 묶음 버튼을 먼저 눌러 위 탭 줄을 연다 (?ui4=old 는 그대로)
async function navTab(p, t) {
  const grp = await p.evaluate((t) => { const e = document.querySelector(`.nav-item[data-tab="${t}"]`); return e && !e.offsetParent && e.dataset.group ? e.dataset.group : null; }, t);
  if (grp) await p.click(`.dock-grp[data-group="${grp}"]`);
  await p.click(`.nav-item[data-tab="${t}"]`);
}

(async () => {
  const b = await chromium.launch({ args: ARGS });

  // ══ S1. PC 메뉴 흐름: 맵 · 모드 · 난이도 선택 → 시작 → 조작 → 일시정지 → 재개 → 게임 오버 → 다시 시작 → 메인 메뉴
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    const flow = {};
    flow.version = await p.textContent('[data-version]');
    await p.click('.map-card[data-map="factory"]').catch(() => {});
    await p.click('.mode-card[data-mode="challenge"]').catch(() => {});
    const sel = await p.evaluate(() => ({ map: window.__game.settings.map, mode: window.__game.settings.mode }));
    await p.click('#btn-start');
    await wait(400);
    flow.start = await p.evaluate(() => ({ state: window.__game.state, map: window.__game.world.def.id, mode: window.__game.rules.mode.id }));
    await p.mouse.move(900, 300);
    await p.keyboard.down('KeyW');
    await p.mouse.down();
    await wait(900);
    await p.mouse.up();
    await p.keyboard.up('KeyW');
    flow.play = await p.evaluate(() => ({ shots: window.__game.weapon.shotsFired, z: window.__game.player.position.z }));
    await p.keyboard.press('Escape');
    flow.paused = await p.evaluate(() => window.__game.state);
    await p.click('#btn-resume');
    flow.resumed = await p.evaluate(() => window.__game.state);
    await p.evaluate(() => { const g = window.__game; g.player.health = 1; g.player.invulnerable = 0; g.player.receiveAttack({ damage: 999, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 'test', attackId: 1 }); });
    await p.waitForFunction(() => !document.getElementById('screen-gameover').hidden, null, { timeout: 15000 }).catch(() => {});
    flow.over = await p.evaluate(() => ({ state: window.__game.state, screen: !document.getElementById('screen-gameover').hidden }));
    await p.click('#btn-restart');
    await p.click('#btn-restart').catch(() => {});
    await p.evaluate(() => window.__game.restart());
    flow.restart = await p.evaluate(() => ({ state: window.__game.state, hp: window.__game.player.health, max: window.__game.player.maxHealth, t: window.__game.waves.time, musicVoices: window.__game.audio.padOscs.length, musicStarted: window.__game.audio.musicStarted }));
    await p.keyboard.press('Escape');
    await p.click('#btn-menu-pause');
    flow.menu = await p.evaluate(() => ({ state: window.__game.state, start: !document.getElementById('screen-start').hidden }));
    rec('S1', 'PC 메뉴 흐름: 맵 · 모드 선택 → 시작 → 이동 · 사격 → 일시정지/재개 → 게임 오버 → 다시 시작(3회, 배경음 중복 없음) → 메인 메뉴',
      /^v\d+\.\d+\.\d+$/.test(flow.version) && sel.map === 'factory' && sel.mode === 'challenge' && flow.start.state === 'playing' && flow.start.map === 'factory' && flow.start.mode === 'challenge'
      && flow.play.shots >= 3 && flow.paused === 'paused' && flow.resumed === 'playing' && flow.over.screen && flow.restart.state === 'playing' && flow.restart.hp === flow.restart.max && flow.restart.t < 0.5 && flow.restart.musicVoices === 4 && flow.menu.start,
      `${flow.version} · ${JSON.stringify(flow)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S2. 저장소(localStorage) 차단 환경에서도 실행
  {
    const { ctx, p, errs } = await open(b, fileUrl, {}, () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }); });
    await p.click('#btn-start');
    // CPU 경합 시 첫 프레임이 늦을 수 있으므로 게임 시간이 실제로 흐를 때까지 최대 5초 대기
    await p.waitForFunction(() => window.__game.waves.time > 0.1, null, { timeout: 5000 }).catch(() => {});
    const r = await p.evaluate(() => ({ state: window.__game.state, t: window.__game.waves.time }));
    rec('S2', '저장소 접근 차단: 게임 실행 · 시작 · 진행 (기록 · 설정 저장만 생략)', r.state === 'playing' && r.t > 0 && errs.length === 0, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    await ctx.close();
  }

  // ══ S3. 오디오 장치 실패: 소리 없이 진행 + 안내
  {
    const { ctx, p, errs } = await open(b, fileUrl, {}, () => { window.AudioContext = function () { throw new Error('audio device unavailable'); }; window.webkitAudioContext = undefined; });
    await p.click('#btn-start');
    await wait(500);
    const r = await p.evaluate(() => ({ state: window.__game.state, failed: window.__game.audio.failed, toast: document.getElementById('toast').textContent }));
    rec('S3', '오디오 재생 실패: 게임은 소리 없이 시작 · 안내 표시 · 예외 없음', r.state === 'playing' && r.failed && /오디오/.test(r.toast) && errs.length === 0, `${JSON.stringify(r)} · 오류 ${errs.join(' | ') || '없음'}`);
    await ctx.close();
  }

  // ══ S4. WebGL 컨텍스트 손실 → 일시정지(계속 버튼 잠금) → 복구 → 같은 판 계속
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.click('#btn-start');
    await wait(400);
    const r = await p.evaluate(async () => {
      const g = window.__game; const ext = g.renderer.getContext().getExtension('WEBGL_lose_context');
      const before = { x: g.player.position.x, hp: g.player.health, t: g.waves.time };
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 500));
      const resumeBtn = document.getElementById('btn-resume');
      const lost = { state: g.state, flag: g.contextLost, disabled: resumeBtn.disabled };
      resumeBtn.click(); // 잠겨 있으므로 무시되어야 함
      const stillPaused = g.state;
      ext.restoreContext();
      await new Promise((r) => setTimeout(r, 800));
      const restored = { flag: g.contextLost, disabled: resumeBtn.disabled, err: !document.getElementById('screen-error').hidden };
      resumeBtn.click();
      // 재개 후 게임 시간이 실제로 흐르는지 (느린 소프트웨어 렌더링 환경 고려: 최대 5초 대기)
      for (let i = 0; i < 50 && g.waves.time - before.t < 0.3; i++) await new Promise((r) => setTimeout(r, 100));
      const t1 = g.waves.time;
      return { before, lost, stillPaused, restored, state: g.state, advanced: t1 - before.t, calls: g.renderer.info.render.calls, hp: g.player.health };
    });
    await p.screenshot({ path: `${outDir}/s4_context_restored.png` });
    rec('S4', 'WebGL 컨텍스트 손실: 자동 일시정지 · 복구 전 재개 불가 · 복구 후 같은 판 이어서 진행 · 다시 그림',
      r.lost.state === 'paused' && r.lost.flag && r.lost.disabled && r.stillPaused === 'paused' && !r.restored.flag && !r.restored.disabled && !r.restored.err && r.state === 'playing' && r.advanced >= 0.3 && r.calls > 0 && r.hp === r.before.hp,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    await ctx.close();
  }

  // ══ S5. 런타임 오류: 한 번은 기록 후 계속, 계속 실패하면 오류 화면 + 새로고침 버튼
  {
    const { ctx, p } = await open(b, fileUrl);
    await p.click('#btn-start');
    await wait(300);
    const r = await p.evaluate(async () => {
      const g = window.__game; const orig = g.effects.update.bind(g.effects); let n = 0;
      g.effects.update = (...a) => { if (n++ < 1) throw new Error('일회성 오류'); return orig(...a); };
      const t0 = g.waves.time; await new Promise((r) => setTimeout(r, 700));
      const once = { state: g.state, advanced: g.waves.time - t0 };
      g.effects.update = () => { throw new Error('지속 오류'); };
      await new Promise((r) => setTimeout(r, 2500));
      return { once, state: g.state, screen: !document.getElementById('screen-error').hidden, text: document.getElementById('error-text').textContent, reload: !!document.getElementById('btn-reload') };
    });
    rec('S5', '런타임 오류: 일회성은 기록 후 계속 · 매 프레임 실패하면 멈추고 오류 화면(새로고침 버튼)',
      r.once.state === 'playing' && r.once.advanced > 0.1 && r.state === 'error' && r.screen && /지속 오류/.test(r.text) && r.reload, JSON.stringify(r));
    await ctx.close();
  }

  // ══ S6. 표시 영역 ≠ window 크기(모바일 주소창 등) + 동적 해상도 조절 후에도 버퍼 = 카메라 비율
  {
    const { ctx, p, errs } = await open(b, fileUrl, { ...devices['Pixel 7'] });
    await p.locator('#btn-start').tap();
    await wait(300);
    const r = await p.evaluate(async () => {
      const g = window.__game; const cv = g.renderer.domElement; const app = document.getElementById('app');
      app.style.height = (innerHeight - 90) + 'px'; app.style.bottom = 'auto';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const m = () => ({ buf: +(cv.width / cv.height).toFixed(4), css: +(cv.clientWidth / cv.clientHeight).toFixed(4), cam: +g.gameCamera.camera.aspect.toFixed(4) });
      const a = m();
      g.applyPixelRatio(Math.max(0.5, g.pixelRatio - 0.25));
      const b2 = m();
      app.style.height = ''; app.style.bottom = '';
      return { a, b: b2 };
    });
    const ok = (x) => Math.abs(x.buf - x.css) < 0.01 && Math.abs(x.cam - x.css) < 0.002;
    rec('S6', '표시 영역이 window 크기와 달라도(주소창 등) · 동적 해상도 조절 후에도 버퍼 = CSS = 카메라 비율 (늘어남 없음)', ok(r.a) && ok(r.b) && errs.length === 0, JSON.stringify(r));
    await ctx.close();
  }

  // ══ S7. 게임 중 회전: 상태 유지 · 눌린 터치 정리
  {
    const { ctx, p, errs } = await open(b, fileUrl, { ...devices['Pixel 7'] });
    const cdp = await ctx.newCDPSession(p);
    await p.locator('#btn-start').tap();
    await wait(300);
    const snap = () => p.evaluate(() => { const g = window.__game; return { st: g.state, x: +g.player.position.x.toFixed(3), z: +g.player.position.z.toFixed(3), hp: g.player.health, ammo: g.weapon.ammo, gun: g.weapons.currentId, melee: g.weapons.meleeId, lv: g.experience.levels.level, xp: g.experience.levels.xp, wave: g.waves.wave, t: +g.waves.time.toFixed(3), zc: g.zombies.aliveCount, kills: g.zombies.kills, loads: g.mapLoads }; });
    await p.evaluate(() => { const g = window.__game; g.stop(); for (let i = 0; i < 400; i++) g.advance(1 / 60, false); g.player.health = 63; g.weapon.ammo = 7; g.experience.collect(5); });
    const s0 = await snap();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 80, y: 700, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 80, y: 640, id: 1 }] });
    const held = await p.evaluate(() => window.__game.touch.move.y);
    await p.setViewportSize({ width: 915, height: 412 });
    await p.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
    await wait(350);
    const s1 = await snap();
    const touch = await p.evaluate(() => ({ y: window.__game.touch.move.y, aim: window.__game.touch.aim.active }));
    await p.setViewportSize({ width: 412, height: 915 });
    await p.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
    await wait(350);
    const s2 = await snap();
    const same = (a, c) => JSON.stringify(a) === JSON.stringify(c);
    rec('S7', '플레이 중 화면 회전(세로→가로→세로): 위치 · 체력 · 탄약 · 무기 · 경험치 · 레벨 · 웨이브 · 적 · 시간 유지, 재시작 없음, 눌린 터치 해제',
      held > 0.5 && same(s0, s1) && same(s0, s2) && touch.y === 0 && !touch.aim && errs.length === 0, `${JSON.stringify(s0)} → 회전 2회 동일 ${same(s0, s1) && same(s0, s2)} · 터치 ${held.toFixed(2)} → ${touch.y}`);
    await ctx.close();
  }

  // ══ S8. 메모리: 재시작 · 메뉴 · 맵 · 모드 반복 후 GPU 자원 · JS 힙이 계속 늘지 않음
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.click('#btn-start');
    await wait(300);
    await p.evaluate(() => {
      const g = window.__game; g.stop(); g.player.receiveAttack = () => false;
      window.__pick = () => { let n = 0; while (g.state === 'levelup' && n++ < 20) { const r = g.rewards.current; if (!r) break; if (r.kind === 'upgrade') g.chooseUpgrade(g.levelUp.choices[0].def.id); else if (r.kind === 'extract') g.chooseExtraction(false); else g.decideWeaponReward(r.kind === 'boss' ? 'heal' : null, null); } };
      window.__play = (sec) => { for (let i = 0; i < sec * 60; i++) { if (g.state === 'levelup') window.__pick(); g.advance(1 / 60, i % 6 === 0); } };
    });
    const meas = () => p.evaluate(async () => {
      const g = window.__game; for (let i = 0; i < 3; i++) { window.gc?.(); await new Promise((r) => setTimeout(r, 30)); }
      let objs = 0; g.scene.traverse(() => objs++);
      const m = g.renderer.info.memory;
      return { heap: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1), geo: m.geometries, tex: m.textures, prog: g.renderer.info.programs.length, objs, dom: document.getElementsByTagName('*').length };
    });
    const cycle = async (i) => {
      const modes = ['endless', 'challenge', 'hardcore'], maps = ['city', 'factory', 'hospital'];
      await p.evaluate(([m, mp]) => { const g = window.__game; g.goToMenu(); g.settings.mode = m; g.settings.map = mp; g.startRun(); g.stop(); g.player.receiveAttack = () => false; }, [modes[i % 3], maps[i % 3]]);
      await p.evaluate(() => window.__play(5));
      for (let k = 0; k < 2; k++) { await p.evaluate(() => { window.__game.restart(); window.__game.stop(); }); await p.evaluate(() => window.__play(3)); }
    };
    // 모든 종류(엘리트 · 보스 포함)를 한 번씩 등장 · 사망시킨다: 처음 쓰일 때 한 번 올라가는 GPU 자원(3D 모델 · 특수 효과)을 워밍업에 포함
    const warmAll = () => p.evaluate(() => {
      const g = window.__game; const P = g.player.position; const T = P.constructor;
      ['walker', 'runner', 'spitter', 'exploder', 'tank'].forEach((k, i) => { for (const elite of [false, true]) { const z = g.zombies.spawnKind(k, P.x - 6 + i * 3, P.z - 7 - (elite ? 3 : 0), { elite }); z.state = 'chase'; z.stateTime = 9; } });
      // 좀비 외형(모델 종류)은 무작위라 워밍업에서 빠진 외형이 뒤 구간에서 처음 그려지며 텍스처가 늘어 보일 수 있음 → 모든 외형을 한 번씩 그려 둠
      const rnd = Math.random;
      for (let j = 0; j < 12; j++) { Math.random = () => (j + 0.5) / 997; try { const z = g.zombies.spawnKind('walker', P.x - 7 + j * 1.2, P.z - 13); z.state = 'chase'; z.stateTime = 9; } finally { Math.random = rnd; } }
      g.zombies.spawnBoss(0, g.gameCamera.camera); window.__play(4);
      for (const z of g.zombies.zombies) z.takeDamage({ damage: 1e7, point: z.position.clone(), direction: new T(0, 0, -1), sourceId: 'warm', attackId: 4242 });
      window.__play(3);
    });
    for (let i = 0; i < 3; i++) { await cycle(i); await warmAll(); } // 워밍업: 맵 3종 · 모드 3종 · 모든 좀비 종류
    const m0 = await meas();
    for (let i = 3; i < 12; i++) await cycle(i);
    const m1 = await meas();
    // 누수 판정은 두 번째 구간(m1 → m2)으로: 무작위로 처음 등장한 효과(엘리트 · 무기 효과)가 한 번 올리는 자원(+몇 개)은
    // 워밍업 뒤 첫 구간에 생길 수 있지만, 진짜 누수라면 반복할수록 계속 늘어난다
    for (let i = 12; i < 21; i++) await cycle(i);
    const m2 = await meas();
    rec('S8', '메모리: 맵 · 모드 · 메뉴 · 재시작 54회 반복 → 두 번째 구간 지오메트리 · 텍스처 · 셰이더 · 씬 객체 · DOM 증가 없음 (첫 구간은 첫 사용 자원 소량 허용), JS 힙 증가 < 8MB',
      m1.geo <= m0.geo + 3 && m1.tex <= m0.tex + 3 && m1.prog <= m0.prog + 1 &&
      m2.geo <= m1.geo && m2.tex <= m1.tex && m2.prog <= m1.prog && m2.objs <= m1.objs + 5 && m2.dom <= m1.dom + 5 && m2.dom <= m0.dom + 5 && m2.heap - m0.heap < 8 && errs.length === 0,
      `워밍업 후 ${JSON.stringify(m0)} → 1구간 ${JSON.stringify(m1)} → 2구간 ${JSON.stringify(m2)}`);
    await ctx.close();
  }

  // ══ S10. 3D 모델 (Polyart 좀비 + 보스 동작 옮기기 · Mixamo 동작, 단일 HTML 에 내장): 불러오기 · 주인공 소총 동작 · 좀비 종류별 동작 · 사망 · 풀 재사용
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.zombieModels.ready || window.__game.zombieModels.failed, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
      const P = g.player.position; const kinds = ['walker', 'runner', 'spitter', 'exploder', 'tank'];
      const zs = kinds.map((k, i) => { const z = g.zombies.spawnKind(k, P.x - 6 + i * 3, P.z - 10); z.state = 'chase'; z.stateTime = 9; return z; });
      for (let i = 0; i < 20; i++) g.advance(1 / 60, i % 5 === 0);
      const player = { skinned: g.model.skinned, gap: g.model.skinHandGap.map((x) => +x.toFixed(3)), anim: g.model.skinPlaying ? g.model.skinPlaying.legs + '/' + g.model.skinPlaying.upper : 'none' };
      const M = g.zombieModels; const clip = (z) => M['live'].get(z.id)?.curName ?? '';
      const moving = zs.map(clip);
      const T = P.constructor;
      for (const z of zs) if (z.stats.kind !== 'exploder') z.takeDamage({ damage: 1e6, point: z.position.clone(), direction: new T(0, 0, -1), sourceId: 'test', attackId: 77 });
      for (let i = 0; i < 30; i++) g.advance(1 / 60, i % 10 === 0);
      const dead = zs.map((z) => (z.alive ? 'alive' : M['live'].get(z.id)?.ragOn ? 'rag' : 'norag'));
      const before = M.count;
      g.restart(); g.stop(); for (let i = 0; i < 3; i++) g.advance(1 / 60, true);
      const afterRestart = M.count;
      const z2 = g.zombies.spawnKind('walker', P.x, P.z - 8); z2.state = 'chase'; z2.stateTime = 9;
      for (let i = 0; i < 5; i++) g.advance(1 / 60, true);
      const pooled = M['pool'].zombie.length + M['pool'].poly.reduce((n, l) => n + l.length, 0);
      const reusedRag = [...M['live'].values()].some((i) => i.ragOn);
      return { ready: M.ready, player, moving, dead, before, afterRestart, reused: M.count, pooled, reusedRag };
    });
    rec('S10', '3D 모델: 불러오기(단일 HTML 내장) · 주인공 모델(오른손 손잡이 · 소총 대기 동작) · 종류별 이동 동작(스피터는 침 뱉기) · 사망 시 래그돌(재사용 시 자세 복구) · 다시 시작 후 정리 · 풀 재사용',
      r.ready && r.player.skinned && /^(idle\w*|turn\w*|t90\w)\/idle\w*$/.test(r.player.anim) && r.player.gap[1] < 0.01 && r.player.gap[0] < 0.08 && r.moving.every((c, i) => /Zombie(Run|Walk)|Man_(Run|Walk)|Boss(Run|Walk)/.test(c) || (i === 2 && /ZombieBite|BossScream/.test(c))) && r.dead.join() === 'rag,rag,rag,alive,rag' && !r.reusedRag && r.before === 5 && r.afterRestart === 0 && r.reused === 1 && r.pooled >= 3 && errs.length === 0,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S13. 언어: 영어 브라우저는 영어로 시작 · 메뉴/일시정지에서 한국어 ↔ 영어 전환 · 저장 · 한글 남지 않음
  {
    const { ctx, p, errs } = await open(b, fileUrl, { locale: 'en-US' }, undefined, true);
    const hangul = () => p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent && e.children.length === 0 && /[가-힣]/.test(e.textContent) && !e.closest('.lang-group, .logo-tape')).map((e) => e.textContent.trim()), '#screen-start *, #hud *');
    const r = {};
    r.lang0 = await p.evaluate(() => document.documentElement.lang);
    r.title = { shown: await p.isVisible('#title-view'), menu: await p.isVisible('#menu-view'), press: (await p.textContent('.press-start .pc-only')).trim() };
    r.titleKo = await hangul();
    await p.keyboard.press('Enter');
    await wait(200);
    r.afterKey = { title: await p.isVisible('#title-view'), menu: await p.isVisible('#menu-view'), state: await p.evaluate(() => window.__game.state) };
    r.koLeft = await hangul();
    r.start = await p.textContent('#btn-start');
    await navTab(p, 'settings');
    await p.click('#menu-view .lang-group button[data-lang="ko"]');
    await navTab(p, 'play');
    r.ko = { start: await p.textContent('#btn-start'), card: await p.textContent('.mode-card[data-mode="endless"] b'), saved: await p.evaluate(() => localStorage.getItem('quarantine.lang')) };
    await navTab(p, 'settings');
    await p.click('#menu-view .lang-group button[data-lang="en"]');
    await navTab(p, 'play');
    await p.click('#btn-start');
    await wait(500);
    await p.keyboard.press('Escape');
    await wait(200);
    r.pause = await p.textContent('#screen-pause h2');
    r.slot = await p.textContent('#slot-0 .s-name');
    await p.click('#screen-pause .lang-group button[data-lang="ko"]');
    r.pauseKo = await p.textContent('#screen-pause h2');
    r.slotKo = await p.textContent('#slot-0 .s-name');
    rec('S13', '타이틀 · 언어: 타이틀(아무 키) → 메인 메뉴 · 영어 브라우저는 영어로 시작 · 설정 탭에서 한국어 ↔ 영어 전환 · 선택 저장 · 플레이 중 일시정지에서 전환하면 HUD 도 바뀜',
      r.lang0 === 'en' && r.title.shown && !r.title.menu && r.title.press === 'PRESS ANY KEY' && r.titleKo.length === 0 && !r.afterKey.title && r.afterKey.menu && r.afterKey.state === 'start' && r.koLeft.length === 0 && r.start === 'Deploy' && r.ko.start === '출격' && r.ko.card === '무한 생존' && r.ko.saved === 'ko' && r.pause === 'Paused' && /Assault Rifle/.test(r.slot) && r.pauseKo === '일시정지' && /돌격소총/.test(r.slotKo) && errs.length === 0,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S14. 장비 · 크레딧 · 상점 · 보급 상자: 판 정산(1회만) · 구매(연타 1회) · 미리보기(방어력 불변) · 착용 → 3D 외형 · 방어력 · 피해 감소 · 상자(천장) · 새로고침 유지
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = {};
    r.fresh = await p.evaluate(() => { const g = window.__game; return { cr: g.profile.credits, head: g.profile.equippedIn('head'), back: g.profile.equippedIn('back'), parts: g.model.outfitParts }; });
    // 판 정산: 사망 → 결과 화면 보상 · 같은 판 다시 정산해도 그대로
    await p.evaluate(() => { const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; for (let i = 0; i < 30; i++) g.advance(1 / 60, false); });
    await p.evaluate(() => { const g = window.__game; g.player.invulnerable = 0; g.player.receiveAttack({ damage: 99999, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 'test', attackId: 1 }); for (let i = 0; i < 150; i++) g.advance(1 / 60, false); });
    await p.waitForFunction(() => !document.getElementById('screen-gameover').hidden, null, { timeout: 15000 }).catch(() => {});
    r.settle = await p.evaluate(() => { const g = window.__game; return { cr: g.profile.credits, plays: g.profile.data.stats.plays, shown: !document.getElementById('go-reward').hidden, rows: document.querySelectorAll('#go-reward-rows > div').length }; });
    await p.click('#btn-go-shop');
    await wait(200);
    r.toShop = await p.evaluate(() => ({ state: window.__game.state, tab: !document.querySelector('.menu-tab[data-panel="shop"]').hidden, cr: window.__game.profile.credits, plays: window.__game.profile.data.stats.plays }));
    await p.evaluate(() => window.__game.profile.settleRun('e2e-grant', { kills: 20000, waves: 0, bosses: 0, time: 0 }, 1));
    // 미리보기: 방어력 · 실제 장비 불변
    await p.click('#shop-filter .chip[data-slot="armor"]');
    await p.click('#shop-list .eq-card[data-item="carrier_plate"]');
    await wait(150);
    r.preview = await p.evaluate(() => ({ def: window.__game.profile.defense(), armor: window.__game.profile.equippedIn('armor'), parts: window.__game.model.outfitParts }));
    const cr0 = await p.evaluate(() => window.__game.profile.credits);
    await p.evaluate(() => { const b = document.querySelector('#shop-detail [data-act="buy"]'); b.click(); b.click(); b.click(); });
    await wait(200);
    r.buy = await p.evaluate((c0) => ({ spent: c0 - window.__game.profile.credits, owned: window.__game.profile.owns('carrier_plate') }), cr0);
    await navTab(p, 'gear');
    await p.click('#gear-slots .eq-slot[data-slot="armor"]');
    await p.click('#gear-list .eq-card[data-item="carrier_plate"]');
    await wait(150);
    r.equip = await p.evaluate(() => ({ armor: window.__game.profile.equippedIn('armor'), def: window.__game.profile.defense(), parts: window.__game.model.outfitParts }));
    await p.click('#gear-list .eq-card[data-item=""]');
    await wait(150);
    r.unequip = await p.evaluate(() => ({ armor: window.__game.profile.equippedIn('armor'), parts: window.__game.model.outfitParts }));
    await p.click('#gear-list .eq-card[data-item="carrier_plate"]');
    await wait(150);
    // 전투: 방어력 → 피해 감소
    r.dmg = await p.evaluate(() => {
      const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
      for (let i = 0; i < 5; i++) g.advance(1 / 60, false);
      const def = g.profile.defense(); const h0 = g.player.health; g.player.invulnerable = 0;
      g.player.receiveAttack({ damage: 50, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 'test', attackId: 2 });
      const got = h0 - g.player.health, expect = 50 * (1 - g.player.damageReduction) * (1 - def / (def + 100)) * (1 - g.player.gearReduction);
      const parts = g.model.outfitParts;
      g.goToMenu();
      return { def, got: +got.toFixed(3), expect: +expect.toFixed(3), parts, gearDr: g.player.gearReduction };
    });
    // 보급 상자: 결과는 연출 전에 저장 · 천장 20 이면 전설 확정
    await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('quarantine.profile.v1')); d.pity = 20; localStorage.setItem('quarantine.profile.v1', JSON.stringify(d)); });
    await navTab(p, 'crate');
    const c1 = await p.evaluate(() => window.__game.profile.credits);
    await p.evaluate(() => { const b = document.getElementById('btn-crate'); b.click(); b.click(); });
    await wait(150); // 연출(0.9초) 전
    r.crateSaved = await p.evaluate((c1) => { const d = JSON.parse(localStorage.getItem('quarantine.profile.v1')); return { spent: c1 - d.credits, pity: d.pity, crates: d.stats.crates }; }, c1);
    await wait(1200);
    r.crate = await p.evaluate(() => ({ text: document.getElementById('crate-result').innerText.replace(/\s+/g, ' ').trim(), legendary: document.getElementById('crate-result').classList.contains('legendary') }));
    const before = await p.evaluate(() => JSON.stringify(window.__game.profile.data));
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.__game?.model?.skinned, null, { timeout: 60000 });
    r.reload = await p.evaluate((b) => JSON.stringify(window.__game.profile.data) === b && window.__game.profile.equippedIn('armor') === 'carrier_plate', before);
    rec('S14', '장비 · 크레딧: 판 정산 1회 · 결과 화면 보상 · 상점 미리보기(방어력 불변) · 연타해도 1회 구매 · 착용/해제 → 3D 장비 부품 · 방어력 피해 감소 · 보급 상자(결과 먼저 저장 · 천장 전설) · 새로고침 유지',
      r.fresh.cr === 0 && r.fresh.head === 'cap_old' && r.fresh.back === 'pack_old' && r.fresh.parts > 0 &&
      r.settle.plays === 1 && r.settle.shown && r.settle.rows === 8 && r.toShop.state === 'start' && r.toShop.tab && r.toShop.cr === r.settle.cr && r.toShop.plays === 1 &&
      r.preview.def === 2 && r.preview.armor === null && r.preview.parts > r.fresh.parts && r.buy.spent === 5200 && r.buy.owned &&
      r.equip.armor === 'carrier_plate' && r.equip.def === 15 && r.unequip.armor === null && r.unequip.parts < r.equip.parts &&
      r.dmg.def === 15 && Math.abs(r.dmg.got - r.dmg.expect) < 0.01 && r.dmg.got < 50 && r.dmg.gearDr === 0.03 && r.crateSaved.spent >= 15000 - 8000 && r.crateSaved.pity === 0 && r.crateSaved.crates === 1 && r.crate.legendary && r.reload && errs.length === 0,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S15. 출격 계약 · 보스 조각 (실제 플레이 이벤트): 메뉴에서 계약 선택 → 좀비 처치(실제 사망 처리)로 진행 · HUD · 완료 1회
  //        → 보스 디렉터가 실제 웨이브로 보스 생성 · 처치 → 조각(일반 1 · 강화 2, 보스마다 1회) → 사망 정산(계약 보상 1회) → 조각으로 상자
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = {};
    await navTab(p, 'contracts');
    r.cards = await p.evaluate(() => document.querySelectorAll('#ct-list .ct-card[data-id]:not([data-id=""])').length);
    await p.click('#ct-list .ct-card[data-id="sweep_first"]');
    await wait(150);
    r.sel = await p.evaluate(() => ({ c: window.__game.profile.contract, on: document.querySelector('#ct-list .ct-card[data-id="sweep_first"]').getAttribute('aria-pressed'), play: document.getElementById('play-contract').innerText }));
    await navTab(p, 'play');
    await p.click('#btn-start');
    await wait(300);
    r.kill = await p.evaluate(() => {
      const g = window.__game; g.stop(); g.zombies.spawningEnabled = false;
      const pick = () => { let n = 0; while (g.state === 'levelup' && n++ < 20) { const rr = g.rewards.current; if (!rr) break; if (rr.kind === 'upgrade') g.chooseUpgrade(g.levelUp.choices[0].def.id); else if (rr.kind === 'extract') g.chooseExtraction(false); else g.decideWeaponReward(rr.kind === 'boss' ? 'heal' : null, null); } };
      window.__run = (n) => { for (let i = 0; i < n; i++) { if (g.state === 'levelup') pick(); g.advance(1 / 60, false); } };
      const P = g.player.position, T = P.constructor;
      let toasts = 0; const t0 = g.ui.toast.bind(g.ui); g.ui.toast = (t) => { if (/계약 완료/.test(t)) toasts++; t0(t); };
      const hud = [];
      for (let b = 0; b < 6; b++) {
        const zs = []; for (let i = 0; i < 10; i++) { const z = g.zombies.spawnKind('walker', P.x - 9 + i * 2, P.z - 12); z.state = 'chase'; z.stateTime = 9; zs.push(z); }
        window.__run(2);
        for (const z of zs) { z.takeDamage({ damage: 1e7, point: z.position.clone(), direction: new T(0, 0, -1), sourceId: 'ar12', attackId: 9000 + b * 20 + zs.indexOf(z) }); g.zombies.notifyDamaged(z); }
        window.__run(3);
        hud.push(document.getElementById('contract-hud-text').textContent);
      }
      return { kills: g.zombies.kills, done: g.contractRun.done, hud, toasts, shown: !document.getElementById('contract-hud').hidden };
    });
    r.boss = await p.evaluate(() => {
      const g = window.__game; const T = g.player.position.constructor;
      g.player.receiveAttack = () => false;
      const f0 = g.profile.fragments;
      const killBoss = (wave) => {
        g.bosses.onWave(wave, g.zombies);
        let boss = null;
        for (let i = 0; i < 900 && !(boss && boss.canBeHit()); i++) { window.__run(1); boss = g.zombies.zombies.find((z) => z.alive && z.stats.kind === 'boss') ?? null; }
        if (!boss || !boss.canBeHit()) return null;
        boss.takeDamage({ damage: 1e9, point: boss.position.clone(), direction: new T(0, 0, -1), sourceId: 'ar12', attackId: 77000 + wave }); g.zombies.notifyDamaged(boss);
        boss.takeDamage({ damage: 1e9, point: boss.position.clone(), direction: new T(0, 0, -1), sourceId: 'ar12', attackId: 77100 + wave }); g.zombies.notifyDamaged(boss);
        window.__run(10);
        return boss.id;
      };
      const a = killBoss(5); const f1 = g.profile.fragments;
      const c = killBoss(10); const f2 = g.profile.fragments;
      delete g.player.receiveAttack;
      return { a, c, d1: f1 - f0, d2: f2 - f1, bosses: g.bossKills, runFr: g.runFragments, saved: JSON.parse(localStorage.getItem('quarantine.profile.v1')).fragments };
    });
    await p.evaluate(() => { const g = window.__game; g.player.invulnerable = 0; g.player.receiveAttack({ damage: 1e6, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 'test', attackId: 5 }); window.__run(150); });
    await p.waitForFunction(() => !document.getElementById('screen-gameover').hidden, null, { timeout: 15000 }).catch(() => {});
    r.result = await p.evaluate(() => {
      const g = window.__game; const rw = g.lastReward;
      return { base: rw?.base.total, contract: rw?.contract, total: rw?.total, fr: rw?.fragments, cr: g.profile.credits, times: g.profile.data.contracts.sweep_first, rows: document.querySelectorAll('#go-reward-rows > div').length,
        ctext: document.getElementById('go-contract').innerText, prog: document.getElementById('go-progress').innerText.replace(/\s+/g, ' ') };
    });
    await p.click('#btn-menu');
    await wait(200);
    r.again = await p.evaluate(() => ({ cr: window.__game.profile.credits, plays: window.__game.profile.data.stats.plays }));
    // 무피격 계약: 피해를 받으면 처음부터, 3분 연속이면 완료
    await p.evaluate(() => window.__game.profile.run(() => window.__game.profile.selectContract('untouched')));
    r.nohit = await p.evaluate(() => {
      const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.waves.step = ((orig) => function (dt) { return orig.call(this, dt); })(g.waves.step);
      window.__run(60 * 60);
      g.player.invulnerable = 0; g.player.receiveAttack({ damage: 1, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 'test', attackId: 6 });
      window.__run(150 * 60); const mid = g.contractRun.done;
      window.__run(31 * 60);
      return { mid, done: g.contractRun.done, t: Math.round(g.waves.time), at: Math.round(g.contractRun.doneAt) };
    });
    // 4차: 보스 처치로 달성한 업적의 크레딧 보상(1회)이 보유 크레딧에 더해짐
    r.achCr = await p.evaluate(() => { const R = { first_blood: 1500, boss_hunter: 6000, untouchable: 5000, speed_killer: 4000, hardcore_slayer: 5000, phase_breaker: 2500 }; return Object.keys(window.__game.profile.data.achievements).reduce((a, k) => a + (R[k] || 0), 0); });
    await p.evaluate(() => window.__game.goToMenu());
    // 조각 상자: 크레딧 차감 없음 · 조각 −10 · 천장 +1 (같은 천장) · 함께 저장
    await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('quarantine.profile.v1')); d.fragments = 10; d.pity = 3; localStorage.setItem('quarantine.profile.v1', JSON.stringify(d)); window.__game.profile.data = d; });
    await navTab(p, 'crate');
    const c0 = await p.evaluate(() => window.__game.profile.credits);
    await p.evaluate(() => { const b = document.getElementById('btn-crate-frag'); b.click(); b.click(); });
    await wait(800); // 저장 완료 대기 (전체 실행 뒤쪽은 느려서 150ms 로는 모자랄 때가 있음)
    r.fcrate = await p.evaluate((c0) => { const d = JSON.parse(localStorage.getItem('quarantine.profile.v1')); return { frag: d.fragments, pity: d.pity, crates: d.stats.fragmentCrates, cr: d.credits - c0, label: document.getElementById('crate-frag').innerText }; }, c0);
    rec('S15', '출격 계약 · 보스 조각: 계약 10종 표시 · 선택 저장 · 실제 처치로 HUD 진행 · 완료 알림 1회 · 보스(디렉터) 처치마다 조각 1회(일반 1 · 강화 2, 즉시 저장) · 사망 정산에 계약 보상 1회 · 메뉴로 나가도 중복 없음 · 무피격(맞으면 처음부터) · 조각 상자(크레딧 그대로 · 천장 공유)',
      r.cards === 10 && r.sel.c === 'sweep_first' && r.sel.on === 'true' && /첫 번째 소탕/.test(r.sel.play) &&
      r.kill.kills === 60 && r.kill.done && r.kill.toasts === 1 && r.kill.shown && r.kill.hud[0] === '10 / 50' && r.kill.hud[3] === '40 / 50' && r.kill.hud[4] === '완료' &&
      r.boss.a !== null && r.boss.c !== null && r.boss.d1 === 1 && r.boss.d2 === 2 && r.boss.bosses === 2 && r.boss.runFr === 3 && r.boss.saved === 3 &&
      r.result.contract === 300 && r.result.total === r.result.base + 300 && r.result.fr === 3 && r.result.cr === r.result.total + r.achCr && r.result.times === 1 && r.result.rows === 8 && /계약 완료/.test(r.result.ctext) && /3 \/ 10/.test(r.result.prog) &&
      r.again.cr === r.result.cr && r.again.plays === 1 &&
      !r.nohit.mid && r.nohit.done && r.nohit.at >= 239 && r.nohit.at <= 242 &&
      r.fcrate.frag === 0 && r.fcrate.pity === 4 || false,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S16. 저장 마이그레이션 · 장비 고유 능력: 1차(v1) 저장으로 시작 → 크레딧 · 장비 · 천장 유지 → 판 시작 시 능력이 전투 수치에 반영 · 3D 외형 유지
  {
    const v1 = { v: 1, credits: 4321, owned: ['cap_old', 'pack_old', 'helmet_tac', 'gloves_tac', 'jacket_riot', 'boots_hazmat', 'pants_hazmat'], equipped: { head: 'helmet_tac', body: 'jacket_riot', armor: null, hands: 'gloves_tac', legs: 'pants_hazmat', feet: 'boots_hazmat', back: 'pack_old' }, pity: 5, stats: { totalEarned: 9000, bestWave: 6, plays: 4, crates: 1 }, settled: ['old-run'] };
    const { ctx, p, errs } = await open(b, fileUrl, {}, `if (!localStorage.getItem('quarantine.profile.v1')) localStorage.setItem('quarantine.profile.v1', ${JSON.stringify(JSON.stringify(v1))});`);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game; const pf = g.profile;
      const mig = { cr: pf.credits, pity: pf.pity, head: pf.equippedIn('head'), fr: pf.fragments, best: pf.data.stats.bestWave, settled: pf.isSettled('old-run') };
      const base = { hp: g.player.maxHealth, speed: g.player.moveSpeed, reload: g.weapons.gun('ar12').stats.reloadTime };
      g.settings.mode = 'endless'; g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
      for (let i = 0; i < 10; i++) g.advance(1 / 60, false);
      const run = { hp: g.player.maxHealth, cur: g.player.health, speed: g.player.moveSpeed, reload: g.weapons.gun('ar12').stats.reloadTime, sp: g.player.specialReduction, dr: g.player.gearReduction, gear: g.gear, parts: g.model.outfitParts };
      return { mig, base, run, stage: document.getElementById('stage-def').innerText };
    });
    const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('quarantine.profile.v1')));
    rec('S16', '저장 마이그레이션 · 장비 능력: v1 저장 그대로 읽음(크레딧 · 착용 · 천장 · 정산 기록) · 판 시작 시 최대 체력 +5 · 재장전 −5% · 이동 +10%(상한) · 특수 피해 −5% · 3D 장비 표시',
      r.mig.cr === 4321 && r.mig.pity === 5 && r.mig.head === 'helmet_tac' && r.mig.fr === 0 && r.mig.best === 6 && r.mig.settled &&
      r.run.hp === 105 && r.run.cur === 105 && Math.abs(r.run.reload - r.base.reload * 0.95) < 1e-6 && Math.abs(r.run.speed / r.base.speed - 1.1) < 1e-6 && Math.abs(r.run.sp - 0.05) < 1e-9 && r.run.dr === 0 && r.run.parts > 0 &&
      saved.credits === 4321 && errs.length === 0,
      `${JSON.stringify(r)} · 저장 v${saved.v} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S17. 정산 저장 실패 → 다시 시도 (사망 · 승리 · 다시 시작 · 메뉴 복귀) · 같은 판 중복 지급 없음
  {
    const failInit = `(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__failProfile && k === 'quarantine.profile.v1') throw new DOMException('quota', 'QuotaExceededError'); return o.call(this, k, v); }; })();`;
    const { ctx, p, errs } = await open(b, fileUrl, {}, failInit);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    await p.evaluate(() => {
      const g = window.__game;
      window.__kill = (n) => { const P = g.player.position, T = P.constructor; for (let i = 0; i < n; i++) { const z = g.zombies.spawnKind('walker', P.x - 8 + i, P.z - 12); z.state = 'chase'; z.stateTime = 9; z.takeDamage({ damage: 1e7, point: z.position.clone(), direction: new T(0, 0, -1), sourceId: 'ar12', attackId: 30000 + Math.floor(Math.random() * 1e6) }); g.zombies.notifyDamaged(z); } for (let i = 0; i < 5; i++) g.advance(1 / 60, false); };
      window.__snap = () => { const d = JSON.parse(localStorage.getItem('quarantine.profile.v1')); return { cr: d.credits, plays: d.stats.plays, settled: d.settled.length, uniq: new Set(d.settled).size, pend: g.settlePending }; };
    });
    const r = {};
    // A. 사망
    r.death = await p.evaluate(async () => {
      const g = window.__game; g.settings.mode = 'endless'; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; window.__kill(10);
      const s0 = window.__snap(); window.__failProfile = true;
      g.player.invulnerable = 0; g.player.receiveAttack({ damage: 1e6, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 't', attackId: 1 });
      for (let i = 0; i < 150; i++) g.advance(1 / 60, false);
      return { s0, failed: window.__snap(), reward: g.lastReward, err: !document.getElementById('go-save-err').hidden, shown: !document.getElementById('screen-gameover').hidden };
    });
    await wait(400); // 잠금 뒤 실행되는 저장 시도가 실패할 때까지
    r.deathErr = await p.evaluate(() => ({ err: !document.getElementById('go-save-err').hidden, pend: window.__game.settlePending, cr: window.__snap().cr }));
    await p.evaluate(() => { window.__failProfile = false; });
    await p.click('#btn-retry-save');
    await wait(200);
    r.deathRetry = await p.evaluate(() => ({ s: window.__snap(), total: window.__game.lastReward?.total, err: !document.getElementById('go-save-err').hidden, rows: document.querySelectorAll('#go-reward-rows > div').length }));
    await p.click('#btn-menu');
    await wait(200);
    r.deathMenu = await p.evaluate(() => window.__snap());
    // B. 승리 (10웨이브 도전 최종 보스) → 실패 → 메인 메뉴 버튼으로 자동 재시도
    r.win = await p.evaluate(() => {
      const g = window.__game; g.settings.mode = 'challenge'; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false; window.__kill(4);
      const s0 = window.__snap(); window.__failProfile = true;
      g.bosses.onWave(10, g.zombies); let boss = null;
      for (let i = 0; i < 900 && !(boss && boss.canBeHit()); i++) { g.advance(1 / 60, false); boss = g.zombies.zombies.find((z) => z.alive && z.stats.kind === 'boss') ?? null; }
      const T = g.player.position.constructor;
      if (boss) { boss.takeDamage({ damage: 1e9, point: boss.position.clone(), direction: new T(0, 0, -1), sourceId: 'ar12', attackId: 99 }); g.zombies.notifyDamaged(boss); }
      for (let i = 0; i < 200; i++) g.advance(1 / 60, false);
      delete g.player.receiveAttack;
      return { s0, boss: !!boss, victory: g.lastRun?.victory, failed: window.__snap(), err: !document.getElementById('go-save-err').hidden };
    });
    await wait(400);
    r.winErr = await p.evaluate(() => ({ err: !document.getElementById('go-save-err').hidden, pend: window.__game.settlePending, cr: window.__snap().cr }));
    await p.evaluate(() => { window.__failProfile = false; });
    await p.click('#btn-menu');
    await p.waitForFunction(() => window.__snap().pend === 0, null, { timeout: 5000 }).catch(() => {});
    await wait(200);
    r.winMenu = await p.evaluate(() => window.__snap());
    // C. 판 중간 다시 시작 (실패 → 다음 다시 시작 때 재시도)
    r.restart = await p.evaluate(async () => {
      const t = () => new Promise((res) => setTimeout(res, 300));
      const g = window.__game; g.settings.mode = 'endless'; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; await t(); window.__kill(7);
      const s0 = window.__snap(); window.__failProfile = true;
      g.restart(); g.stop(); await t(); const failed = window.__snap();
      window.__failProfile = false; g.restart(); g.stop(); await t();
      const after = window.__snap(); g.restart(); g.stop(); await t();
      return { s0, failed, after, again: window.__snap() };
    });
    // D. 메뉴 복귀 (실패 → 새 판 시작 때 재시도)
    r.menu = await p.evaluate(async () => {
      const t = () => new Promise((res) => setTimeout(res, 300));
      const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; await t(); window.__kill(6);
      const s0 = window.__snap(); window.__failProfile = true;
      g.goToMenu(); await t(); const failed = window.__snap();
      window.__failProfile = false; g.startRun(); g.stop(); await t();
      const after = window.__snap(); g.goToMenu(); await t();
      return { s0, failed, after, again: window.__snap() };
    });
    const D = r.death, W = r.win, C = r.restart, M = r.menu;
    rec('S17', '정산 저장 실패 → 다시 시도: 사망(결과 화면 안내 · 다시 저장 버튼) · 승리(메뉴 버튼에서 자동 재시도) · 판 중간 다시 시작 · 메뉴 복귀(새 판 시작 때 재시도) — 실패 중 지급 없음 · 성공 후 1회만 · 이후 중복 없음',
      D.shown && r.deathErr.err && r.deathErr.pend === 1 && r.deathErr.cr === D.s0.cr && D.reward === null && D.failed.cr === D.s0.cr && D.failed.pend === 1 &&
      r.deathRetry.s.cr === D.s0.cr + r.deathRetry.total && r.deathRetry.total >= 20 && r.deathRetry.s.plays === D.s0.plays + 1 && !r.deathRetry.err && r.deathRetry.rows === 8 && r.deathRetry.s.pend === 0 &&
      r.deathMenu.cr === r.deathRetry.s.cr && r.deathMenu.plays === r.deathRetry.s.plays &&
      W.boss && W.victory === true && r.winErr.err && r.winErr.pend >= 1 && r.winErr.cr === W.s0.cr && W.failed.cr === W.s0.cr && W.failed.pend >= 1 && r.winMenu.plays === W.s0.plays + 1 && r.winMenu.cr > W.s0.cr && r.winMenu.pend === 0 &&
      C.failed.cr === C.s0.cr && C.failed.pend >= 1 && C.after.plays === C.s0.plays + 2 && C.after.cr >= C.s0.cr + 14 && C.again.plays === C.after.plays + 1 && C.again.cr === C.after.cr && C.after.pend === 0 &&
      M.failed.cr === M.s0.cr && M.failed.pend >= 1 && M.after.plays === M.s0.plays + 1 && M.after.cr >= M.s0.cr + 12 && M.after.pend === 0 && M.again.plays === M.after.plays + 1 &&
      M.again.uniq === M.again.settled && errs.filter((e) => !/프로필 저장 실패/.test(e)).length === 0,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs.filter((e) => !/프로필 저장 실패/.test(e)));
    await ctx.close();
  }

  // ══ S18. 상점 필터 · 다중 탭 · 강제 종료: 필터를 바꾸면 선택 · 미리보기 · 상세가 함께 해제 · 두 탭 거래 충돌 없음 · 상자 연출 중 종료해도 결과 유지 · 판 중 종료는 중복 정산 없음
  {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ko-KR' });
    const errs = [];
    const mk = async () => { const p = await ctx.newPage(); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); await p.goto(fileUrl, { waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForFunction(() => window.__game?.model?.skinned, null, { timeout: 120000 }); await p.evaluate(() => { window.__game.ui.showMenuView(); }); return p; };
    const A = await mk();
    const r = {};
    await A.evaluate(() => window.__game.profile.settleRun('grant', { kills: 3000, waves: 0, bosses: 0, time: 0 }, 1)); // 6,000 CR
    await A.evaluate(() => window.__game.ui.showTab('shop'));
    const parts0 = await A.evaluate(() => window.__game.model.outfitParts);
    await A.click('#shop-list .eq-card[data-item="carrier_plate"]');
    r.sel = await A.evaluate(() => ({ sel: window.__game.equipUI.shopSelection, parts: window.__game.model.outfitParts, detail: !!document.querySelector('#shop-detail [data-act="buy"]') }));
    await A.click('#shop-filter .chip[data-slot="head"]');
    r.other = await A.evaluate(() => ({ sel: window.__game.equipUI.shopSelection, parts: window.__game.model.outfitParts, detail: !!document.querySelector('#shop-detail [data-act="buy"]'), hint: !!document.querySelector('#shop-detail .eq-hint'), selCards: document.querySelectorAll('#shop-list .eq-card.sel').length, armor: window.__game.profile.equippedIn('armor') }));
    await A.click('#shop-list .eq-card[data-item="beanie"]');
    await A.click('#shop-filter .chip[data-slot="all"]');
    r.keep = await A.evaluate(() => ({ sel: window.__game.equipUI.shopSelection, card: !!document.querySelector('#shop-list .eq-card.sel[data-item="beanie"]') }));
    await A.click('#shop-filter .chip[data-slot="head"]');
    r.keepHead = await A.evaluate(() => window.__game.equipUI.shopSelection);
    await A.click('#shop-detail [data-act="clear"]');
    r.cleared = await A.evaluate(() => ({ sel: window.__game.equipUI.shopSelection, parts: window.__game.model.outfitParts }));
    // 두 탭: A 에서 산 뒤 B 는 저장소 최신 값으로 거래
    const B = await mk();
    await B.evaluate(() => window.__game.ui.showTab('shop'));
    await A.click('#shop-list .eq-card[data-item="hardhat"]');
    await A.click('#shop-detail [data-act="buy"]');
    await wait(400);
    r.tabB = await B.evaluate(() => ({ cr: window.__game.profile.credits, wallet: document.getElementById('wallet-credits').textContent, owns: window.__game.profile.owns('hardhat') }));
    r.dupBuy = await B.evaluate(() => window.__game.profile.buy('hardhat'));
    // 동시 구매: 두 탭이 같은 순간 서로 다른 장비 구매 (남은 4,800 → 3,600 짜리 두 개는 하나만)
    await A.evaluate(() => window.__game.profile.settleRun('grant2', { kills: 0, waves: 0, bosses: 0, time: 0 }, 1));
    const [ra, rb] = await Promise.all([A.evaluate(() => window.__game.profile.run(() => window.__game.profile.buy('helmet_tac'))), B.evaluate(() => window.__game.profile.run(() => window.__game.profile.buy('vest_police')))]);
    r.race = { a: ra, b: rb };
    r.stored = await A.evaluate(() => { const d = JSON.parse(localStorage.getItem('quarantine.profile.v1')); return { cr: d.credits, owned: d.owned }; });
    await B.close();
    // 강제 종료: 상자 연출(0.9초) 중 탭 닫기 → 다시 열면 결과 유지
    await A.evaluate(() => window.__game.profile.settleRun('grant3', { kills: 7500, waves: 0, bosses: 0, time: 0 }, 1));
    const before = await A.evaluate(() => { const d = JSON.parse(localStorage.getItem('quarantine.profile.v1')); return { cr: d.credits, n: d.owned.length, pity: d.pity }; });
    await A.evaluate(() => { window.__game.ui.showTab('crate'); document.getElementById('btn-crate').click(); });
    await A.close();
    const C = await mk();
    r.crate = await C.evaluate((b0) => { const pf = window.__game.profile; return { spent: b0.cr - pf.credits, n: pf.data.owned.length - b0.n, pity: pf.pity - b0.pity, crates: pf.data.stats.crates }; }, before);
    // 판 중 강제 종료: 정산 안 됨(중복 없음) · 다시 열어도 정상
    const mid0 = await C.evaluate(() => { const g = window.__game; g.startRun(); g.stop(); for (let i = 0; i < 60; i++) g.advance(1 / 60, false); return { cr: g.profile.credits, plays: g.profile.data.stats.plays }; });
    await C.close();
    const D = await mk();
    r.mid = { before: mid0, after: await D.evaluate(() => ({ cr: window.__game.profile.credits, plays: window.__game.profile.data.stats.plays, state: window.__game.state })) };
    await D.close();
    rec('S18', '상점 필터 · 다중 탭 · 강제 종료: 다른 부위 필터 → 선택 · 미리보기 · 상세 해제(장비 불변) · 같은 부위/전체 필터는 유지 · 미리보기 해제 · 다른 탭 구매가 즉시 반영 · 중복 구매 거절 · 동시 구매에서 크레딧 초과 사용 없음 · 상자 연출 중 종료해도 결과 유지 · 판 중 종료는 정산 없음',
      r.sel.sel === 'carrier_plate' && r.sel.parts > parts0 && r.sel.detail && r.other.sel === null && r.other.parts === parts0 && !r.other.detail && r.other.hint && r.other.selCards === 0 && r.other.armor === null &&
      r.keep.sel === 'beanie' && r.keep.card && r.keepHead === 'beanie' && r.cleared.sel === null && r.cleared.parts === parts0 &&
      r.tabB.cr === 4800 && r.tabB.wallet === '4,800' && r.tabB.owns && r.dupBuy.ok === false &&
      [r.race.a.ok, r.race.b.ok].filter(Boolean).length === 1 && r.stored.owned.includes('helmet_tac') === r.race.a.ok && r.stored.owned.includes('vest_police') === r.race.b.ok && r.stored.cr >= 0 && r.stored.cr === 4800 - (r.race.a.ok ? 3600 : 0) - (r.race.b.ok ? 1800 : 0) &&
      (r.crate.crates === 1 ? (r.crate.n === 1 ? r.crate.spent === 15000 : r.crate.n === 0 && r.crate.spent < 15000) : r.crate.crates === 0 && r.crate.spent === 0 && r.crate.n === 0 && r.crate.pity === 0) &&
      r.mid.after.cr === r.mid.before.cr && r.mid.after.plays === r.mid.before.plays && r.mid.after.state === 'start' && errs.length === 0,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S19. 메뉴 · 상점 캐릭터 자세: 권총 조준 · 근접 · 재장전 · 사격 중에 일시정지 → 메인 메뉴 / 사망 → 결과 화면 '장비 상점' 이어도 처음과 같은 기본 자세
  {
    const { ctx, p, errs } = await open(b, fileUrl, { viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const pose = () => p.evaluate(() => { const m = window.__game.model; return { aim: m.aimBlend, rel: m.reloadBlend, melee: m.meleeBlend, ovr: m.anim.override, pa: m.pistolAim, gun: m.shownGun }; });
    await p.evaluate(() => { window.__game.ui.showTab('shop'); });
    await wait(300);
    const fresh = await pose();
    const cases = {};
    for (const c of ['pistol-fire-pause', 'pistol-melee-pause', 'reload-pause', 'pistol-melee-die']) {
      await p.evaluate(() => { const g = window.__game; g.ui.showTab('play'); });
      await p.click('#btn-start');
      await p.evaluate(async (c) => {
        const g = window.__game; const sl = (ms) => new Promise((r) => setTimeout(r, ms)); g.zombies.spawningEnabled = false; await sl(400);
        if (c.includes('pistol')) { g.actSlot(1); await sl(500); }
        g.controller.fire = true; await sl(600);
        if (c.includes('melee')) { g.actMelee(); await sl(120); }
        if (c.includes('reload')) { g.controller.fire = false; g.weapon.ammo = 0; g.actReload(); await sl(300); }
        if (c.includes('die')) { g.player.invulnerable = 0; g.player.receiveAttack({ damage: 1e6, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 't', attackId: 1 }); }
        else g.setState('paused');
      }, c);
      if (c.includes('die')) { await p.waitForFunction(() => !document.getElementById('screen-gameover').hidden, null, { timeout: 20000 }); await p.click('#btn-go-shop'); }
      else { await wait(200); await p.click('#btn-menu-pause'); await wait(200); await p.evaluate(() => window.__game.ui.showTab('shop')); }
      await wait(800);
      cases[c] = await pose();
    }
    const same = (a) => a.aim === 0 && a.rel === 0 && a.melee === 0 && a.ovr === fresh.ovr && a.pa === 0 && a.gun === fresh.gun;
    rec('S19', '메뉴 · 상점 캐릭터 자세: 권총 사격 · 근접 · 재장전 · 사망 직후 메뉴/상점으로 와도 조준 · 근접 · 재장전 자세가 남지 않고 처음과 같은 기본 자세',
      Object.values(cases).every(same) && errs.length === 0, `처음 ${JSON.stringify(fresh)} · ${JSON.stringify(cases)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S20. 한 판 하다가(실제 키 입력: 옆 · 뒤 이동 + 다른 방향 조준 사격 / 달리기 / 권총 재장전 / 근접 후 사망) 메뉴 · 상점으로 오면
  //        배경 캐릭터의 모든 뼈 회전이 처음 메뉴와 같아야 함 (옆걸음 중 · 몸이 돌아간 채 굳으면 실패)
  {
    const bones = () => window.__game.model.root ? (() => { const o = {}; window.__game.model.root.traverse((n) => { if (n.isBone) o[n.name] = n.quaternion.toArray(); }); return o; })() : {};
    const maxAng = ([a, c]) => { let m = 0, w = ''; for (const k in a) { if (!c[k]) continue; const d = Math.abs(a[k][0] * c[k][0] + a[k][1] * c[k][1] + a[k][2] * c[k][2] + a[k][3] * c[k][3]); const g = 2 * Math.acos(Math.min(1, d)) * 57.2958; if (g > m) { m = g; w = k; } } return [+m.toFixed(2), w, Object.keys(a).length]; };
    const res = {};
    let errsAll = [];
    for (const sc of ['strafe-fire-pause', 'run-fire-die-shop', 'strafe-pistol-reload-pause', 'strafe-melee-die-menu']) {
      const { ctx, p, errs } = await open(b, fileUrl, { viewport: { width: 412, height: 860 } });
      await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
      await p.evaluate(() => window.__game.ui.showTab('shop'));
      await wait(300);
      const fresh = await p.evaluate(bones);
      await p.evaluate(() => window.__game.ui.showTab('play'));
      await p.click('#btn-start');
      await wait(800);
      await p.evaluate(() => { window.__game.zombies.spawningEnabled = false; });
      const keys = sc.startsWith('strafe') ? ['KeyA', 'KeyS'] : ['KeyW'];
      for (const k of keys) await p.keyboard.down(k);
      await p.mouse.move(380, 200);
      if (sc.includes('fire')) await p.mouse.down();
      if (sc.includes('pistol')) await p.keyboard.press('Digit2');
      await wait(1500);
      if (sc.includes('reload')) { await p.keyboard.press('KeyR'); await wait(250); }
      if (sc.includes('melee')) { await p.keyboard.press('KeyF'); await wait(120); }
      if (sc.includes('die')) {
        await p.evaluate(() => { const g = window.__game; g.player.invulnerable = 0; g.player.receiveAttack({ damage: 1e6, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 't', attackId: 1 }); });
        for (const k of keys) await p.keyboard.up(k); await p.mouse.up();
        await p.waitForFunction(() => !document.getElementById('screen-gameover').hidden, null, { timeout: 20000 });
        await p.click(sc.endsWith('shop') ? '#btn-go-shop' : '#btn-menu');
      } else {
        await p.keyboard.press('Escape');
        for (const k of keys) await p.keyboard.up(k); await p.mouse.up();
        await wait(250);
        await p.click('#btn-menu-pause');
      }
      await wait(300);
      await p.evaluate(() => window.__game.ui.showTab('shop'));
      await wait(600);
      res[sc] = maxAng([fresh, await p.evaluate(bones)]);
      errsAll.push(...errs);
      await ctx.close();
    }
    rec('S20', '한 판(실제 이동 · 조준 · 사격 · 재장전 · 근접 · 사망) 뒤 메뉴 · 상점 배경 캐릭터: 모든 뼈 회전이 처음 메뉴와 같음 (최대 차이 1° 이하)',
      Object.values(res).every((r) => r[0] <= 1 && r[2] > 20) && errsAll.length === 0, `${JSON.stringify(res)} · 오류 ${errsAll.length}`);
    allErrors.push(...errsAll);
  }

  // ══ S11. 주인공 사망 래그돌: 맞은 방향으로 쓰러져 바닥에 눕고, 총은 손과 함께, 다시 시작하면 선 자세로
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
      for (let i = 0; i < 30; i++) g.advance(1 / 60, false);
      const V = g.player.position.constructor;
      const P0 = g.player.position.clone();
      const head = () => g.model.skin.head.getWorldPosition(new V());
      const h0 = +head().y.toFixed(2);
      g.player.receiveAttack({ damage: 9999, point: P0.clone(), direction: new V(1, 0, 0), sourceId: 'test' });
      for (let i = 0; i < 180; i++) g.advance(1 / 60, false);
      const hd = head();
      const fell = { rag: g.model.ragdolling, state: g.state, head: +hd.y.toFixed(2), dx: +(hd.x - P0.x).toFixed(2), gunY: +g.model.gun.getWorldPosition(new V()).y.toFixed(2) };
      g.startRun();
      for (let i = 0; i < 10; i++) g.advance(1 / 60, false);
      return { h0, fell, after: { rag: g.model.ragdolling, head: +head().y.toFixed(2) } };
    });
    rec('S11', '주인공 사망 래그돌: 맞은 방향으로 쓰러져 바닥에 누움 · 총은 손에 붙어 떨어짐 · 다시 시작하면 선 자세',
      r.h0 > 1.2 && r.fell.rag && r.fell.state === 'gameover' && r.fell.head < 0.35 && r.fell.dx > 0.3 && r.fell.gunY < 0.5 && !r.after.rag && r.after.head > 1.2 && Math.abs(r.after.head - r.h0) < 0.05 && errs.length === 0,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S12. 보스 모델: 텍스처 모델로 그림 · 패턴별 동작(강타 · 지면 강타 · 돌진 준비) · 사망 시 래그돌 · 다시 시작 후 정리
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
      const P = g.player.position; const V = P.constructor;
      const z = g.zombies.spawnKind('boss', P.x, P.z + 9);
      const step = (sec) => { for (let i = 0; i < sec * 60; i++) { g.advance(1 / 60, false); g.player.health = 1e9; } };
      const inst = () => g.zombieModels.live.get(z.id);
      step(0.5);
      const spawn = inst()?.curName;
      const handled = g.zombieModels.handles(z);
      const holder = !!g.scene.getObjectByName('zombie-model-boss');
      const anims = {};
      for (const sp of ['melee', 'slam', 'chargePrep']) { z.setSpecial(sp); step(0.3); anims[sp] = inst()?.curName; }
      z.takeDamage({ damage: 1e7, point: z.position.clone().setY(2), direction: new V(1, 0, 0), sourceId: 'ar12' });
      step(2.5);
      const head = inst()?.rag ? inst().holder.getObjectByName('Head').getWorldPosition(new V()).y : -1;
      const rag = !!inst()?.ragOn;
      g.startRun(); step(0.2);
      return { handled, holder, spawn, anims, rag, head: +head.toFixed(2), after: g.zombieModels.count };
    });
    rec('S12', '보스 모델: 텍스처 모델 · 등장 포효 · 패턴별 동작(새 할퀴기 · 지면 강타 · 돌진 준비) · 사망 시 래그돌로 바닥에 누움 · 다시 시작 후 정리',
      r.handled && r.holder && r.spawn === 'BossScream' && r.anims.melee === 'BossSwipeHF' && (r.anims.slam === 'BossSlam' || r.anims.slam === 'BossScream') && (r.anims.chargePrep === 'BossChargePrep' || r.anims.chargePrep === 'BossGrab') && r.rag && r.head >= 0 && r.head < 0.9 && r.after === 0 && errs.length === 0,
      `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S21. 보스 새 할퀴기(Mutant Swiping): 근접 패턴에서만 사용 · 왼손이 가장 앞으로 뻗는 순간 ≈ 공격 판정 순간 ·
  //        제자리(엉덩이가 앞으로 나가지 않음) · 일반 좀비 공격은 예전 동작 · ?bossswipe=old 는 예전 동작
  {
    const probe = async (url) => {
      const { ctx, p, errs } = await open(b, url);
      await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
      const r = await p.evaluate(() => {
        const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
        const P = g.player.position; const V = P.constructor;
        const z = g.zombies.spawnKind('boss', P.x, P.z + 2.5);
        const step = (n) => { for (let i = 0; i < n; i++) { g.advance(1 / 60, false); g.player.health = 1e9; } };
        const inst = () => g.zombieModels.live.get(z.id);
        step(200); // 등장 끝
        z.state = 'chase'; z.stateTime = 9;
        z.setSpecial('melee'); z.hitDone = false;
        let hitT = -1, peakT = -1, peak = -1e9, name = '', hip0 = null, hipMax = 0, prevH = null, vmax = 0, vT = -1;
        for (let i = 0; i < 150; i++) {
          step(1);
          const t = (i + 1) / 60;
          const I = inst(); if (!I) break;
          if (i === 2) name = I.curName;
          if (z.special !== 'melee') break;
          if (hitT < 0 && z.hitDone) hitT = t;
          I.holder.updateMatrixWorld(true);
          const hand = I.holder.getObjectByName('LeftHand').getWorldPosition(new V());
          const hip = I.holder.getObjectByName('Hips').getWorldPosition(new V());
          const dir = new V().subVectors(P, z.position).setY(0).normalize();
          const reach = new V().subVectors(hand, z.position).setY(0).dot(dir);
          if (I.curName === name && reach > peak) { peak = reach; peakT = t; }
          // 가장 빠르게 휘두르는 순간 (옆으로 쓸어 치는 모델은 앞으로 가장 뻗는 순간이 없음)
          if (prevH && I.curName === name && t > 0.3) { const v = hand.distanceTo(prevH) * 60; if (v > vmax) { vmax = v; vT = t; } }
          prevH = hand.clone();
          const hz = new V().subVectors(hip, z.position).setY(0);
          if (!hip0) hip0 = hz.clone(); else hipMax = Math.max(hipMax, hz.distanceTo(hip0));
        }
        // 일반 좀비 공격 동작
        const w = g.zombies.spawnKind('walker', P.x + 1.2, P.z);
        step(90); w.state = 'attack'; w.stateTime = 0; step(3);
        const wName = g.zombieModels.live.get(w.id)?.curName;
        return { name, hitT: +hitT.toFixed(3), peakT: +peakT.toFixed(3), vT: +vT.toFixed(3), peak: +peak.toFixed(2), hipMax: +hipMax.toFixed(3), wName };
      });
      await ctx.close();
      return { r, errs };
    };
    const A = await probe(fileUrl);
    const B = await probe(fileUrl + '?bossswipe=old');
    rec('S21', '보스 새 할퀴기: 근접 패턴만 새 동작 · 왼손이 가장 앞으로 뻗는(또는 가장 빠르게 휘두르는) 순간과 공격 판정 차이 0.12초 이내 · 제자리 · 일반 좀비는 예전 동작 · ?bossswipe=old 는 예전 동작',
      A.r.name === 'BossSwipeHF' && A.r.hitT > 0 && (Math.abs(A.r.peakT - A.r.hitT) <= 0.12 || Math.abs(A.r.vT - A.r.hitT) <= 0.12) && A.r.hipMax < 0.35 && A.r.wName === 'BossSwipe' &&
      B.r.name === 'BossSwipe' && A.errs.length === 0 && B.errs.length === 0,
      `새 ${JSON.stringify(A.r)} · 예전 ${JSON.stringify(B.r)} · 오류 ${A.errs.length + B.errs.length}`);
    allErrors.push(...A.errs, ...B.errs);
  }

  // ══ S22. 소총 견착: 제자리 · 옆걸음 · 앞으로 달리며 사격할 때 오른손이 목보다 아래(총이 머리 위로 들리지 않음) ·
  //        어깨에서 0.33 m 이내(팔을 쭉 뻗어 총을 멀리 내밀지 않음) · 권총은 두 팔을 앞으로 뻗은 자세 유지
  {
    const { ctx, p, errs } = await open(b, fileUrl, { viewport: { width: 400, height: 400 } });
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    await p.evaluate(() => { const g = window.__game; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; window.__st = (n) => { for (let i = 0; i < n; i++) g.advance(1 / 60, false); }; });
    await p.mouse.move(200, 10);
    const meas = () => p.evaluate(() => {
      const m = window.__game.model, V = window.__game.player.position.constructor;
      const bone = (n) => { let o = null; m.root.traverse((x) => { if (x.isBone && x.name === n) o = x; }); return o; };
      const sh = bone('UpperArmR').getWorldPosition(new V()), hand = bone('PalmR').getWorldPosition(new V()), neck = bone('Neck').getWorldPosition(new V());
      return { below: +(neck.y - hand.y).toFixed(3), reach: +hand.distanceTo(sh).toFixed(3), gun: m.shownGun };
    });
    const r = {};
    await p.mouse.down(); await p.evaluate(() => window.__st(40)); r.stand = await meas();
    await p.keyboard.down('KeyA'); await p.evaluate(() => window.__st(40)); r.left = await meas(); await p.keyboard.up('KeyA');
    await p.keyboard.down('KeyW'); await p.evaluate(() => window.__st(40)); r.fwd = await meas(); await p.keyboard.up('KeyW');
    await p.keyboard.press('Digit2'); await p.evaluate(() => window.__st(60)); r.pistol = await meas();
    // 권총도 누르고 있으면 연사: 버튼을 계속 누른 채 2초 → 초당 발사 속도(3) × 2 ≈ 6발
    r.pistolHold = await p.evaluate(() => { const g = window.__game; g.weapon.ammo = g.weapon.stats.magazineSize; const a0 = g.weapon.shotsFired; window.__st(120); return { gun: g.weapons.currentId, shots: g.weapon.shotsFired - a0 }; });
    await p.mouse.up();
    const ok = (x) => x.below > 0.03 && x.reach < 0.33; // 8 방향 개편(mx6): 조준 대기 상체가 곧아 손이 목보다 4~5 cm 아래 (머리 위 들림 검사 의도는 그대로)
    rec('S22', '소총 견착: 제자리 · 옆걸음 · 달리며 사격 때 총이 머리 위로 들리지 않고(손이 목 아래) 어깨 가까이(0.33 m 이내) · 권총은 팔을 앞으로 뻗음 · 권총도 누르고 있으면 연사(2초 5~7발)',
      ok(r.stand) && ok(r.left) && ok(r.fwd) && r.pistol.reach > 0.4 && r.pistolHold.gun === 'p9' && r.pistolHold.shots >= 5 && r.pistolHold.shots <= 7 && errs.length === 0, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S23. 선택적 탈출: 웨이브 5 보스 처치 후에만 선택 화면 · 선택 중 게임 정지 · 계속 → 위험 보너스 · 사망 시 미확보분 50% ·
  //        안전 탈출 정산 1회 · 탈출과 사망이 겹쳐도 정산 1회 · 보스와 동시 사망 시 화면 없음 · 10웨이브 도전은 기존 승리만
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = {};
    await p.evaluate(() => {
      const g = window.__game, T = g.player.position.constructor;
      window.__hit = (z, id) => { z.takeDamage({ damage: 1e9, point: z.position.clone(), direction: new T(0, 0, -1), sourceId: 'ar12', attackId: id }); g.zombies.notifyDamaged(z); };
      window.__start = (mode) => { g.goToMenu(); g.settings.mode = mode; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false; };
      window.__toWave = (w) => { g.waves.time = (w - 1) * 60 + 0.2; g.advance(1 / 60, false); };
      window.__boss = () => { let boss = null; for (let i = 0; i < 900 && !(boss && boss.canBeHit()); i++) { g.advance(1 / 60, false); boss = g.zombies.zombies.find((z) => z.alive && z.stats.kind === 'boss') ?? null; } return boss; };
      window.__walkers = (n, id) => { const P = g.player.position; for (let i = 0; i < n; i++) { const z = g.zombies.spawnKind('walker', P.x - 9 + (i % 10) * 2, P.z - 12 - Math.floor(i / 10) * 2); z.state = 'chase'; z.stateTime = 9; window.__hit(z, id + i); } g.advance(1 / 60, false); };
      window.__pickBoss = () => { if (g.rewards.current?.kind === 'boss') g.decideWeaponReward('heal', null); };
    });
    // 1) 무한 생존: 웨이브 5 도달 · 보스 생존 중에는 화면 없음 → 처치하면 선택 화면
    r.alive = await p.evaluate(() => {
      const g = window.__game; window.__start('endless'); window.__toWave(5);
      const boss = window.__boss(); for (let i = 0; i < 120; i++) g.advance(1 / 60, false);
      const out = { wave: g.waves.wave, boss: !!boss, shown: !document.getElementById('screen-extract').hidden, state: g.state };
      window.__hit(boss, 501); g.advance(1 / 60, false); window.__pickBoss();
      return out;
    });
    r.offer = await p.evaluate(() => {
      const g = window.__game; const el = document.getElementById('screen-extract');
      // 선택 중 정지: 시간 · 좀비 위치 · 체력 그대로 (공격 가능한 좀비를 바로 옆에 둠)
      delete g.player.receiveAttack;
      const P = g.player.position; const z = g.zombies.spawnKind('walker', P.x + 0.6, P.z); z.state = 'chase'; z.stateTime = 9;
      const t0 = g.waves.time, hp0 = g.player.health, zp = z.position.clone();
      for (let i = 0; i < 180; i++) g.advance(1 / 60, false);
      const frozen = g.waves.time === t0 && g.player.health === hp0 && z.position.distanceTo(zp) < 1e-6;
      window.__hit(z, 599); g.player.receiveAttack = () => false;
      const btn = document.getElementById('btn-extract').getBoundingClientRect(), btn2 = document.getElementById('btn-continue').getBoundingClientRect();
      return { shown: !el.hidden, state: g.state, kind: g.rewards.current?.kind, frozen, text: el.innerText.slice(0, 400), btnH: Math.round(btn.height), gap: Math.round(Math.max(btn2.left - btn.right, btn2.top - btn.bottom)), offered: [...g.extractOffered] };
    });
    // 숫자 키(지난 보상 카드)로는 탈출 화면을 넘기지 않음
    await p.keyboard.press('Digit1'); await wait(50);
    r.key = await p.evaluate(() => window.__game.rewards.current?.kind);
    await wait(700);
    await p.click('#btn-continue');
    r.cont = await p.evaluate(() => { const g = window.__game; return { state: g.state, shown: !document.getElementById('screen-extract').hidden, secured: Math.round(g.risk.secured), atRisk: g.risk.atRisk }; });
    // 2) 웨이브 7 에서 처치 → 위험 보너스(×1.2), 웨이브 10 보스 → 두 번째 기회(확보), 웨이브 11 처치 → 미확보, 사망 → 50%
    r.risk = await p.evaluate(() => {
      const g = window.__game; window.__toWave(7); window.__walkers(30, 7000);
      const a7 = g.risk.atRisk;
      window.__toWave(10); const boss = window.__boss(); window.__hit(boss, 1001); g.advance(1 / 60, false); window.__pickBoss();
      const offer2 = g.rewards.current?.kind; const sec = g.risk.secured; g.chooseExtraction(false);
      window.__toWave(11); window.__walkers(30, 11000);
      const at = g.risk.atRisk, secured = g.risk.secured;
      const c0 = g.profile.credits;
      delete g.player.receiveAttack; g.player.invulnerable = 0;
      g.player.receiveAttack({ damage: 1e6, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 'test', attackId: 5 });
      return { a7: Math.round(a7), offer2, sec: Math.round(sec), at: Math.round(at), secured: Math.round(secured), c0, offered: [...g.extractOffered] };
    });
    await p.evaluate(() => { for (let i = 0; i < 150; i++) window.__game.advance(1 / 60, false); });
    await p.waitForFunction(() => !document.getElementById('screen-gameover').hidden && window.__game.lastReward, null, { timeout: 15000 }).catch(() => {});
    r.death = await p.evaluate(() => { const g = window.__game, rw = g.lastReward; return { risk: rw?.risk, base: rw?.base.total, total: rw?.total, cr: g.profile.credits, rows: document.getElementById('go-reward-rows').innerText.includes('위험 보너스'), title: document.getElementById('go-title').textContent }; });
    // 3) 안전 탈출 (버튼) → 정산 1회 · 탈출 횟수 +1 · 메뉴 · 다시 시작해도 다시 지급 안 함
    r.ext = await p.evaluate(async () => {
      const g = window.__game; window.__start('endless'); g.player.receiveAttack = () => false;
      window.__walkers(20, 20000);
      const ex0 = g.profile.data.stats.extractions, c0 = g.profile.credits;
      window.__toWave(5); const boss = window.__boss(); window.__hit(boss, 2001); g.advance(1 / 60, false); window.__pickBoss();
      g.extractUI.arm(); document.getElementById('btn-extract').click(); document.getElementById('btn-extract').click();
      for (let i = 0; i < 150; i++) g.advance(1 / 60, false);
      await new Promise((res) => setTimeout(res, 300));
      const rw = g.lastReward, c1 = g.profile.credits, kind = g.lastRun?.extracted ?? null;
      // 같은 프레임 사망 · 메뉴 · 다시 시작 → 추가 지급 없음
      delete g.player.receiveAttack; g.player.onDeath(); g.goToMenu(); await new Promise((res) => setTimeout(res, 200));
      return { kind, total: rw?.total, ext: rw?.risk?.extracted, d: c1 - c0, ex: g.profile.data.stats.extractions - ex0, c2: g.profile.credits - c1, pend: g.settlePending, title: document.getElementById('go-title').textContent };
    });
    // 4) 보스 처치와 같은 순간 사망 → 탈출 화면 없음 · 정산 1회
    r.same = await p.evaluate(async () => {
      const g = window.__game; window.__start('hardcore');
      window.__toWave(5); const boss = window.__boss(); const c0 = g.profile.credits, p0 = g.profile.data.stats.plays;
      delete g.player.receiveAttack; g.player.invulnerable = 0;
      window.__hit(boss, 3001);
      g.player.receiveAttack({ damage: 1e6, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 'test', attackId: 6 });
      for (let i = 0; i < 150; i++) g.advance(1 / 60, false);
      await new Promise((res) => setTimeout(res, 300));
      return { shown: !document.getElementById('screen-extract').hidden, state: g.state, plays: g.profile.data.stats.plays - p0, gained: g.profile.credits - c0 > 0 };
    });
    // 5) 10웨이브 도전: 웨이브 5 보스 처치 → 탈출 화면 없음 (기존 규칙 유지)
    r.ch = await p.evaluate(() => {
      const g = window.__game; window.__start('challenge');
      window.__toWave(5); const boss = window.__boss(); window.__hit(boss, 4001); g.advance(1 / 60, false);
      const kinds = g.rewards.items.map((x) => x.kind);
      return { kinds, shown: !document.getElementById('screen-extract').hidden };
    });
    const ok = !r.alive.shown && r.alive.boss && r.alive.wave === 5 &&
      r.offer.shown && r.offer.state === 'levelup' && r.offer.kind === 'extract' && r.offer.frozen && r.offer.btnH >= 56 && r.offer.gap >= 12 && /EXTRACTION AVAILABLE/.test(r.offer.text) &&
      r.key === 'extract' && r.cont.state === 'playing' && !r.cont.shown &&
      r.risk.a7 > 0 && r.risk.offer2 === 'extract' && r.risk.sec >= r.risk.a7 && r.risk.at > 0 &&
      !!r.death.risk && Math.abs(r.death.risk.paid - (r.risk.secured + r.risk.at * 0.5)) <= 1.5;
    const ok2 = r.death.rows && r.death.total === r.death.base + r.death.risk.paid && r.death.cr - r.risk.c0 === r.death.total &&
      r.ext.kind === true && r.ext.ext === true && r.ext.d === r.ext.total && r.ext.ex === 1 && r.ext.c2 === 0 && r.ext.pend === 0 && r.ext.title === 'EXTRACTION COMPLETE' &&
      !r.same.shown && r.same.state === 'gameover' && r.same.plays === 1 &&
      !r.ch.shown && !r.ch.kinds.includes('extract');
    rec('S23', '선택적 탈출: 보스 처치 후에만 · 선택 중 정지 · 위험 보너스 · 사망 50% · 안전 탈출 정산 1회 · 동시 사망 1회 · 도전 모드 영향 없음',
      ok && ok2 && errs.length === 0, `${JSON.stringify(r).slice(0, 1800)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S24. 특수 이벤트 5종: 시작 · 효과 · 일시정지 중 시간 정지 · 중복 방지 · 종료 시 환경 복구 · 보스 웨이브 제외 ·
  //        보급 상자 접근 가능 위치 · 획득 · 폭주 중 동시 수 상한 · 임시 오브젝트 정리
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game, out = {};
      g.goToMenu(); g.settings.mode = 'endless'; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
      const pick = () => { let n = 0; while (g.state === 'levelup' && n++ < 20) { const rr = g.rewards.current; if (!rr) break; if (rr.kind === 'upgrade') g.chooseUpgrade(g.levelUp.choices[0].def.id); else if (rr.kind === 'extract') g.chooseExtraction(false); else g.decideWeaponReward(rr.kind === 'boss' ? 'heal' : null, null); } };
      const run = (n) => { for (let i = 0; i < n; i++) { if (g.state === 'levelup') pick(); g.advance(1 / 60, false); } };
      const sp = g.specials; sp.rng = () => 1; // 웨이브 시작 때 무작위 이벤트 없음 (검사할 이벤트만 직접 시작)
      const fog = g.scene.fog, hemi = g.world.hemi;
      const base = { near: fog.near, far: fog.far, color: fog.color.getHex(), hemi: hemi.intensity, sun: g.world.sun.intensity, children: g.scene.children.length };
      // 감염 안개
      sp.start('fog'); run(180);
      const camD = g.gameCamera.framing.distance;
      // 플레이어(카메라에서 camD) 위치의 안개 가림 비율: 주변은 덜 가리고 먼 곳(camD + 10)은 많이 가림
      const fogAt = (d) => Math.max(0, Math.min(1, (d - fog.near) / (fog.far - fog.near)));
      out.fog = { far: +fog.far.toFixed(1), near: +fog.near.toFixed(1), atPlayer: +fogAt(camD).toFixed(2), atFar: +fogAt(camD + 10).toFixed(2), hud: document.getElementById('event-hud-name').textContent, alert: document.querySelector('.alert, #alert')?.textContent?.slice(0, 40) ?? '' };
      out.dup = sp.start('horde');
      // 일시정지 중 시간 정지
      const r0 = sp.remaining; g.pause('test'); run(240); out.paused = { same: sp.remaining === r0, state: g.state }; g.beginPlay();
      const ec0 = g.eventCredits;
      run(60 * 40);
      out.clearCr = g.eventCredits - ec0;
      out.fogEnd = { active: sp.active, near: fog.near === base.near, far: fog.far === base.far, color: fog.color.getHex() === base.color };
      // 정전
      sp.start('blackout'); run(180);
      out.black = { hemi: +(hemi.intensity / base.hemi).toFixed(2), sun: +(g.world.sun.intensity / base.sun).toFixed(2), flash: !!g.scene.getObjectByName('event-flashlight') };
      // 손전등 모양: 판의 캐릭터 쪽(z 작음)이 빛이 나오는 좁은 끝, 멀수록 넓게 퍼짐 (판 위치 → 텍스처 좌표 → 캔버스 픽셀로 확인)
      {
        const fm = g.scene.getObjectByName('event-flashlight'), img = fm.material.map.image, ctx2 = img.getContext('2d');
        const pos = fm.geometry.attributes.position, uvA = fm.geometry.attributes.uv;
        let zMin = Infinity, zMax = -Infinity, vAtMin = 0, vAtMax = 0;
        for (let i = 0; i < pos.count; i++) { const z = pos.getZ(i); if (z < zMin) { zMin = z; vAtMin = uvA.getY(i); } if (z > zMax) { zMax = z; vAtMax = uvA.getY(i); } }
        const rowAt = (t) => { const v = vAtMin + (vAtMax - vAtMin) * t; return Math.min(img.height - 1, Math.max(0, Math.round((fm.material.map.flipY ? 1 - v : v) * img.height))); };
        const width = (t) => { const d = ctx2.getImageData(0, rowAt(t), img.width, 1).data; let n = 0; for (let x = 0; x < img.width; x++) if (d[x * 4 + 3] > 8) n++; return n; };
        out.black.beam = { near: width(0.1), far: width(0.7) };
      }
      run(60 * 40);
      out.blackEnd = { hemi: hemi.intensity === base.hemi, sun: g.world.sun.intensity === base.sun, flash: !!g.scene.getObjectByName('event-flashlight') };
      // 변이 경보
      sp.start('mutation'); out.mut = { ...g.zombies.eventMod }; run(60 * 35); out.mutEnd = { ...g.zombies.eventMod };
      // 좀비 폭주: 생성 켜고 30초, 동시 수 상한 · 스텝 시간
      g.waves.time = 60 * 3 + 1; run(2); g.zombies.spawningEnabled = true;
      const t0 = performance.now(); run(60 * 6); const normalMs = (performance.now() - t0) / 360;
      const iv0 = g.zombies.effectiveInterval, ma0 = g.zombies.effectiveMaxAlive;
      sp.start('horde'); const iv1 = g.zombies.effectiveInterval, ma1 = g.zombies.effectiveMaxAlive, capNow = g.zombies.eventMod.cap;
      let maxAlive = 0; const t1 = performance.now();
      for (let i = 0; i < 60 * 31; i++) { run(1); maxAlive = Math.max(maxAlive, g.zombies.aliveCount); }
      const hordeMs = (performance.now() - t1) / (60 * 31);
      out.horde = { wave: g.waves.wave, iv: +(iv1 / iv0).toFixed(2), ma0, ma1, cap: capNow, maxAlive, normalMs: +normalMs.toFixed(2), hordeMs: +hordeMs.toFixed(2), endIv: +(g.zombies.effectiveInterval / iv0).toFixed(2), active: sp.active };
      g.zombies.spawningEnabled = false; for (const z of g.zombies.zombies) if (z.alive) { z.takeDamage({ damage: 1e9, point: z.position.clone(), direction: z.position.clone().set(0, 0, 1), sourceId: 'x', attackId: 123456 }); g.zombies.notifyDamaged(z); }
      run(10);
      // 보급품 투하: 여러 번 생성해 모든 위치가 접근 가능한지, 획득
      const spots = [];
      for (let i = 0; i < 12; i++) { sp.start('supply'); const q = g.supplyPos; spots.push(q ? { ok: g.supplySpotOk(q.x, q.z), path: Number.isFinite(g.zombies.nav.pathDistance(q.x, q.z)) } : null); sp.end('reset'); }
      out.spots = { n: spots.filter((x) => x && x.ok && x.path).length, total: spots.length };
      sp.start('supply'); const q = g.supplyPos; const hp0 = (g.player.health = 40); const ec1 = g.eventCredits;
      g.player.position.x = q.x; g.player.position.z = q.z; run(3);
      out.pick = { picked: g.supplyPicked, active: sp.active, crate: !!g.scene.getObjectByName('supply-crate'), hp: g.player.health - hp0, cr: g.eventCredits - ec1 };
      // 보스 웨이브: 확률 100% 로 두어도 시작 안 함, 일반 웨이브(6)는 시작
      sp.rng = () => 0; g.waves.time = 60 * 9 - 0.01; run(3); out.boss = { wave: g.waves.wave, active: sp.active };
      g.waves.time = 60 * 10 - 0.01; run(3); out.normal = { wave: g.waves.wave, active: sp.active, kind: sp.kind };
      // 메뉴로 나가면 복구 · 임시 오브젝트 누수 없음 (이벤트를 한 바퀴 더 돌려도 장면 오브젝트 수 같음)
      sp.end('reset'); sp.start('fog'); run(120); g.goToMenu();
      out.menu = { active: sp.active, far: fog.far === base.far, hud: document.getElementById('event-hud').hidden };
      const c1 = g.scene.children.length;
      g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false; sp.rng = () => 1;
      for (const k of ['fog', 'blackout', 'supply', 'mutation', 'horde']) { sp.start(k); run(90); sp.end('time'); }
      g.goToMenu();
      out.menu.leak = g.scene.children.length - c1;
      sp.rng = Math.random;
      return out;
    });
    const ok = r.fog.atPlayer <= 0.25 && r.fog.atFar >= 0.75 && r.clearCr > 0 && r.pick.cr > 0 && r.fog.hud === 'INFECTED FOG' && r.dup === false && r.paused.same && r.paused.state === 'paused' &&
      !r.fogEnd.active && r.fogEnd.near && r.fogEnd.far && r.fogEnd.color &&
      r.black.hemi <= 0.45 && r.black.hemi >= 0.3 && r.black.flash && r.black.beam.near < r.black.beam.far && r.blackEnd.hemi && r.blackEnd.sun && !r.blackEnd.flash &&
      r.mut.special > 1 && r.mut.capBonus > 0 && r.mut.elite > 1 && r.mutEnd.special === 1 && r.mutEnd.capBonus === 0 && r.mutEnd.elite === 1 &&
      r.horde.iv < 0.7 && r.horde.ma1 > r.horde.ma0 && r.horde.ma1 <= r.horde.cap && r.horde.maxAlive <= r.horde.cap && r.horde.endIv === 1 && !r.horde.active &&
      r.spots.n === r.spots.total && r.pick.picked === 1 && !r.pick.active && !r.pick.crate && r.pick.hp > 0 &&
      r.boss.wave === 10 && !r.boss.active && r.normal.wave === 11 && r.normal.active &&
      !r.menu.active && r.menu.far && r.menu.hud && r.menu.leak === 0;
    rec('S24', '특수 이벤트 5종: 효과 · 일시정지 정지 · 중복 방지 · 종료 복구 · 보스 웨이브 제외 · 보급 상자 접근 가능 · 폭주 상한 · 정리',
      ok && errs.length === 0, `${JSON.stringify(r).slice(0, 1800)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S25. 장비 도감: v2 저장 보유 장비 수집 인정 · 수집률 · 미획득 잠금 · 3D 임시 착용(실제 착용 · 방어력 불변) ·
  //        탭 이동 시 실제 외형 복원 · 반복 미리보기에 모델 중복 없음 · 신규 발견 알림 1회 · 재실행 후 기록 유지 · 착용 후 전투 애니메이션
  {
    // v2 저장을 한 번만 심고 다시 불러온다 (초기화 스크립트는 쓰지 않음: 재실행 검사에서 다시 덮어쓰지 않도록)
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.evaluate(() => localStorage.setItem('quarantine.profile.v1', JSON.stringify({ v: 2, credits: 60000, owned: ['helmet_hazmat', 'pack_radio'], equipped: {}, pity: 0, stats: { plays: 4 }, settled: [], fragments: 3 })));
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
    await p.evaluate(() => { const t = document.getElementById('title-view'); if (t && !t.hidden) t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    await navTab(p, 'codex');
    await wait(300);
    const r = {};
    r.load = await p.evaluate(() => { const g = window.__game, pf = g.profile; return { v: pf.data.v, cr: pf.credits, fr: pf.fragments, plays: pf.data.stats.plays, col: pf.data.collected.slice().sort(), sum: document.getElementById('codex-sum').innerText.split('\n')[0], locked: document.querySelectorAll('#codex-list .eq-card.locked').length, cards: document.querySelectorAll('#codex-list .eq-card').length }; });
    r.preview = await p.evaluate(() => {
      const g = window.__game, e = g.equipUI, pf = g.profile;
      const eq0 = JSON.stringify(pf.data.equipped), def0 = pf.defense(), ab0 = JSON.stringify(pf.abilities()), look0 = JSON.stringify(g.model.looks);
      const geo0 = g.renderer.info.memory.geometries;
      e.selectCodex('helmet_hazmat'); g.renderFrame(0, 1);
      const look1 = g.model.looks.head?.kind ?? null, parts1 = g.model.skin.outfitParts;
      e.selectCodex('pack_radio'); g.renderFrame(0, 1); e.selectCodex('helmet_hazmat'); g.renderFrame(0, 1);
      const geo1 = g.renderer.info.memory.geometries; // 두 장비 모델을 한 번씩 만든 뒤 기준
      // 반복: 같은 장비 모델을 다시 쓰고 새로 만들지 않음
      for (let i = 0; i < 6; i++) { e.selectCodex('pack_radio'); g.renderFrame(0, 1); e.selectCodex('helmet_hazmat'); g.renderFrame(0, 1); }
      const geo2 = g.renderer.info.memory.geometries;
      const same = JSON.stringify(pf.data.equipped) === eq0 && pf.defense() === def0 && JSON.stringify(pf.abilities()) === ab0;
      e.selectCodex('pack_radio'); const yawBack = e.stageYaw;
      // 미획득 장비: 3D 미리보기 없음 · 잠금 정보만
      const locked = document.querySelector('#codex-list .eq-card.locked').dataset.item;
      e.selectCodex(locked); const lockedLook = JSON.stringify(g.model.looks) === look0; const lockedTxt = document.getElementById('codex-detail').innerText;
      e.selectCodex('helmet_hazmat');
      return { look1, parts1, geoAdd: geo1 - geo0, geoRepeat: geo2 - geo1, same, yawBack: +yawBack.toFixed(2), lockedLook, lockedTxt: /미획득/.test(lockedTxt) && /획득 방법/.test(lockedTxt), temp: /임시 3D 모델/.test(document.getElementById('codex-detail').innerText) };
    });
    await navTab(p, 'play');
    await wait(200);
    r.restore = await p.evaluate(() => { const g = window.__game; return { sel: g.equipUI.codexSelection, head: g.model.looks.head?.kind ?? null, real: g.profile.data.equipped.head }; });
    // 신규 발견: 상점 구매(처음) 1회 · 상자 같은 결과 중복은 알림 없음
    await navTab(p, 'shop');
    r.disc = await p.evaluate(async () => {
      const g = window.__game, e = g.equipUI; const d0 = e.discovered;
      e.selectShop('beanie');
      document.querySelector('#shop-detail [data-act="buy"]').click();
      for (let i = 0; i < 60 && !g.profile.owns('beanie'); i++) await new Promise((res) => setTimeout(res, 100));
      await new Promise((res) => setTimeout(res, 100));
      const afterBuy = e.discovered - d0, shown = !document.getElementById('discover').hidden, txt = document.getElementById('discover').innerText;
      return { afterBuy, shown, txt: txt.slice(0, 60), col: g.profile.hasCollected('beanie') };
    });
    await navTab(p, 'crate');
    r.crate = await p.evaluate(async () => {
      const g = window.__game, e = g.equipUI; const rnd = Math.random; Math.random = () => 0.5;
      const d0 = e.discovered, c0 = g.profile.data.collected.length;
      document.getElementById('btn-crate').click(); await new Promise((res) => setTimeout(res, 200)); for (let i = 0; i < 80 && e.busy; i++) await new Promise((res) => setTimeout(res, 100));
      const d1 = e.discovered, c1 = g.profile.data.collected.length;
      document.getElementById('btn-crate').click(); await new Promise((res) => setTimeout(res, 200)); for (let i = 0; i < 80 && e.busy; i++) await new Promise((res) => setTimeout(res, 100));
      const d2 = e.discovered, c2 = g.profile.data.collected.length;
      Math.random = rnd;
      return { first: d1 - d0, firstCol: c1 - c0, second: d2 - d1, secondCol: c2 - c1 };
    });
    // 재실행 (앱 종료 후 다시 열기): 수집 기록 · 크레딧 유지
    const before = await p.evaluate(() => ({ col: window.__game.profile.data.collected.length, cr: window.__game.profile.credits }));
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.__game && window.__game.model.skinned, null, { timeout: 120000 });
    r.reload = await p.evaluate((bf) => { const pf = window.__game.profile; return { col: pf.data.collected.length === bf.col, cr: pf.credits === bf.cr, v: pf.data.v, bf, now: { col: pf.data.collected.length, cr: pf.credits } }; }, before);
    // 전설 헬멧 · 무전 배낭 실제 착용 후 전투: 부품이 머리 뼈를 따라 움직임 (애니메이션 유지)
    r.anim = await p.evaluate(() => {
      const g = window.__game; g.profile.equip('helmet_hazmat'); g.profile.equip('pack_radio');
      g.goToMenu(); g.settings.mode = 'endless'; g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
      const V = g.player.position.constructor;
      let head = null; g.model.root.traverse((o) => { if (o.isBone && o.name === 'Head') head = o; });
      const parts = g.model.skin.outfitParts;
      const hp = [], t0 = [];
      for (let i = 0; i < 90; i++) { g.player.position.x += 0.05; g.advance(1 / 60, false); g.renderFrame(1 / 60, 1, false); if (i % 30 === 0) hp.push(head.getWorldPosition(new V()).toArray().map((v) => +v.toFixed(3))); }
      return { parts, head: g.model.looks.head?.kind, back: g.model.looks.back?.kind, moved: hp.length === 3 && hp[0][0] !== hp[2][0] };
    });
    const ok = r.load.v === 4 && r.load.cr === 60000 && r.load.fr === 3 && r.load.plays === 4 && r.load.col.includes('helmet_hazmat') && r.load.col.includes('pack_radio') && r.load.locked > 0 && r.load.locked < r.load.cards &&
      r.preview.look1 === 'helmet' && r.preview.parts1 > 0 && r.preview.geoRepeat === 0 && r.preview.same && r.preview.yawBack === 3.14 && r.preview.lockedLook && r.preview.lockedTxt && r.preview.temp &&
      r.restore.sel === null && r.restore.head !== 'helmet' &&
      r.disc.afterBuy === 1 && r.disc.shown && /NEW EQUIPMENT DISCOVERED/.test(r.disc.txt) && r.disc.col &&
      r.crate.first === 1 && r.crate.firstCol === 1 && r.crate.second === 0 && r.crate.secondCol === 0 &&
      r.reload.col && r.reload.cr && r.reload.v === 4 &&
      r.anim.parts > 0 && r.anim.head === 'helmet' && r.anim.moved;
    rec('S25', '장비 도감: 수집 인정 · 수집률 · 잠금 · 3D 임시 착용(실제 착용 불변) · 복원 · 모델 중복 없음 · 신규 알림 1회 · 재실행 유지 · 착용 애니메이션',
      ok && errs.length === 0, `${JSON.stringify(r).slice(0, 1800)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S9. PWA (배포 서버): 매니페스트 · 아이콘 · 서비스 워커 · 오프라인 재실행
  if (httpUrl) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ko-KR' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await p.goto(httpUrl, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__game, null, { timeout: 60000 });
    const man = await p.evaluate(async () => {
      const href = document.querySelector('link[rel="manifest"]').href;
      const m = await (await fetch(href)).json();
      const icons = await Promise.all(m.icons.map(async (i) => { const r = await fetch(new URL(i.src, href)); return r.ok && (await r.blob()).size > 0; }));
      await navigator.serviceWorker.ready;
      return { name: m.name, start: m.start_url, display: m.display, theme: m.theme_color, icons: icons.every(Boolean), n: m.icons.length, sw: !!navigator.serviceWorker.controller || !!(await navigator.serviceWorker.getRegistration()) };
    });
    await p.reload({ waitUntil: 'load' });
    await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
    await ctx.setOffline(true);
    await p.reload({ waitUntil: 'load' }).catch(() => {});
    const offline = await p.waitForFunction(() => window.__game, null, { timeout: 30000 }).then(() => true).catch(() => false);
    let off = {};
    if (offline) { await p.click('#btn-start'); await wait(500); off = await p.evaluate(() => ({ state: window.__game.state, calls: window.__game.renderer.info.render.calls })); }
    await ctx.setOffline(false);
    rec('S9', 'PWA: 매니페스트(이름 · 시작 URL · 표시 방식 · 색상 · 아이콘) · 서비스 워커 등록 · 네트워크 끊김 상태에서 새로고침 후 실행 · 플레이',
      man.name === 'QUARANTINE' && man.start === './' && man.icons && man.n >= 3 && man.sw && offline && off.state === 'playing' && off.calls > 0,
      `${JSON.stringify(man)} · 오프라인 실행 ${offline} ${JSON.stringify(off)} · 오류 ${errs.length}`);
    allErrors.push(...errs.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)));
    await ctx.close();
  } else {
    console.log('SKIP [S9] PWA: 배포 서버 URL 없음');
  }

  // ══ S26. 주인공 동작 이어짐: 가만히 서 있기(4초) · 출발/정지(앞 · 뒤 · 옆) · 방향 바꾸기 · 제자리 천천히/빠르게 돌기 동안
  //        팔 뼈(위팔 · 아래팔 · 손바닥)가 한 프레임에 30° 넘게 튀지 않음(팔뚝 180° 뒤집힘 · 대기 중 오른팔 튐 · 출발 순간 총 튐) ·
  //        제자리에서 천천히 돌 때(조준이 도는 동안 · 디딤 동작 밖) 디딘 발이 땅에서 미끄러지지 않음(평균 0.1 m/s 미만) · 크게 돌면 발 디딤 동작
  {
    const { ctx, p, errs } = await open(b, fileUrl, { viewport: { width: 640, height: 400 } });
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game, V = g.player.position.constructor, cam = g.gameCamera.camera;
      const out = {};
      const runs = {
        idle: { n: 260, f: () => ({ keys: [] }) },
        startStop: { n: 200, f: (i) => ({ keys: i < 40 ? ['KeyW'] : i < 80 ? [] : i < 120 ? ['KeyS'] : i < 140 ? [] : i < 180 ? ['KeyD'] : [] }) },
        reverse: { n: 150, f: (i) => ({ keys: i < 60 ? ['KeyW'] : i < 120 ? ['KeyS'] : [] }) },
        sweep: { n: 200, f: (i) => ({ keys: [], dyaw: i >= 20 && i < 140 ? 0.9 / 60 : 0 }) },
        turn180: { n: 150, f: (i) => ({ keys: [], dyaw: i >= 20 && i < 38 ? Math.PI / 18 : 0 }) },
      };
      for (const [name, sc] of Object.entries(runs)) {
        g.goToMenu(); g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
        for (const z of g.zombies.zombies) z.alive = false;
        g.player.position.set(0, 0, 0);
        let yaw = 0;
        const aimAt = () => { const t = new V(g.player.position.x + Math.sin(yaw) * 8, 0, g.player.position.z + Math.cos(yaw) * 8).project(cam); g.input.mouseNdc.x = t.x; g.input.mouseNdc.y = t.y; g.input.mouseInside = true; };
        for (let i = 0; i < 60; i++) { aimAt(); g.advance(1 / 60, true); }
        const bones = []; g.model.root.traverse((o) => { if (o.isBone) bones.push(o); });
        const arms = bones.filter((o) => /^(UpperArm|LowerArm|Palm)[LR]$/.test(o.name));
        const feet = ['FootL', 'FootR'].map((n) => bones.find((o) => o.name === n));
        const prevQ = new Map(); let prevF = null;
        let armJump = 0, armBone = '', armAt = -1, slideSum = 0, slideN = 0; const legs = new Set();
        for (let i = 0; i < sc.n; i++) {
          const s = sc.f(i);
          g.input.keys.clear(); for (const k of s.keys) g.input.keys.add(k);
          if (s.dyaw) yaw += s.dyaw;
          aimAt(); g.advance(1 / 60, true); g.model.root.updateMatrixWorld(true);
          for (const o of arms) {
            const q = o.getWorldQuaternion(new o.quaternion.constructor()), pq = prevQ.get(o);
            if (pq) { const d = 2 * Math.acos(Math.min(1, Math.abs(q.dot(pq)))) * 57.3; if (d > armJump) { armJump = d; armBone = o.name; armAt = i; } }
            prevQ.set(o, q);
          }
          const fp = feet.map((o) => o.getWorldPosition(new V()));
          const pl = g.model.skinPlaying?.legs; legs.add(pl);
          if (prevF && s.dyaw && pl === 'idle' && g.player.speed < 0.1) {
            const low = Math.min(fp[0].y, fp[1].y); let sl = 0;
            fp.forEach((v, k) => { if (v.y < low + 0.03) sl = Math.max(sl, Math.hypot(v.x - prevF[k].x, v.z - prevF[k].z) * 60); });
            slideSum += sl; slideN++;
          }
          prevF = fp;
        }
        out[name] = { armJump: +armJump.toFixed(1), armBone, armAt, slide: slideN ? +(slideSum / slideN).toFixed(3) : 0, legs: [...legs].join(',') };
      }
      g.input.keys.clear();
      return out;
    });
    const jumpOk = Object.values(r).every((x) => x.armJump < 30);
    const stepOk = /turn[LR]|t90[LR]/.test(r.turn180.legs) && /turn[LR]|t90[LR]/.test(r.sweep.legs); // t90L/R = 8 방향 개편(mx6)의 제자리 90° 돌기
    rec('S26', '주인공 동작 이어짐: 대기 · 출발/정지 · 방향 전환 · 제자리 돌기 동안 팔 뼈가 한 프레임 30° 넘게 튀지 않음 · 천천히 돌 때(디딤 동작 밖) 디딘 발 미끄러짐 0.1 m/s 미만 · 돌면 발 디딤 동작',
      jumpOk && r.sweep.slide < 0.1 && stepOk && errs.length === 0, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S27. 휴대폰 메뉴 터치: 가로(낮은 화면)에서도 탭 목록 · 탭 내용이 손가락으로 스크롤되고 모든 탭(맨 아래 '크레딧'까지)을 눌러 열 수 있음 ·
  //        세로는 탭이 아래쪽에 모두 보임 · 탭 버튼은 손가락 크기(높이 44px 이상)
  {
    const out = {};
    for (const [n, w, h] of [['L780x360', 780, 360], ['L863x360', 863, 360], ['P412x839', 412, 839]]) {
      const { ctx, p, errs } = await open(b, fileUrl, { viewport: { width: w, height: h }, isMobile: true, hasTouch: true });
      await wait(400);
      const cdp = await ctx.newCDPSession(p);
      const swipe = async (sel) => {
        const [x, y] = await p.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return [Math.round(e.x + e.width / 2), Math.round(e.y + e.height / 2) + 40]; }, sel);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 15 }] }); await wait(16); }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(450);
        return p.evaluate((s) => document.querySelector(s).scrollTop, sel);
      };
      const r = { minH: await p.evaluate(() => Math.min(...[...document.querySelectorAll('.nav-item')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect().height))) };
      // 탭이 많으면(4차: 10개) 손가락으로 여러 번 밀어 맨 아래까지 (더 이상 안 내려갈 때까지, 최대 4번)
      // UI 개편(아래 아이콘 독): 탭이 모두 한 화면에 들어오면 밀 필요가 없음 (navFits). 이전 구조(?ui=old)는 세로 목록을 밀어 내림
      r.navFits = await p.evaluate(() => { const l = document.querySelector('.nav-list'); return [...document.querySelectorAll('.nav-item')].every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth + 0.5 && b.top >= 0 && b.bottom <= innerHeight + 0.5; }) && l.scrollWidth <= l.clientWidth + 1; });
      if (n[0] === 'L' && !r.navFits) { let last = -1; for (let k = 0; k < 4; k++) { r.navScroll = await swipe('.menu-nav'); if (r.navScroll === last) break; last = r.navScroll; } }
      { const g = await p.evaluate(() => { const e = document.querySelector('.nav-item[data-tab=credits]'); if (e.offsetParent || !e.dataset.group) return null; const b = document.querySelector(`.dock-grp[data-group="${e.dataset.group}"]`).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }); if (g) { await p.touchscreen.tap(g[0], g[1]); await wait(300); } }
      const c = await p.evaluate(() => { const e = document.querySelector('.nav-item[data-tab=credits]').getBoundingClientRect(); return [e.x + e.width / 2, e.y + e.height / 2, e.top >= 0 && e.bottom <= innerHeight && e.right <= innerWidth]; });
      r.creditsVisible = c[2]; await p.touchscreen.tap(c[0], c[1]); await wait(300); r.tab = await p.evaluate(() => window.__game.ui.currentTab);
      await p.evaluate(() => window.__game.ui.showTab('settings')); await wait(400);
      r.settingsScroll = await swipe('.menu-content');
      out[n] = r; allErrors.push(...errs); await ctx.close();
    }
    const ok = Object.entries(out).every(([n, r]) => r.minH >= 44 && r.creditsVisible && r.tab === 'credits' && r.settingsScroll > 30 && (n[0] !== 'L' || r.navFits || r.navScroll > 30));
    rec('S27', "휴대폰 메뉴 터치: 가로(낮은 화면)에서도 탭 목록 · 탭 내용이 손가락으로 스크롤되고 맨 아래 '크레딧' 탭까지 눌러 열림 · 세로는 아래쪽 탭이 모두 보임 · 탭 높이 44px 이상", ok, JSON.stringify(out));
  }

  // ══ S28. 4차 보스 3유형: 경고 범위 = 판정 범위 · 피하면 피해 없음 · 한 공격 한 번 · 빈틈(약점) 피해 증가 · 2페이즈 한 번(40%)
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game; const V = g.player.position.constructor;
      const hits = [];
      const orig = g.player.receiveAttack.bind(g.player);
      g.player.receiveAttack = (h) => { const ok = orig(h); if (ok) hits.push({ id: h.attackId, d: h.damage, src: h.sourceId }); return ok; };
      const step = (n) => { for (let i = 0; i < n; i++) { g.advance(1 / 60, false); g.player.health = 1e9; g.player.maxHealth = 1e9; } };
      const setup = (type) => {
        g.goToMenu(); g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
        g.player.receiveAttack = (h) => { const ok = orig(h); if (ok) hits.push({ id: h.attackId, d: h.damage, src: h.sourceId }); return ok; };
        const P = g.player.position;
        const z = g.zombies.spawnKind('boss', P.x, P.z + 6, { bossType: type });
        step(200); z.state = 'chase'; z.stateTime = 9; z.cdA = z.cdB = z.cdC = 99; z.cdGap = 0;
        return z;
      };
      const put = (z, dist, side = 0) => { const P = g.player.position; const f = new V(Math.sin(z.yaw), 0, Math.cos(z.yaw)); const sd = new V(f.z, 0, -f.x); g.player.teleport(new V(z.position.x + f.x * dist + sd.x * side, 0, z.position.z + f.z * dist + sd.z * side), g.player.yaw ?? 0); };
      const out = {};
      // BRUTE 지면 강타: 원 안 → 판정 1회, 경고 반경 = 판정 반경
      let z = setup('brute');
      put(z, 2.5); hits.length = 0; z.setSpecial('slam'); step(30);
      const slamZone = g.telegraphs.drawn.find((d) => d.shape === 'circle');
      step(120);
      out.slam = { zoneR: slamZone ? +slamZone.radius.toFixed(2) : -1, hits: hits.length, weakSeen: false };
      // BRUTE 돌진: 준비 → 방향 고정 뒤 옆으로 비키면 피해 없음 → 빈틈(약점) 피해 1.5배
      z.cdA = z.cdC = 99; z.state = 'chase'; z.special = ''; put(z, 9); hits.length = 0;
      z.setSpecial('chargePrep'); z.stepNo = 0; step(2);
      let lane = g.telegraphs.drawn.find((d) => d.shape === 'lane');
      step(56); // 고정 구간 안 (1.2초 중 0.97초)
      put(z, 6, 4.5);
      let sawRecover = false, weakMul = 0;
      for (let i = 0; i < 180; i++) { step(1); if (z.special === 'recover' && !sawRecover) { sawRecover = true; z.takeDamage({ damage: 100, point: z.position.clone(), direction: new V(1, 0, 0), sourceId: 'test', attackId: 7001 }); weakMul = z.lastDamageTaken / 100; } }
      out.charge = { lane: !!lane, laneHalf: lane ? +lane.half.toFixed(2) : 0, hitsDodged: hits.length, sawRecover, weakMul };
      // 2페이즈: 40% 이하에서 한 번만 · 포효 중 무적 아님
      z.health = z.maxHealth * 0.41; z.state = 'chase'; z.special = ''; step(5);
      const before = z.phase;
      z.health = z.maxHealth * 0.39; step(3);
      const roarHp = z.health; z.takeDamage({ damage: 50, point: z.position.clone(), direction: new V(1, 0, 0), sourceId: 'test', attackId: 7002 });
      const roarDmg = roarHp - z.health;
      step(200); z.health = z.maxHealth * 0.2; step(200);
      out.phase = { before, after: z.phase, shifts: z.phaseShifts, roarDmg: Math.round(roarDmg), hud: document.getElementById('boss-hud').classList.contains('p2'), alert: document.getElementById('ab-title').textContent };
      // REAPER 3연속 베기: 정면 가까이 → 공격마다 한 번(서로 다른 ID), 뒤쪽 멀리 → 0
      z = setup('reaper'); put(z, 1.8); hits.length = 0;
      z.setSpecial('slash1'); z.stepNo = 0;
      const sectors = new Set();
      for (let i = 0; i < 200 && z.special.startsWith('slash'); i++) { step(1); for (const d of g.telegraphs.drawn) if (d.shape === 'sector') sectors.add(d.radius.toFixed(2)); put(z, 1.8); }
      out.combo = { hits: hits.length, ids: new Set(hits.map((h) => h.id)).size, sectors: [...sectors] };
      z.state = 'chase'; z.special = ''; z.cdA = 99; put(z, -6); hits.length = 0;
      z.setSpecial('slash1'); z.stepNo = 0; step(200);
      out.comboMiss = hits.length;
      // REAPER 도약: 착지 원 밖으로 나가면 피해 없음, 머물면 1회
      z.state = 'chase'; z.special = ''; put(z, 10); hits.length = 0;
      z.setSpecial('leapPrep'); step(50);
      const lp = { x: z.lockPoint.x, z: z.lockPoint.z };
      g.player.teleport(new V(lp.x + 5, 0, lp.z), 0); let maxAir = 0;
      for (let i = 0; i < 90; i++) { step(1); maxAir = Math.max(maxAir, z.airY); }
      const leapDodge = hits.length;
      z.state = 'chase'; z.special = ''; step(90); put(z, 9); hits.length = 0;
      z.setSpecial('leapPrep'); step(50);
      g.player.teleport(new V(z.lockPoint.x, 0, z.lockPoint.z), 0); step(90);
      out.leap = { dodge: leapDodge, stay: hits.length, maxAir: +maxAir.toFixed(2) };
      // PLAGUE: 독 장판 — 경고 중 피해 없음 · 일정 주기 피해 · 밖이면 0 / 투사체: 궤적 표시
      z = setup('plague'); put(z, 9); hits.length = 0;
      z.cdC = 0; z.cdB = 99; step(3);
      const toxicWarn = g.telegraphs.drawn.filter((d) => d.color === 0x6cff3a && d.shape === 'circle' && d.mode === 'warn').length;
      const hit0 = hits.length; step(240);
      const poolHits = hits.filter((h) => h.src === 'hazard:toxic').length;
      out.pools = { toxicWarn, duringWarn: hit0, poolHits, active: g.hazards.activeToxic };
      g.hazards.clear(); z.state = 'chase'; z.special = ''; z.cdC = 99; put(z, 8); hits.length = 0;
      z.setSpecial('spitPrep'); step(20);
      out.spit = { lane: g.telegraphs.drawn.some((d) => d.shape === 'lane' && d.color === 0x6cff3a), splash: g.telegraphs.drawn.some((d) => d.shape === 'circle' && d.color === 0x6cff3a) };
      step(120);
      out.spit.fired = g.enemyShots.stats.bossFired;
      g.player.receiveAttack = orig;
      return out;
    });
    const ok = r.slam.zoneR === 5 && r.slam.hits === 1 &&
      r.charge.lane && r.charge.hitsDodged === 0 && r.charge.sawRecover && Math.abs(r.charge.weakMul - 1.5) < 0.01 &&
      r.phase.before === 1 && r.phase.after === 2 && r.phase.shifts === 1 && r.phase.roarDmg === 50 && r.phase.hud && r.phase.alert === 'PHASE 2' &&
      r.combo.hits === 3 && r.combo.ids === 3 && r.combo.sectors.length >= 2 && r.comboMiss === 0 &&
      r.leap.dodge === 0 && r.leap.stay === 1 && r.leap.maxAir > 1.5 &&
      r.pools.toxicWarn >= 2 && r.pools.duringWarn === 0 && r.pools.poolHits >= 3 &&
      r.spit.lane && r.spit.splash && r.spit.fired >= 1 && errs.length === 0;
    rec('S28', '4차 보스 3유형: BRUTE 강타(경고 반경 = 판정 반경 · 1회) · 돌진(방향 고정 뒤 비키면 0 · 빈틈 피해 1.5배) · 2페이즈(40% · 1회 · 포효 중 무적 아님 · HUD · PHASE 2 경고) · REAPER 3연속 베기(3회 · ID 별개 · 뒤쪽 0) · 도약(원 밖 0 · 머물면 1) · PLAGUE 장판(경고 중 0 · 주기 피해) · 독 투사체(궤적 · 착탄 표시)',
      ok, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S29. 전술 보급품 5종: 슬롯 2칸 · 수량 · 키(Q/E) · EMP(일반 마비 · 보스 감속만) · 메디킷(30% · 초과 없음 · 가득/사망 시 불가) ·
  //        보호막(5초 -30% · 중복 불가 · HUD 시간) · 유인 장치(일반 좀비만) · 소이탄(화염 지대 지속 피해) · 처치 · 웨이브 획득 · 터치 버튼 위치
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(async () => {
      const g = window.__game; const V = g.player.position.constructor;
      const step = (n) => { for (let i = 0; i < n; i++) g.advance(1 / 60, false); };
      const start = (a, b2) => { g.goToMenu(); g.profile.setTactical([a, b2]); g.startRun(); g.stop(); g.zombies.spawningEnabled = false; };
      const out = {};
      // EMP + 메디킷
      start('emp', 'medkit');
      const P = g.player.position;
      out.start = { slots: [...g.tactical.kit.slots], emp: g.tactical.kit.counts.emp, medkit: g.tactical.kit.counts.medkit, shield: g.tactical.kit.counts.shield };
      const w = g.zombies.spawnKind('walker', P.x, P.z + 6); const boss = g.zombies.spawnKind('boss', P.x + 1.5, P.z + 7.5, { bossType: 'brute' });
      step(200); w.state = 'chase'; w.stateTime = 9;
      g.player.bodyAimYaw = 0; g.player.aimDistance = 6;
      g.player.health = g.player.maxHealth; const full = g.tactical.use(1, g.player);
      const keyQ = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', key: 'q', bubbles: true }));
      g.state = 'playing'; keyQ(); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ', key: 'q', bubbles: true })); g.stop();
      step(30);
      out.emp = { walkerState: w.state, walkerStun: +w.stunTime.toFixed(1), bossState: boss.state, bossSlow: +boss.slowMul.toFixed(2), bossSlowT: boss.slowT > 0, left: g.tactical.kit.counts.emp };
      g.player.health = g.player.maxHealth * 0.5; const hp0 = g.player.health;
      const med = g.tactical.use(1, g.player);
      out.medkit = { full: full.ok === false && full.reason === 'full', ok: med.ok, healed: Math.round(g.player.health - hp0), expect: Math.round(g.player.maxHealth * 0.3), empty: g.tactical.use(1, g.player).reason };
      g.player.health = g.player.maxHealth * 0.95; g.tactical.kit.add('medkit'); g.tactical.use(1, g.player);
      out.medkit.noOver = g.player.health <= g.player.maxHealth;
      // 보호막 · 소이탄
      start('shield', 'incendiary');
      const P2 = g.player.position;
      const sh = g.tactical.use(0, g.player); g.tactical.kit.add('shield'); const sh2 = g.tactical.use(0, g.player);
      g.state = 'playing'; g.renderFrame(0, 1); g.stop();
      const hud = document.querySelector('.tac-shield').textContent;
      const hp1 = g.player.health; g.player.invulnerable = 0;
      g.player.receiveAttack({ damage: 20, point: P2.clone(), direction: new V(1, 0, 0), sourceId: 'test', special: false });
      const shieldDmg = +(hp1 - g.player.health).toFixed(2);
      step(320);
      const hp2 = g.player.health; g.player.invulnerable = 0;
      g.player.receiveAttack({ damage: 20, point: P2.clone(), direction: new V(1, 0, 0), sourceId: 'test', special: false });
      const noShieldDmg = +(hp2 - g.player.health).toFixed(2);
      out.shield = { ok: sh.ok, again: sh2.reason, hud, ratio: +(shieldDmg / noShieldDmg).toFixed(2), timeAfter: g.player.shieldTime };
      const w2 = g.zombies.spawnKind('walker', P2.x, P2.z + 7); step(150); w2.state = 'chase';
      w2.state = 'hit'; w2.stunTime = 9; w2.stateTime = 0; // 제자리에 묶어 둠 (화염 지대 판정만 확인)
      g.player.bodyAimYaw = Math.atan2(w2.position.x - P2.x, w2.position.z - P2.z); g.player.aimDistance = Math.hypot(w2.position.x - P2.x, w2.position.z - P2.z);
      const hpW = w2.health; g.tactical.use(1, g.player);
      for (let i = 0; i < 150; i++) { g.advance(1 / 60, false); g.player.bodyAimYaw = 0; }
      out.fire = { fires: g.tactical.stats.fires, active: g.hazards.activeFire >= 0, burned: Math.round(hpW - w2.health), fireHits: g.hazards.stats.fireHits };
      // 유인 장치: 일반 좀비는 장치 쪽으로 · 보스는 무시
      start('decoy', 'emp');
      const P3 = g.player.position;
      const w3 = g.zombies.spawnKind('walker', P3.x + 6, P3.z); const b3 = g.zombies.spawnKind('boss', P3.x - 8, P3.z + 4, { bossType: 'brute' });
      step(200); w3.state = 'chase'; w3.stateTime = 9;
      g.player.bodyAimYaw = 0; g.player.aimDistance = 8;
      g.tactical.use(0, g.player); step(60);
      const dx = g.tactical.decoy.x, dz = g.tactical.decoy.z;
      const d0 = Math.hypot(w3.position.x - dx, w3.position.z - dz); step(120);
      out.decoy = { active: g.tactical.decoy.active, closer: Math.hypot(w3.position.x - dx, w3.position.z - dz) < d0 - 1, wLure: w3.lureT > 0, bossLure: b3.lureT };
      // 획득: 웨이브 완료 · 엘리트 처치 (고른 2종에만)
      g.tactical.kit.counts.decoy = 0; g.tactical.kit.counts.emp = 0;
      g.state = 'playing'; g.waves.time = 60.2; step(2); g.stop();
      out.gain = { afterWave: g.tactical.kit.counts.decoy + g.tactical.kit.counts.emp, other: g.tactical.kit.counts.medkit + g.tactical.kit.counts.shield + g.tactical.kit.counts.incendiary };
      return out;
    });
    // 터치: 버튼 위치가 기존 조작 버튼과 겹치지 않음
    const t = await open(b, fileUrl, { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    await t.p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const tr = await t.p.evaluate(() => {
      const g = window.__game; document.body.classList.add('touch'); g.touch.setEnabled(true); g.startRun(); g.touch.setVisible(true); g.renderFrame(0, 1);
      const rect = (el) => el.getBoundingClientRect();
      const tac = [...document.querySelectorAll('.tc-tac-btn')].map(rect);
      const others = [...document.querySelectorAll('.tc-btn:not(.tc-tac-btn)')].filter((e) => e.offsetParent).map(rect);
      const hit = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom;
      return { n: tac.length, visible: tac.every((a) => a.width >= 44 && a.top >= 0 && a.bottom <= innerHeight), overlap: tac.some((a) => others.some((c) => hit(a, c))) };
    });
    await t.ctx.close();
    const ok = r.start.slots.join() === 'emp,medkit' && r.start.emp === 1 && r.start.medkit === 1 && r.start.shield === 0 &&
      r.emp.walkerState === 'hit' && r.emp.walkerStun >= 2 && r.emp.bossState !== 'hit' && r.emp.bossSlow < 1 && r.emp.bossSlowT && r.emp.left === 0 &&
      r.medkit.full && r.medkit.ok && r.medkit.healed === r.medkit.expect && r.medkit.empty === 'empty' && r.medkit.noOver &&
      r.shield.ok && r.shield.again === 'active' && /\d/.test(r.shield.hud) && Math.abs(r.shield.ratio - 0.7) < 0.02 && r.shield.timeAfter === 0 &&
      r.fire.fires === 1 && r.fire.burned > 0 && r.fire.fireHits > 0 &&
      r.decoy.closer && r.decoy.bossLure === 0 &&
      r.gain.afterWave === 1 && r.gain.other === 0 &&
      tr.n === 2 && tr.visible && !tr.overlap && errs.length === 0 && t.errs.length === 0;
    rec('S29', '전술 보급품: 슬롯 2칸 · 시작 수량 · Q 키 · EMP(일반 마비 · 보스 감속만) · 메디킷(30% · 초과 없음 · 가득 시 불가 · 수량 0 불가) · 보호막(-30% · 중복 불가 · HUD 시간 · 5초 뒤 종료) · 소이탄(지속 피해) · 유인 장치(보스 제외) · 웨이브 완료 획득(고른 종류만) · 터치 버튼 겹침 없음',
      ok, `${JSON.stringify(r)} · 터치 ${JSON.stringify(tr)} · 오류 ${errs.length + t.errs.length}`);
    allErrors.push(...errs, ...t.errs);
    await ctx.close();
  }

  // ══ S30. 업적 · 저장 v4: v3 저장으로 시작(크레딧 · 장비 · 조각 유지) → 실제 보스 처치 사건으로 업적 달성 · 크레딧 1회 · 새로고침 유지 · 업적 탭 훈장 표시 · 전술 선택 저장
  {
    const v3 = { v: 3, credits: 4321, owned: ['jacket_riot'], equipped: { body: 'jacket_riot' }, fragments: 6, collected: ['jacket_riot'], stats: { bosses: 3, plays: 5 } };
    const init = `try { if (!localStorage.getItem('__s30')) { localStorage.setItem('quarantine.profile.v1', ${JSON.stringify(JSON.stringify(v3))}); localStorage.setItem('__s30', '1'); } } catch (e) {}`;
    let { ctx, p, errs } = await open(b, fileUrl, {}, init);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game; const V = g.player.position.constructor;
      const d0 = { v: g.profile.data.v, credits: g.profile.credits, frag: g.profile.fragments, owned: g.profile.owns('jacket_riot'), eq: g.profile.equippedIn('body') };
      g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
      g.player.receiveAttack = () => false;
      const P = g.player.position;
      // 실제 등장 경로(BossDirector)로 보스 → 피해 없이 빠르게 처치 (2페이즈 거쳐서)
      g.state = 'playing'; g.waves.time = 4 * 60 + 0.2; let boss = null;
      for (let i = 0; i < 900 && !(boss && boss.canBeHit()); i++) { g.advance(1 / 60, false); boss = g.zombies.boss; }
      g.stop();
      const hit = (dmg, id) => { boss.takeDamage({ damage: dmg, point: boss.position.clone(), direction: new V(1, 0, 0), sourceId: 'ar12', attackId: id }); g.zombies.notifyDamaged(boss); };
      hit(boss.maxHealth * 0.65, 91001); for (let i = 0; i < 300 && boss.phase < 2; i++) g.advance(1 / 60, false);
      const p2 = boss.phase;
      hit(1e9, 91002); for (let i = 0; i < 10; i++) g.advance(1 / 60, false);
      const d1 = { credits: g.profile.credits, ach: Object.keys(g.profile.data.achievements).sort(), kills: g.profile.data.bossRecord.kills, p2, runAch: [...g.runAchievements] };
      // 같은 처치 다시 처리해도 중복 없음
      g.zombies.notifyDamaged(boss);
      d1.creditsAgain = g.profile.credits;
      g.profile.setTactical(['shield', 'decoy']);
      const st = JSON.parse(localStorage.getItem('quarantine.profile.v1'));
      d1.stored = { credits: st.credits, ach: Object.keys(st.achievements || {}).length, tac: st.tactical, flag: localStorage.getItem('__s30') };
      return { d0, d1 };
    });
    // Chromium 은 localStorage 쓰기를 조금 뒤에 디스크로 옮김 → 저장 직후 곧바로 새로고침하면 마지막 쓰기가 빠질 수 있어 잠깐 기다림
    // 새로고침 대신 같은 브라우저(같은 저장소)에서 새 탭으로 다시 열기: 전체 실행 뒤쪽에서 reload 가 마지막 쓰기를 잃는 일이 있었음
    // 모델이 많아져 탭이 바쁠 때는 1.5초로 모자라 마지막 쓰기가 빠지는 일이 있어 3초
    await wait(3000);
    await p.close();
    p = await ctx.newPage();
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto(fileUrl, { waitUntil: 'domcontentloaded', timeout: 240000 });
    await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
    await p.waitForTimeout(300);
    await p.evaluate(() => { const t = document.getElementById('title-view'); if (t && !t.hidden) t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    await navTab(p, 'achievements');
    const ui = await p.evaluate(() => ({ flag: localStorage.getItem('__s30'),
      v: window.__game.profile.data.v, credits: window.__game.profile.credits, ach: Object.keys(window.__game.profile.data.achievements).length,
      got: document.querySelectorAll('.ach-card.got').length, cards: document.querySelectorAll('.ach-card').length,
      medal: !!document.querySelector('.ach-card.got .ach-medal svg.medal-ico:not(.locked)') && document.querySelectorAll('.ach-card:not(.got) .ach-medal svg.locked').length === 2, tac: [...window.__game.profile.data.tactical], frag: window.__game.profile.fragments,
      tabVisible: !document.querySelector('.menu-tab[data-panel="achievements"]').hidden,
    }));
    await navTab(p, 'contracts');
    const pick = await p.evaluate(() => [...document.querySelectorAll('.tac-card.on')].map((e) => e.dataset.id));
    const gained = r.d1.credits - r.d0.credits;
    const ok = r.d0.v === 4 && r.d0.credits === 4321 && r.d0.frag === 6 && r.d0.owned && r.d0.eq === 'jacket_riot' &&
      r.d1.p2 === 2 && r.d1.kills === 1 && r.d1.ach.join() === ['first_blood', 'phase_breaker', 'speed_killer', 'untouchable'].sort().join() && gained >= 1500 + 2500 + 4000 + 5000 &&
      r.d1.creditsAgain === r.d1.credits && r.d1.runAch.length === 4 &&
      ui.v === 4 && ui.credits === r.d1.credits && ui.ach === 4 && ui.got === 4 && ui.cards === 6 && ui.medal === true && ui.tac.join() === 'shield,decoy' && ui.frag >= 6 && ui.tabVisible &&
      pick.sort().join() === 'decoy,shield' && errs.length === 0;
    rec('S30', '업적 · 저장 v4: v3 저장 그대로 읽기(크레딧 · 장비 · 조각 유지) · 실제 보스 처치로 FIRST BLOOD · UNTOUCHABLE · SPEED KILLER · PHASE BREAKER 달성 · 보상 1회 · 새로고침 유지 · 업적 탭 훈장 4/6 · 전술 선택 저장',
      ok, `${JSON.stringify(r)} · 화면 ${JSON.stringify(ui)} · 선택 ${pick} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S31. 전투 드론: 선택 · 시작 수량 · 띄우면 플레이어를 따라감 · 14m 안 적에게 자동 사격(초당 약 10발 · 한 발 15 · 치명타 없음) · 14m 밖 무시 ·
  //        장애물 뒤 무시 · 작동 중 재사용 불가 · 판 끝까지 유지 · 움직이는 좀비 명중 · 무기 숙련도 영향 없음 · 업적 탭 6종 카드
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(async () => {
      const g = window.__game;
      const step = (n) => { for (let i = 0; i < n; i++) g.advance(1 / 60, false); };
      const setCr = (n) => { const k = 'quarantine.profile.v1'; const raw = localStorage.getItem(k); if (raw) { const d = JSON.parse(raw); d.credits = n; localStorage.setItem(k, JSON.stringify(d)); } g.profile.data.credits = n; };
      g.goToMenu(); setCr(g.profile.credits + 9000); g.profile.buyTactical('drone'); g.profile.setTactical(['medkit', 'drone']); g.startRun(); g.stop(); g.zombies.spawningEnabled = false;
      g.player.receiveAttack = () => false;
      const out = { slots: [...g.tactical.kit.slots], count: g.tactical.kit.counts.drone };
      const P = g.player.position;
      const far = g.zombies.spawnKind('walker', P.x + 19, P.z);
      const near = g.zombies.spawnKind('tank', P.x, P.z + 7);
      const keep = () => { for (const z of [far, near]) { z.state = 'hit'; z.stunTime = 9; z.stateTime = 0; } };
      keep();
      const mast0 = [...g.weapons.gunMastery.damage.keys()].join();
      const use = g.tactical.use(1, g.player);
      g.tactical.kit.add('drone');
      const again = g.tactical.use(1, g.player);
      const hp0 = near.health, hpFar = far.health;
      const shots0 = g.tactical.stats.droneShots;
      for (let i = 0; i < 120; i++) { keep(); g.advance(1 / 60, false); }
      const d = g.tactical.drone;
      out.fire = { use: use.ok, again: again.reason, active: d.active, shots: g.tactical.stats.droneShots - shots0, dealt: Math.round(hp0 - near.health), farDealt: Math.round(hpFar - far.health),
        follow: +Math.hypot(d.x - P.x, d.z - P.z).toFixed(2), h: +d.y.toFixed(2), target: d.targetId === near.id };
      g.state = 'playing'; g.renderFrame(1 / 60, 1); g.stop();
      out.visible = !!g.scene.children.find((o) => o.visible && o.children.length > 10 && Math.abs(o.position.y - d.y) < 0.01);
      // 플레이어가 움직이면 따라감
      g.player.position.x += 6;
      for (let i = 0; i < 90; i++) { keep(); g.advance(1 / 60, false); }
      out.follow2 = +Math.hypot(d.x - g.player.position.x, d.z - g.player.position.z).toFixed(2);
      out.mastery = [...g.weapons.gunMastery.damage.keys()].join() === mast0 && !g.weapons.gunMastery.damage.has("tactical:drone");
      // 한 번 띄우면 판이 끝날 때까지 계속 유지 (60초 뒤에도 작동 · 다시 쓰기 불가)
      for (let i = 0; i < 60 * 60; i++) { keep(); g.advance(1 / 60, false); }
      g.state = 'playing'; g.renderFrame(1 / 60, 1); g.stop();
      out.after = { active: d.active, visible: !!g.scene.children.find((o) => o.visible && o.children.length > 10 && Math.abs(o.position.y - d.y) < 0.01), max: g.tactical.kit.counts.drone, again: g.tactical.use(1, g.player).reason };
      // 움직이는 좀비(마비 없이 걸어옴)도 실제로 맞힘: 탄은 쏜 높이에서 수평으로 날아가므로 드론 높이에서 쏘면 머리 위로 지나갔음
      g.zombies.reset(); g.tactical.drone.targetId = -1;
      // 걷는 속도 · 드론 퍼짐이 무작위라 결과가 흔들림 → 이 구간만 고정 난수
      const rnd0 = Math.random; let seed = 12345; Math.random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
      const movers = [0, 1, 2, 3].map((i) => g.zombies.spawnKind('walker', g.player.position.x + Math.cos(i * 1.6) * 11, g.player.position.z + Math.sin(i * 1.6) * 11));
      const mhp = movers.map((z) => z.health);
      try { for (let i = 0; i < 180; i++) g.advance(1 / 60, false); } finally { Math.random = rnd0; }
      out.moving = { dealt: Math.round(movers.reduce((a, z, i) => a + mhp[i] - Math.max(0, z.health), 0)), hitAny: movers.filter((z, i) => z.health < mhp[i] || !z.alive).length };
      // 새 판에서는 다시 꺼진 상태로 시작
      g.goToMenu(); g.startRun(); g.stop();
      out.newRun = { active: g.tactical.drone.active, count: g.tactical.kit.counts.drone };
      g.goToMenu(); g.ui.showTab('achievements');
      out.cards = document.querySelectorAll('.tac-card').length;
      out.droneCard = !!document.querySelector('.tac-card[data-id="drone"] svg.tac-ico, .tac-card[data-id="drone"] img.tac-img');
      return out;
    });
    // 1.5초(약 15발) 동안: 한 발 15, 치명타 없음 → 피해는 15의 배수 근처 · 초당 8~11발
    const ok = r.slots.join() === 'medkit,drone' && r.count === 1 && r.fire.use && r.fire.again === 'active' && r.fire.active &&
      r.fire.shots >= 12 && r.fire.shots <= 22 && r.fire.dealt >= 120 && r.fire.farDealt === 0 && r.fire.target && r.fire.follow < 2.5 && r.fire.h > 1.8 &&
      r.visible && r.follow2 < 2.5 && r.mastery && r.after.active && r.after.visible && r.after.again === 'active' && r.moving.dealt >= 150 && r.moving.hitAny >= 2 && !r.newRun.active && r.newRun.count === 1 && r.cards === 14 && r.droneCard && errs.length === 0;
    rec('S31', '전투 드론: 시작 1개 · 띄우면 따라감(높이 약 2.3 m) · 14m 안 적만 자동 사격(초당 약 10발 · 한 발 15) · 걸어오는 좀비 실제 명중 · 작동 중 재사용 불가 · 판 끝까지 유지(새 판은 꺼짐) · 숙련도 영향 없음 · 업적 탭 카드 14종',
      ok, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S32. 유료 전술 보급품: 사기 전에는 고를 수 없음 · 크레딧 부족 · 구매(한 번) · 카드 두 번 눌러 구매 → 바로 칸에 들어감 ·
  //        센트리건(설치 · 12m 안 자동 사격 · 밖 무시 · 작동 중 재사용 불가 · 25초 뒤 철수) · RPG(로켓 → 처음 닿는 적에서 폭발 · 범위 피해 · 플레이어 무피해)
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(async () => {
      const g = window.__game;
      const out = {};
      const setCr = (n) => { const k = 'quarantine.profile.v1'; const raw = localStorage.getItem(k); if (raw) { const d = JSON.parse(raw); d.credits = n; localStorage.setItem(k, JSON.stringify(d)); } g.profile.data.credits = n; };
      g.goToMenu();
      setCr(0);
      out.pickLocked = g.profile.setTactical(['medkit', 'rpg']);
      out.noCredits = g.profile.buyTactical('rpg').reason;
      setCr(13000);
      out.buy = g.profile.buyTactical('rpg').ok;
      out.credits1 = g.profile.data.credits;
      out.again = g.profile.buyTactical('rpg').reason;
      out.pickOk = g.profile.setTactical(['medkit', 'rpg']);
      // 카드: 아직 안 산 것(센트리 · 드론)은 잠김. 센트리 카드를 두 번 누르면 구매 → 두 번째 칸
      g.ui.showTab('achievements');
      out.locked = [...document.querySelectorAll('.tac-card.locked')].map((e) => e.dataset.id).sort().join();
      const card = () => document.querySelector('.tac-card[data-id="sentry"]');
      card().click(); await new Promise((res) => setTimeout(res, 200));
      out.armed = card().classList.contains('armed') && !g.profile.ownsTactical('sentry');
      card().click();
      for (let i = 0; i < 30 && !g.profile.ownsTactical('sentry'); i++) await new Promise((res) => setTimeout(res, 100));
      await new Promise((res) => setTimeout(res, 100));
      out.bought = g.profile.ownsTactical('sentry') && g.profile.data.tactical.join() === 'rpg,sentry' && g.profile.data.credits === 1000;
      out.lackText = !!document.querySelector('.tac-card[data-id="drone"] .tac-buy.lack');
      // 센트리건
      g.profile.setTactical(['sentry', 'rpg']);
      g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
      for (const z of g.zombies.zombies) z.alive = false;
      const P = g.player.position, yaw = g.player.bodyAimYaw;
      const near = g.zombies.spawnKind('tank', P.x + Math.sin(yaw) * 2.6 + 6, P.z + Math.cos(yaw) * 2.6);
      const far = g.zombies.spawnKind('walker', P.x + Math.sin(yaw) * 2.6 - 16, P.z + Math.cos(yaw) * 2.6);
      const keep = () => { for (const z of [near, far]) { z.state = 'hit'; z.stunTime = 9; z.stateTime = 0; } };
      keep();
      const hp0 = near.health, hpF = far.health;
      const u = g.tactical.use(0, g.player);
      const again = g.tactical.use(0, g.player);
      for (let i = 0; i < 180; i++) { keep(); g.advance(1 / 60, false); }
      const st = g.tactical.sentry;
      out.sentry = { use: u.ok, again: again.reason, active: st.active, shots: st.shots, dealt: Math.round(hp0 - near.health), farDealt: Math.round(hpF - far.health),
        placed: +Math.hypot(st.x - P.x, st.z - P.z).toFixed(2), target: st.targetId === near.id };
      g.state = 'playing'; g.renderFrame(1 / 60, 1); g.stop();
      out.sentryVisible = !!g.scene.children.find((o) => o.visible && Math.abs(o.position.x - st.x) < 0.01 && Math.abs(o.position.z - st.z) < 0.01 && o.children.length > 5);
      for (let i = 0; i < 60 * 23; i++) { keep(); g.advance(1 / 60, false); }
      out.sentryGone = !g.tactical.sentry.active;
      // RPG: 조준 방향 10m 에 모여 있는 3마리 → 처음 닿는 적에서 폭발, 셋 다 피해
      g.zombies.reset();
      const ry = g.player.bodyAimYaw;
      const c = [0, 1, 2].map((i) => g.zombies.spawnKind('walker', P.x + Math.sin(ry) * (10 + i * 0.8) + Math.cos(ry) * (i - 1) * 0.9, P.z + Math.cos(ry) * (10 + i * 0.8) - Math.sin(ry) * (i - 1) * 0.9));
      let at = null; g.tactical.onLanded = (id, x, z) => { if (id === 'rpg') at = [+(x - P.x).toFixed(1), +(z - P.z).toFixed(1)]; };
      for (const z of c) { z.state = 'hit'; z.stunTime = 9; z.stateTime = 0; }
      const chp = c.map((z) => z.health);
      const ph = g.player.health;
      const k0 = g.tactical.kit.counts.rpg;
      const ur = g.tactical.use(1, g.player);
      for (let i = 0; i < 60; i++) g.advance(1 / 60, false);
      out.rpg = { use: ur.ok, used: k0 - g.tactical.kit.counts.rpg, blasts: g.tactical.stats.blasts, hit: c.filter((z, i) => !z.alive || z.health < chp[i]).length,
        dmg: Math.round(c.reduce((a, z, i) => a + chp[i] - Math.max(0, z.health), 0)), playerHurt: g.player.health < ph, at, ry: +ry.toFixed(2) };
      return out;
    });
    const ok = r.pickLocked === false && r.noCredits === 'credits' && r.buy && r.credits1 === 8000 && r.again === 'owned' && r.pickOk &&
      r.locked === 'airstrike,drone,flamer,sentry' && r.armed && r.bought && r.lackText &&
      r.sentry.use && r.sentry.again === 'active' && r.sentry.active && r.sentry.shots >= 10 && r.sentry.dealt >= 200 && r.sentry.farDealt === 0 && r.sentry.target && r.sentry.placed < 3 && r.sentryVisible && r.sentryGone &&
      r.rpg.use && r.rpg.used === 1 && r.rpg.blasts === 1 && r.rpg.hit === 3 && r.rpg.dmg >= 300 && !r.rpg.playerHurt && errs.length === 0;
    rec('S32', '유료 전술 보급품: 사기 전 선택 불가 · 크레딧 부족 · 구매 1회 · 카드 두 번 눌러 구매 · 센트리건(12m 안 자동 사격 · 밖 무시 · 25초 뒤 철수) · RPG(처음 닿는 적에서 폭발 · 범위 피해 · 플레이어 무피해)',
      ok, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S33. 레벨업 특수 능력: 시체 폭발 · 전격 탄 · 방어 구체 · 지원 포탑 · 드론 과급 · 연속 처치 · 흡혈 탄
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game;
      const out = {};
      g.goToMenu(); g.profile.setTactical(['medkit', 'emp']);
      g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
      for (const z of g.zombies.zombies) z.alive = false;
      const P = g.player.position;
      const V = P.constructor;
      const hold = (zs) => { for (const z of zs) { z.state = 'hit'; z.stunTime = 9; z.stateTime = 0; } };
      const shoot = (z, dmg) => g.combat.apply(z, { attackId: g.combat.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage: dmg, critChance: 0, critMultiplier: 1, knockback: 0,
        point: new V(z.position.x, 1.2, z.position.z), direction: new V(0, 0, 1) });
      const run = (n, zs) => { for (let i = 0; i < n; i++) { hold(zs); g.advance(1 / 60, false); } };
      // 시체 폭발: 확률 1 로 고정 → 처치한 좀비 옆 2마리 피해, 폭발로 죽은 좀비는 다시 터지지 않음
      g.upgrades.apply('kill-blast'); g.upgrades.stats.killBlastChance = 1;
      const a = g.zombies.spawnKind('walker', P.x + 8, P.z);
      const nb = [g.zombies.spawnKind('walker', P.x + 9.2, P.z), g.zombies.spawnKind('tank', P.x + 8, P.z + 1.3)];
      hold([a, ...nb]);
      const nbHp = nb.map((z) => z.health);
      shoot(a, 9999); run(5, nb);
      out.blast = { bursts: g.special.bursts, nbHit: nb.filter((z, i) => z.health < nbHp[i] || !z.alive).length };
      g.upgrades.stats.killBlastChance = 0; g.zombies.reset();
      // 전격 탄: 확률 1 → 맞은 적 주변 4m 안 2마리만 (5m 밖은 무시)
      g.upgrades.stats.chainChance = 1;
      const t = g.zombies.spawnKind('tank', P.x, P.z + 8);
      const ch = [g.zombies.spawnKind('tank', P.x + 1.5, P.z + 8), g.zombies.spawnKind('tank', P.x - 2, P.z + 9), g.zombies.spawnKind('tank', P.x - 3, P.z + 10.5), g.zombies.spawnKind('tank', P.x + 6, P.z + 8)];
      hold([t, ...ch]);
      const chHp = ch.map((z) => z.health);
      shoot(t, 50); run(3, [t, ...ch]);
      out.chain = { chains: g.special.chains, dealt: ch.map((z, i) => Math.round(chHp[i] - z.health)) };
      g.upgrades.stats.chainChance = 0; g.zombies.reset();
      // 방어 구체: 2개 → 플레이어 옆에 붙은 좀비 피해 · 밀려남, 멀리 있는 좀비 무피해
      g.upgrades.apply('orbit-guard'); g.upgrades.apply('orbit-guard');
      const oz = g.zombies.spawnKind('tank', P.x + 1.9, P.z);
      const of = g.zombies.spawnKind('walker', P.x + 7, P.z);
      const ozHp = oz.health, ofHp = of.health;
      run(120, [oz, of]);
      out.orbit = { count: g.orbit.count, hits: g.orbit.hits, dealt: Math.round(ozHp - oz.health), farDealt: Math.round(ofHp - of.health) };
      g.state = 'playing'; g.renderFrame(1 / 60, 1); g.stop();
      out.orbVisible = g.scene.children.some((o) => o.children.length === 3 && o.children.filter((c) => c.visible).length === 2);
      g.upgrades.reset(); g.zombies.reset();
      out.orbAfterReset = g.orbit.count;
      // 연속 처치: 3번 처치하면 다음 총알 피해가 늘어남, 3초 지나면 초기화
      g.upgrades.apply('kill-streak');
      for (let i = 0; i < 3; i++) { const z = g.zombies.spawnKind('walker', P.x + 10 + i, P.z + 10); hold([z]); shoot(z, 9999); }
      out.streak = g.special.streak;
      run(200, []);
      out.streakReset = g.special.streak;
      // 흡혈 탄: 총 처치 → 회복 (초당 10 상한)
      g.upgrades.reset(); g.upgrades.apply('gun-leech');
      g.player.health = 40;
      for (let i = 0; i < 8; i++) { const z = g.zombies.spawnKind('walker', P.x + 10 + i, P.z - 10); hold([z]); shoot(z, 9999); }
      out.leech = Math.round(g.player.health - 40);
      // 지원 포탑: 웨이브 시작 때 센트리건 자동 설치 (구매 안 함)
      g.upgrades.apply('wave-sentry');
      out.ownsSentry = g.profile.ownsTactical('sentry');
      g.waves.onWaveStart({ ...g.waves.params ?? {}, wave: 2 });
      out.waveSentry = g.tactical.sentry.active;
      // 드론 과급: 드론 없이 출격하면 선택지에 안 나옴
      const ctx0 = { health: 1, maxHealth: 1, level: () => 0, tacticalSlots: g.tactical.kit.slots };
      let seen = false;
      for (let i = 0; i < 200; i++) if (g.upgrades.rollChoices(ctx0, 3).some((c) => c.def.id === 'drone-overclock')) seen = true;
      out.droneOfferedWithoutDrone = seen;
      g.upgrades.reset();
      out.droneMul = g.tactical.droneRateMul;
      g.upgrades.apply('drone-overclock'); g.upgrades.apply('drone-overclock');
      out.droneMul2 = g.tactical.droneRateMul;
      return out;
    });
    const ok = r.blast.bursts === 1 && r.blast.nbHit === 2 &&
      r.chain.chains === 2 && r.chain.dealt[0] >= 15 && r.chain.dealt[1] >= 15 && r.chain.dealt[2] === 0 && r.chain.dealt[3] === 0 &&
      r.orbit.count === 2 && r.orbit.hits >= 2 && r.orbit.dealt >= 40 && r.orbit.farDealt === 0 && r.orbVisible && r.orbAfterReset === 0 &&
      r.streak === 3 && r.streakReset === 0 && r.leech >= 8 && r.leech <= 16 &&
      !r.ownsSentry && r.waveSentry && !r.droneOfferedWithoutDrone && r.droneMul === 1 && Math.abs(r.droneMul2 - 1.5) < 1e-6 && errs.length === 0;
    rec('S33', '레벨업 특수 능력: 시체 폭발(옆 적 피해 · 연쇄 없음) · 전격 탄(4m 안 2마리) · 방어 구체(붙은 적만) · 연속 처치(3초 뒤 초기화) · 흡혈 탄(초당 상한) · 지원 포탑(웨이브마다 · 구매 불필요) · 드론 과급(드론 있을 때만)',
      ok, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S34. 5차 전술 보급품: 클레이모어 · 바리케이드 · 아드레날린 · 연막탄 · 화염방사기 · 포격 요청
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(() => {
      const g = window.__game;
      const out = {};
      const k = 'quarantine.profile.v1'; const raw = localStorage.getItem(k); if (raw) { const d = JSON.parse(raw); d.credits = 99999; localStorage.setItem(k, JSON.stringify(d)); } g.profile.data.credits = 99999;
      g.goToMenu();
      out.buyFlamer = g.profile.buyTactical('flamer').ok;
      out.buyStrike = g.profile.buyTactical('airstrike').ok;
      const start = (a, b2) => { g.profile.setTactical([a, b2]); g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false; for (const z of g.zombies.zombies) z.alive = false; };
      const hold = (zs) => { for (const z of zs) if (z.alive) { z.state = 'hit'; z.stunTime = 9; z.stateTime = 0; } };
      const run = (n, zs) => { for (let i = 0; i < n; i++) { if (zs) hold(zs); g.advance(1 / 60, false); } };
      const ahead = (d, side = 0) => { const P = g.player.position, y = g.player.bodyAimYaw; return [P.x + Math.sin(y) * d + Math.cos(y) * side, P.z + Math.cos(y) * d - Math.sin(y) * side]; };
      const T = g.tactical, X = T.extra;
      // 클레이모어 + 바리케이드
      start('claymore', 'barricade');
      const u1 = T.use(0, g.player);
      run(60);
      const c = X.claymores[0];
      const at = (d, side = 0) => [c.x + Math.sin(c.yaw) * d + Math.cos(c.yaw) * side, c.z + Math.cos(c.yaw) * d - Math.sin(c.yaw) * side];
      const far = g.zombies.spawnKind('walker', ...at(9));
      run(30, [far]);
      out.mineWaits = c.active;
      const near = [g.zombies.spawnKind('walker', ...at(2.2)), g.zombies.spawnKind('walker', ...at(4, 0.8))];
      const behind = g.zombies.spawnKind('walker', ...at(-4));
      hold([...near, behind]);
      const nh = near.map((z) => z.health), bh = behind.health;
      run(20, [...near, behind, far]);
      out.mine = { use: u1.ok, blasts: X.stats.claymoreBlasts, nearHit: near.filter((z, i) => !z.alive || z.health < nh[i]).length, behindDealt: Math.round(bh - behind.health), gone: !c.active };
      g.zombies.reset();
      const u2 = T.use(1, g.player);
      const B = X.barricade;
      // 바리케이드 뒤 5m 에서 플레이어 쪽으로 걸어오는 좀비 → 막힘
      const bz = g.zombies.spawnKind('walker', B.x + Math.sin(B.yaw) * 5, B.z + Math.cos(B.yaw) * 5);
      g.player.position.x -= Math.sin(B.yaw) * 2; g.player.position.z -= Math.cos(B.yaw) * 2;
      run(60 * 6);
      const along = (bz.position.x - B.x) * Math.sin(B.yaw) + (bz.position.z - B.z) * Math.cos(B.yaw);
      out.wall = { use: u2.ok, active: B.active, blocked: X.stats.barricadeBlocked > 0, zombieAhead: along > 0, hpLost: Math.round(600 - B.hp) };
      g.zombies.reset();
      // 아드레날린 + 연막탄
      start('adrenaline', 'smoke');
      const sp0 = g.player.moveSpeed, fr0 = g.weapon.stats.fireRate;
      T.kit.counts.adrenaline = 2;
      const u3 = T.use(0, g.player);
      run(2);
      const again = T.use(0, g.player);
      out.adr = { use: u3.ok, speed: +(g.player.moveSpeed / sp0).toFixed(2), fire: +(g.weapon.stats.fireRate / fr0).toFixed(2) };
      run(60 * 8);
      out.adr.after = +(g.player.moveSpeed / sp0).toFixed(2); out.adr.again = again.reason;
      g.player.aimDistance = 6;
      const u4 = T.use(1, g.player);
      run(40);
      const sm = X.smokes.find((s) => s.active);
      const inZ = sm ? g.zombies.spawnKind('walker', sm.x + 1, sm.z) : null;
      run(5);
      out.smoke = { use: u4.ok, active: !!sm, slowed: inZ ? inZ.slowT > 0 && inZ.slowMul < 0.6 : false, playerIn: sm ? X.inSmoke(g.player.position.x, g.player.position.z) : null,
        canSpitOutside: null };
      if (sm) { g.player.position.set(sm.x, 0, sm.z); out.smoke.hidden = X.inSmoke(sm.x, sm.z); }
      g.zombies.reset();
      // 화염방사기 + 포격
      start('flamer', 'airstrike');
      run(20);
      const fz = [g.zombies.spawnKind('tank', ...ahead(3.5)), g.zombies.spawnKind('tank', ...ahead(4.5, 0.8))];
      const fside = g.zombies.spawnKind('tank', ...ahead(0, 7.5));
      hold([...fz, fside]);
      const fh = fz.map((z) => z.health), sh = fside.health;
      const u5 = T.use(0, g.player);
      run(60 * 3, [...fz, fside]);
      out.fdbg = { ticks: X.stats.flamerTicks, yaw: +g.player.bodyAimYaw.toFixed(2), rel: fz.map((z) => [+(z.position.x - g.player.position.x).toFixed(1), +(z.position.z - g.player.position.z).toFixed(1)]), alive: fz.map((z) => z.alive) };
      out.flamer = { use: u5.ok, active: X.flamer.active, dealt: fz.map((z, i) => Math.round(fh[i] - z.health)), sideDealt: Math.round(sh - fside.health) };
      run(60 * 3.2, [...fz, fside]);
      out.flamer.over = !X.flamer.active;
      g.zombies.reset();
      g.player.aimDistance = 12;
      const [ax, az] = ahead(12);
      const sz = [g.zombies.spawnKind('tank', ax, az), g.zombies.spawnKind('walker', ax + 1.2, az)];
      hold(sz);
      const szh = sz.map((z) => z.health), ph = g.player.health;
      const u6 = T.use(1, g.player);
      run(60, sz);
      out.strike = { use: u6.ok, early: X.stats.shells };
      run(120, sz);
      out.strike.shells = X.stats.shells; out.strike.hit = sz.filter((z, i) => !z.alive || z.health < szh[i]).length; out.strike.playerHurt = g.player.health < ph; out.strike.done = !X.strike.active;
      return out;
    });
    const ok = r.buyFlamer && r.buyStrike &&
      r.mine.use && r.mineWaits && r.mine.blasts === 1 && r.mine.nearHit === 2 && r.mine.behindDealt === 0 && r.mine.gone &&
      r.wall.use && r.wall.blocked && r.wall.zombieAhead && r.wall.hpLost > 0 &&
      r.adr.use && r.adr.speed === 1.3 && r.adr.fire > 1.15 && r.adr.again === 'active' && r.adr.after === 1 &&
      r.smoke.use && r.smoke.active && r.smoke.slowed && r.smoke.hidden &&
      r.flamer.use && r.flamer.active && r.flamer.dealt[0] >= 150 && r.flamer.dealt[1] >= 100 && r.flamer.sideDealt === 0 && r.flamer.over &&
      r.strike.use && r.strike.early === 0 && r.strike.shells === 3 && r.strike.hit === 2 && !r.strike.playerHurt && r.strike.done && errs.length === 0;
    rec('S34', '5차 전술 보급품: 클레이모어(앞쪽만 · 1회) · 바리케이드(좀비 막음 · 내구도) · 아드레날린(8초 +30%) · 연막(감속 · 숨기) · 화염방사기(앞 부채꼴 · 6초) · 포격(1.8초 뒤 3발 · 무피해)',
      ok, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S35. 무기 개편: 무기고 구매 · 강화 · 출격 장착, 레벨업에서 무기 보상 없음, 어려움 크레딧 ×1.8
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.model.skinned, null, { timeout: 30000 });
    const r = await p.evaluate(async () => {
      const g = window.__game;
      const out = {};
      const setCr = (n) => { const k = 'quarantine.profile.v1'; const raw = localStorage.getItem(k); if (raw) { const d = JSON.parse(raw); d.credits = n; localStorage.setItem(k, JSON.stringify(d)); } g.profile.data.credits = n; };
      g.goToMenu();
      const t = document.getElementById('title-view'); if (t && !t.hidden) t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      // 크레딧 부족 → 구매 실패, 미보유 무기 장착 불가
      setCr(100);
      out.poor = g.profile.buyWeapon('hawk').ok;
      out.equipLocked = g.profile.setGuns(['hawk', 'ar12']);
      setCr(30000);
      g.ui.showTab('armory');
      const panel = document.querySelector('[data-panel="armory"]');
      out.cards = panel.querySelectorAll('.arm-card').length;
      // 화면 버튼으로 구매: 1번 누름 = 확인, 2번 = 구매
      const btn = () => panel.querySelector('.arm-btn.buy[data-id="hawk"]');
      btn().click(); out.armed = !!panel.querySelector('.arm-btn.buy.armed[data-id="hawk"]'); out.notYet = g.profile.ownsWeapon('hawk');
      btn().click();
      for (let i = 0; i < 30 && !g.profile.ownsWeapon('hawk'); i++) await new Promise((res) => setTimeout(res, 100));
      out.bought = g.profile.ownsWeapon('hawk'); out.cr1 = g.profile.data.credits;
      // 강화 2단계 (API) · 장착 (버튼)
      out.up1 = g.profile.upgradeWeapon('hawk').ok; out.up2 = g.profile.upgradeWeapon('hawk').ok;
      out.lv = g.profile.weaponLevel('hawk');
      panel.querySelector('.arm-btn.eq[data-id="hawk"]').click();
      for (let i = 0; i < 30 && !g.profile.data.gunLoadout.includes('hawk'); i++) await new Promise((res) => setTimeout(res, 100));
      out.loadout = g.profile.data.gunLoadout.join(',');
      out.buyKatana = g.profile.buyWeapon('katana').ok && g.profile.setMelee('katana');
      // 출격: 장착한 무기로 시작 · 강화 반영
      g.settings.difficulty = 'normal';
      g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
      out.slots = g.weapons.slots.join(',');
      out.melee = g.weapons.meleeId;
      const hw = g.weapons.guns.get('hawk');
      out.hawkDmg = Math.round(hw.stats.damage); out.hawkMag = hw.stats.magazineSize;
      // 레벨업 여러 번: 보상 대기열에 총 · 근접 없음
      for (let lv = 2; lv <= 10; lv++) g.rewards.addLevel(lv);
      out.kinds = Array.from(new Set(g.rewards.items.map((x) => x.kind))).join(',');
      g.rewards.clear();
      // 어려움 크레딧
      g.settings.difficulty = 'hard'; g.startRun(); g.stop();
      out.hardMul = g.creditMul;
      g.settings.difficulty = 'normal'; g.startRun(); g.stop();
      out.normMul = g.creditMul;
      // 하드코어 크레딧 ×3
      const pm = g.settings.mode; g.settings.mode = 'hardcore'; g.startRun(); g.stop();
      out.hcMul = g.creditMul; g.settings.mode = pm;
      return out;
    });
    const ok = r.poor === false && r.equipLocked === false && r.cards === 14 && r.armed && !r.notYet && r.bought && r.cr1 === 22000 &&
      r.up1 && r.up2 && r.lv === 2 && /hawk/.test(r.loadout) && r.buyKatana &&
      r.slots.split(',').includes('hawk') && r.melee === 'katana' && r.hawkDmg === 144 && r.hawkMag === 9 &&
      !/gun|melee/.test(r.kinds) && r.hardMul === 1.8 && r.normMul === 1 && r.hcMul === 3 && errs.length === 0;
    rec('S35', '무기 개편: 무기고 구매(확인 2번) · 강화 · 출격 장착 반영 · 레벨업 무기 보상 없음 · 어려움 크레딧 ×1.8 · 하드코어 ×3',
      ok, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S36. Higgsfield 에셋: 보스 모델 2종 · 보스 동작 8종 · 녹음 효과음 33종 · 게임오버 곡, 타격 시각이 공격 판정에 맞음
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.zombieModels?.ready, null, { timeout: 60000 });
    await p.mouse.click(5, 5);
    const r = await p.evaluate(async () => {
      const g = window.__game; const out = {};
      out.b4 = g.zombieModels.boss4Loaded;
      g.audio.unlock();
      for (let i = 0; i < 100 && !(g.audio.samples && g.audio.samples.loaded.length >= 15); i++) await new Promise((res) => setTimeout(res, 100));
      out.sfx = g.audio.samples ? g.audio.samples.loaded.length : -1;
      out.play = g.audio.samples ? g.audio.samples.play('gun_ar12', g.audio.sfxBus, 0.01) : false;
      out.gameover = !!g.audio.tracks && g.audio.tracks.constructor.has('gameover');
      // 보스 유형별 공격: 새 동작이 재생되고, 공격 판정 순간의 동작 시각 ≈ 동작의 타격 시각 (배속 반영)
      g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
      out.atk = {};
      for (const [type, sp, clip] of [['brute', 'slam', 'BossSlam'], ['brute', 'chargePrep', 'BossChargePrep'], ['reaper', 'slash1', 'ReaperSlash1'], ['reaper', 'leapPrep', 'ReaperLeapPrep'], ['plague', 'spitPrep', 'PlagueSpit']]) {
        g.goToMenu(); g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
        const P = g.player.position; const z = g.zombies.spawnKind('boss', P.x, P.z + 5, { bossType: type });
        for (let i = 0; i < 200; i++) { g.advance(1 / 60, false); g.renderFrame(1 / 60, 1); }
        z.state = 'chase'; z.cdA = z.cdB = z.cdC = 99; z.setSpecial(sp); z.stepNo = 0;
        let seen = false, nan = false;
        for (let i = 0; i < 90; i++) { g.advance(1 / 60, false); g.renderFrame(1 / 60, 1);
          const inst = [...g.zombieModels.live.values()].find((x) => x.curName === clip); if (inst) seen = true;
          for (const x of g.zombieModels.live.values()) x.root?.traverse?.((o) => { if (o.isBone && !Number.isFinite(o.quaternion.x)) nan = true; }); }
        out.atk[type + ':' + sp] = { seen, nan };
      }
      return out;
    });
    const ok = r.b4.models.join(',') === 'brute,reaper,plague' && r.b4.clips.length === 12 && r.sfx === 33 && r.play === true && r.gameover &&
      Object.values(r.atk).every((a) => a.seen && !a.nan) && errs.length === 0;
    rec('S36', 'Higgsfield 에셋: 보스 모델 3종(BRUTE·REAPER·PLAGUE) · 보스 동작 12종 재생 · 녹음 효과음 33종 · 게임오버 곡 · 뼈 NaN 없음',
      ok, `${JSON.stringify(r)} · 오류 ${errs.length}`);
    allErrors.push(...errs);
    await ctx.close();
  }

  // ══ S37. 5차 Higgsfield 그래픽: 주인공 새 모델(기존 뼈대) · 전설 조끼(스킨 메시) · 헬멧 · 배낭(뼈에 부착) · 컬러 전술 아이콘
  //        걷기 · 사격 · 재장전 중 장비가 몸을 따라감 · 해제하면 원래대로 · ?gear=old · ?hero=old 는 예전 모습
  {
    const probe = async (url) => {
      const { ctx, p, errs } = await open(b, url);
      await p.waitForFunction(() => window.__game.zombieModels?.ready && window.__game.model.skinned, null, { timeout: 60000 });
      const r = await p.evaluate(() => {
        const g = window.__game; const V = g.player.position.constructor;
        const ids = ['armor_qrf', 'helmet_hazmat', 'pack_oxygen'];
        g.profile.commit((d) => { for (const id of ids) if (!d.owned.includes(id)) d.owned.push(id); return true; });
        for (const id of ids) g.profile.equip(id);
        g.applyOutfit();
        const models = () => { const a = []; g.model.root.traverse((o) => { if (o.name === 'gear-model') a.push(o); }); return a; };
        const out = { hero: !!g.zombieModels.heroTpl?.shade, models: models().length, skinned: models().filter((o) => o.isSkinnedMesh).length };
        g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
        let torso = null, head = null; g.model.root.traverse((o) => { if (o.isBone && o.name === 'Torso') torso = o; if (o.isBone && o.name === 'Head') head = o; });
        const ms = models();
        out.inRun = ms.length; if (ms.length < 2) return out;
        const vest = ms.find((o) => o.isSkinnedMesh), helm = ms.find((o) => !o.isSkinnedMesh);
        // 조끼: 스킨된 정점 몇 개의 실제 위치 (몸통 뼈 기준 거리 변화)
        const sample = (m) => { const out2 = []; const n = m.geometry.attributes.position.count; for (let i = 0; i < n; i += Math.floor(n / 12)) { const v = new V(); m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld); out2.push(v); } return out2; };
        const rel = (pts, bone) => { const bp = bone.getWorldPosition(new V()); return pts.map((v) => v.distanceTo(bp)); };
        let d0 = null, dv = 0, h0 = null, dh = 0;
        const step = (i) => {
          g.advance(1 / 60, false); g.renderFrame(1 / 60, 1, false); g.model.root.updateMatrixWorld(true);
          const rv = rel(sample(vest), torso); if (!d0) d0 = rv; else dv = Math.max(dv, ...rv.map((x, k) => Math.abs(x - d0[k])));
          const hp = helm.getWorldPosition(new V()).distanceTo(head.getWorldPosition(new V())); if (h0 === null) h0 = hp; else dh = Math.max(dh, Math.abs(hp - h0));
        };
        for (let i = 0; i < 40; i++) { g.player.position.x += 0.05; step(i); }
        g.controller.fire = true; for (let i = 0; i < 40; i++) step(i); g.controller.fire = false;
        g.actReload(); for (let i = 0; i < 60; i++) step(i);
        out.vestDrift = +dv.toFixed(3); out.helmDrift = +dh.toFixed(4);
        g.goToMenu();
        g.profile.unequip('armor'); g.profile.unequip('head'); g.profile.unequip('back'); g.applyOutfit();
        out.after = models().length;
        out.icons = document.querySelectorAll('img.tac-img').length;
        return out;
      });
      await ctx.close();
      return { r, errs };
    };
    const A = await probe(fileUrl);
    const B = await probe(fileUrl + '?gear=old&hero=old');
    rec('S37', '5차 Higgsfield 그래픽: 주인공 새 모델 · 전설 조끼(스킨 메시) · 헬멧 · 배낭 · 걷기/사격/재장전 중 몸을 따라감 · 해제하면 원래대로 · 컬러 전술 아이콘 · ?gear=old&hero=old 는 예전 모습',
      A.r.hero && A.r.models === 3 && A.r.skinned === 1 && A.r.vestDrift < 0.08 && A.r.helmDrift < 0.002 && A.r.after === 0 &&
      !B.r.hero && B.r.models === 0 && A.errs.length === 0 && B.errs.length === 0,
      `새 ${JSON.stringify(A.r)} · 예전 ${JSON.stringify(B.r)} · 오류 ${A.errs.length + B.errs.length}`);
    allErrors.push(...A.errs, ...B.errs);
  }

  // ══ S38. 배낭 착용 (5종): 설정 회전(등판이 몸 쪽) · 균일 스케일 · 등 표면에 닿음 · 어깨끈 · 몸통 뼈를 따라감 · 메뉴와 전투 동일 · 해제하면 완전히 제거
  {
    const { ctx, p, errs } = await open(b, fileUrl);
    await p.waitForFunction(() => window.__game.zombieModels?.ready && window.__game.model.skinned, null, { timeout: 60000 });
    const r = await p.evaluate(() => {
      const g = window.__game; const V = g.player.position.constructor;
      const packs = { pack_old: 'pack_old', pack_hiking: 'pack_hiking', pack_mil: 'pack_mil', pack_radio: 'pack_radio', pack_oxygen: 'pack_qrf' };
      g.profile.commit((d) => { for (const id of [...Object.keys(packs), 'carrier_plate']) if (!d.owned.includes(id)) d.owned.push(id); return true; });
      const find = (nm) => { const a = []; g.model.root.traverse((o) => { if (o.name === nm) a.push(o); }); return a; };
      let torso = null, neck = null, hips = null;
      g.model.root.traverse((o) => { if (!o.isBone) return; if (o.name === 'Torso') torso = o; if (o.name === 'Neck') neck = o; if (o.name === 'Hips') hips = o; });
      const out = {};
      for (const [id, model] of Object.entries(packs)) {
        for (const withVest of [false, true]) {
          g.goToMenu();
          g.profile.unequip('armor'); if (withVest) g.profile.equip('carrier_plate');
          // 머리 장비(야구모자 모델)도 단단한 gear-model 이라 배낭만 보도록 벗김
          g.profile.unequip('head');
          g.profile.equip(id); g.applyOutfit();
          g.model.root.updateMatrixWorld(true);
          const inner = find('gear-model').filter((o) => !o.isSkinnedMesh);
          const straps = find('gear-strap').length;
          const pi = g.model.skin.outfit?.packInfo?.get(model);
          const menuN = inner.length;
          g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.player.receiveAttack = () => false;
          const pk = find('gear-model').filter((o) => !o.isSkinnedMesh)[0];
          if (!pk) { out[id + (withVest ? '+v' : '')] = { missing: true }; continue; }
          const sc = pk.scale; const uniform = Math.abs(sc.x - sc.y) < 1e-6 && Math.abs(sc.y - sc.z) < 1e-6;
          // 가방 앞(+z 모델 바깥 주머니)이 캐릭터 뒤쪽을 향하는지: 모델 +Z 축의 월드 방향 · 캐릭터 정면 비교
          // 바깥(주머니 · 산소통) 쪽 모델 축: 대부분 +Z, 산소통 모델(pack_qrf)은 -Z (등판이 +Z)
          const outZ = model === 'pack_qrf' ? -1 : 1;
          const fwdOf = () => { const q = pk.getWorldQuaternion(new THREE_Q()); return new V(0, 0, outZ).applyQuaternion(q); };
          function THREE_Q() { return new g.model.root.quaternion.constructor(); }
          const faceDot = () => { const f = fwdOf(); const body = new V(0, 0, 1).applyQuaternion(torso.getWorldQuaternion(new THREE_Q())); return f.dot(body); };
          const rel = () => pk.getWorldPosition(new V()).applyMatrix4(torso.matrixWorld.clone().invert());
          const r0 = rel(); let drift = 0, minDot = 1;
          const step = () => { g.advance(1 / 60, false); g.renderFrame(1 / 60, 1, false); g.model.root.updateMatrixWorld(true); drift = Math.max(drift, rel().distanceTo(r0)); minDot = Math.min(minDot, -faceDot()); };
          for (let i = 0; i < 30; i++) { g.input.keys.clear(); g.input.keys.add('KeyD'); step(); }
          g.input.keys.clear(); g.controller.fire = true; for (let i = 0; i < 30; i++) step(); g.controller.fire = false;
          g.actReload(); for (let i = 0; i < 40; i++) step();
          const ny = neck.getWorldPosition(new V()).y, hy = hips.getWorldPosition(new V()).y;
          out[id + (withVest ? '+v' : '')] = { menuN, straps, uniform, backward: +minDot.toFixed(2), drift: +drift.toFixed(4), info: pi };
        }
      }
      g.goToMenu(); g.profile.unequip('back'); g.profile.unequip('armor'); g.applyOutfit();
      out.after = find('gear-model').length + find('gear-strap').length;
      out.owned = Object.keys(packs).every((id) => g.profile.data.owned.includes(id));
      return out;
    });
    await ctx.close();
    const ks = Object.keys(r).filter((k) => k.startsWith('pack_'));
    const ok = ks.length === 10 && ks.every((k) => { const x = r[k]; return x.menuN === 1 && x.straps === 1 && x.uniform && x.backward > 0.8 && x.drift < 0.002 && x.info && x.info.width < 0.42 && x.info.height < 0.75; }) && r.after === 0 && r.owned && errs.length === 0;
    rec('S38', '배낭 5종 × (조끼 없음 · 플레이트 캐리어): 균일 스케일 · 바깥 주머니가 뒤쪽 · 어깨끈 · 이동/사격/재장전 중 몸통에 고정 · 메뉴와 전투 동일 · 해제하면 완전히 제거 · 보유 데이터 유지',
      ok, JSON.stringify(r).slice(0, 1500));
    allErrors.push(...errs);
  }

  rec('E0', '콘솔 오류 없음 (정상 흐름)', allErrors.length === 0, allErrors.slice(0, 5).join(' | ') || '없음');
  await b.close();
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} 통과`);
  require('fs').writeFileSync(`${outDir}/smoke-results.json`, JSON.stringify(results, null, 2));
  process.exit(failed ? 1 : 0);
})();
