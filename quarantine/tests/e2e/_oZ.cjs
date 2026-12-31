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
      r.ready && r.player.skinned && /^(idle|turn\w*)\/idle$/.test(r.player.anim) && r.player.gap[1] < 0.01 && r.player.gap[0] < 0.08 && r.moving.every((c, i) => /Zombie(Run|Walk)|Man_(Run|Walk)|Boss(Run|Walk)/.test(c) || (i === 2 && /ZombieBite|BossScream/.test(c))) && r.dead.join() === 'rag,rag,rag,alive,rag' && !r.reusedRag && r.before === 5 && r.afterRestart === 0 && r.reused === 1 && r.pooled >= 3 && errs.length === 0,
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

  rec('E0', '콘솔 오류 없음 (정상 흐름)', allErrors.length === 0, allErrors.slice(0, 5).join(' | ') || '없음');
  await b.close();
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} 통과`);
  require('fs').writeFileSync(`${outDir}/smoke-results.json`, JSON.stringify(results, null, 2));
  process.exit(failed ? 1 : 0);
})();
