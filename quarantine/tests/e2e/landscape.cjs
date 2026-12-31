// 가로 모드 전체 점검 (휴대폰 · 태블릿 5가지 크기): 메뉴 탭 11개 · 게임 HUD 겹침 · 터치 조작(이동 · 사격 · 재장전 · 총 바꾸기 · 근접 · 전술 보급품) · 일시정지 · 레벨업 · 결과 화면 · 다시 하기
// 실행: node tests/e2e/landscape.cjs file:///…/dist-single/quarantine.html <스크린샷 폴더>   (SIZES=844x390,667x375 로 크기 지정)
const { chromium } = require('playwright');
const URL = process.argv[2], OUT = process.argv[3];
const SIZES = (process.env.SIZES || '844x390,915x412,740x360,667x375,1024x600').split(',').map((s) => s.split('x').map(Number));
const TABS = ['play', 'contracts', 'armory', 'shop', 'gear', 'crate', 'codex', 'achievements', 'settings', 'howto', 'credits'];
// 화면 안에 보이는 요소 점검: 화면 밖으로 나감 · 손가락으로 누르기 작은 버튼 · 글자 잘림
const AUDIT = (scope) => {
  const W = innerWidth, H = innerHeight, issues = [];
  const vis = (e) => { const s = getComputedStyle(e); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return false; const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  const inScroller = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX + s.overflowY) && (p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1)) return true; if (s.overflow === 'hidden' && p !== document.body) { /* 잘린 부모 */ } } return false; };
  const root = scope ? document.querySelector(scope) : document.body;
  if (!root) return ['scope 없음 ' + scope];
  if (document.documentElement.scrollWidth > W + 1) issues.push(`문서 가로 넘침 ${document.documentElement.scrollWidth}>${W}`);
  const label = (e) => (e.id ? '#' + e.id : '') + '.' + [...e.classList].slice(0, 2).join('.') + ' "' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 18) + '"';
  for (const e of root.querySelectorAll('button, a, input, select, .nav-item, [role=button], .card, h1, h2, h3, .tc-btn, .tac-btn, [class*=btn]')) {
    if (!vis(e)) continue;
    const r = e.getBoundingClientRect();
    if ((r.right > W + 1 || r.left < -1 || r.bottom > H + 1 || r.top < -1) && !inScroller(e)) issues.push(`화면 밖 ${label(e)} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
    if (e.matches('button, .nav-item, .tc-btn, [role=button]') && (r.width < 30 || r.height < 30) && !e.disabled) issues.push(`작은 버튼 ${label(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (e.matches('button') && e.scrollWidth > e.clientWidth + 3 && getComputedStyle(e).overflow !== 'visible') issues.push(`글자 잘림 ${label(e)}`);
  }
  return issues;
};
const OVERLAP = () => {
  // 게임 중 누르는 버튼끼리 · 버튼과 주요 HUD 가 겹치는지
  const vis = (e) => { const s = getComputedStyle(e); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return false; const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  const els = [...document.querySelectorAll('#touch-ui .tc-btn, .tac-hud button, .tac-hud .tc-tac, #hp-fill, #ammo-current, #xp-fill, #boss-hud, #wave-num, #weapon-name, #event-hud, #contract-hud, #kill-count')].filter(vis);
  const out = [], W = innerWidth, H = innerHeight;
  const nm = (e) => (e.id || [...e.classList].join('.')) + (e.dataset.slot ?? e.dataset.id ?? '');
  for (const e of els) { const r = e.getBoundingClientRect(); if (r.right > W + 1 || r.bottom > H + 1 || r.left < -1 || r.top < -1) out.push(`화면 밖 ${nm(e)}`); }
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
    const a = els[i].getBoundingClientRect(), b = els[j].getBoundingClientRect();
    const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (ox > 4 && oy > 4) out.push(`겹침 ${nm(els[i])} ↔ ${nm(els[j])} (${Math.round(ox)}x${Math.round(oy)})`);
  }
  return out;
};
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const report = {};
  for (const [w, h] of SIZES) {
    const key = `${w}x${h}`; const R = report[key] = { issues: [], checks: {} };
    const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
    await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 240000 });
    await p.waitForFunction(() => window.__game?.zombieModels?.ready, null, { timeout: 240000 });
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/${key}_00title.png` });
    R.issues.push(...(await p.evaluate(AUDIT, '#title-view')).map((x) => 'title: ' + x));
    // 타이틀 → 메뉴 (실제 터치)
    await p.touchscreen.tap(w / 2, h / 2);
    await p.waitForTimeout(600);
    R.checks.menuOpen = await p.evaluate(() => !document.getElementById('menu-view').hidden);
    for (const t of TABS) {
      const nav = p.locator(`.nav-item[data-tab="${t}"]`);
      if (!(await nav.count())) { R.issues.push(`탭 없음 ${t}`); continue; }
      { const grp = await p.evaluate((t) => { const e = document.querySelector(`.nav-item[data-tab="${t}"]`); return e && !e.offsetParent && e.dataset.group ? e.dataset.group : null; }, t); if (grp) { await p.locator(`.dock-grp[data-group="${grp}"]`).tap().catch(() => {}); await p.waitForTimeout(200); } }
      await nav.scrollIntoViewIfNeeded().catch(() => {});
      await nav.tap().catch((e) => R.issues.push(`탭 터치 실패 ${t}: ${String(e).slice(0, 80)}`));
      await p.waitForTimeout(350);
      const st = await p.evaluate((t) => {
        const pane = document.querySelector(`[data-pane="${t}"], #tab-${t}, .tab-pane.active, .menu-pane.active`);
        const act = document.querySelector('.nav-item[aria-pressed="true"]');
        // 탭 내용을 담은 스크롤 영역을 맨 아래까지 내려 봄
        let sc = null;
        for (const e of document.querySelectorAll('#menu-view *')) { const s = getComputedStyle(e); if (/(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4 && e.getBoundingClientRect().width > innerWidth * 0.35 && e.offsetParent) { sc = e; break; } }
        let reach = null;
        if (sc) { sc.scrollTop = sc.scrollHeight; reach = Math.abs(sc.scrollTop + sc.clientHeight - sc.scrollHeight) < 3; }
        return { active: act?.dataset.tab, pane: !!pane, scroll: sc ? `${sc.className.split(' ')[0]} ${sc.clientHeight}/${sc.scrollHeight}` : null, reach };
      }, t);
      R.checks['tab_' + t] = st;
      if (st.active !== t) R.issues.push(`탭 ${t}: 눌렀는데 열린 탭 ${st.active}`);
      if (st.reach === false) R.issues.push(`탭 ${t}: 맨 아래까지 스크롤 안 됨`);
      await p.waitForTimeout(150);
      R.issues.push(...(await p.evaluate(AUDIT, '#menu-view')).map((x) => `탭 ${t}: ` + x));
      await p.screenshot({ path: `${OUT}/${key}_t_${t}.png` });
      await p.evaluate(() => { for (const e of document.querySelectorAll('#menu-view *')) if (e.scrollTop) e.scrollTop = 0; });
    }
    // 출격: 플레이 탭 → 시작 버튼 (실제 터치)
    await p.locator('.nav-item[data-tab="play"]').tap();
    await p.waitForTimeout(300);
    const start = p.locator('#btn-start');
    await start.scrollIntoViewIfNeeded().catch(() => {});
    const sb = await start.boundingBox();
    R.checks.startBtn = sb && { x: Math.round(sb.x), y: Math.round(sb.y), w: Math.round(sb.width), h: Math.round(sb.height) };
    await start.tap().catch((e) => R.issues.push('시작 버튼 터치 실패 ' + String(e).slice(0, 80)));
    await p.waitForFunction(() => window.__game.state === 'playing', null, { timeout: 20000 }).catch(() => R.issues.push('시작 후 playing 아님'));
    await p.waitForTimeout(1500);
    await p.evaluate(() => { window.__game.player.receiveAttack = () => false; });
    await p.screenshot({ path: `${OUT}/${key}_g1_hud.png` });
    R.issues.push(...(await p.evaluate(OVERLAP)).map((x) => 'HUD: ' + x));
    R.issues.push(...(await p.evaluate(AUDIT, '#touch-ui')).filter((x) => !x.includes('tc-zone')).map((x) => 'HUD: ' + x));
    // 왼쪽 막대: 오른쪽으로 끌어 이동
    const cdp = await ctx.newCDPSession(p);
    const touch = async (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    const pos0 = await p.evaluate(() => ({ x: window.__game.player.position.x, z: window.__game.player.position.z }));
    const lx = w * 0.18, ly = h * 0.7, rx = w * 0.8, ry = h * 0.62;
    await touch('touchStart', [[lx, ly]]);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [[lx + i * 7, ly]]); await p.waitForTimeout(40); }
    const shots0 = await p.evaluate(() => window.__game.weapon.ammo);
    // 두 손가락: 이동하면서 오른쪽 막대로 조준 · 사격
    await touch('touchMove', [[lx + 56, ly], [rx, ry]]);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', [[lx + 56, ly], [rx - i * 5, ry - i * 3]]); await p.waitForTimeout(60); }
    await p.waitForTimeout(500);
    const mid = await p.evaluate(() => ({ x: window.__game.player.position.x, z: window.__game.player.position.z, ammo: window.__game.weapon.ammo, firing: window.__game.input?.state?.fire }));
    await touch('touchEnd', []);
    await p.waitForTimeout(300);
    R.checks.move = Math.hypot(mid.x - pos0.x, mid.z - pos0.z).toFixed(2);
    R.checks.fired = shots0 - mid.ammo;
    if (+R.checks.move < 0.5) R.issues.push(`왼쪽 막대로 움직이지 않음 (${R.checks.move})`);
    if (!(R.checks.fired > 0)) R.issues.push(`오른쪽 막대로 사격 안 됨 (탄 ${shots0}→${mid.ammo})`);
    // 버튼: 재장전 · 총기 2 · 근접
    const tapBtn = async (sel) => { const l = p.locator(sel).first(); if (!(await l.isVisible().catch(() => false))) return 'hidden'; await l.tap().catch((e) => 'fail ' + e); return 'ok'; };
    R.checks.reload = await tapBtn('#touch-ui .tc-reload'); await p.waitForTimeout(200);
    R.checks.reloading = await p.evaluate(() => window.__game.weapon.reloading ?? window.__game.weapon.isReloading);
    const gun0 = await p.evaluate(() => window.__game.weapons.currentId);
    R.checks.slot2 = await tapBtn('#touch-ui .tc-slot[data-slot="1"]'); await p.waitForTimeout(500);
    R.checks.gunSwap = `${gun0}→${await p.evaluate(() => window.__game.weapons.currentId)}`;
    R.checks.melee = await tapBtn('#touch-ui .tc-melee');
    // 전술 보급품 버튼
    const tac = await p.evaluate(() => [...document.querySelectorAll('.tc-tac .tc-tac-btn')].filter((e) => e.offsetParent).map((e) => e.className + ':' + (e.dataset.id || '')));
    R.checks.tacButtons = tac;
    if (tac.length) {
      await p.evaluate(() => { window.__game.player.health = 40; });
      const cnt = () => p.evaluate(() => JSON.stringify(window.__game.tactical.kit.counts));
      const c0 = await cnt();
      for (const l of await p.locator('.tc-tac .tc-tac-btn').all()) { await l.tap().catch(() => {}); await p.waitForTimeout(900); }
      R.checks.tacUsed = c0 + ' → ' + (await cnt());
      if (c0 === (await cnt())) R.issues.push('전술 보급품 버튼을 눌러도 사용 안 됨');
    }
    await p.screenshot({ path: `${OUT}/${key}_g2_action.png` });
    // 보스 등장 HUD
    await p.evaluate(() => { const g = window.__game; g.waves.time = 4 * 60 + 0.2; });
    await p.waitForTimeout(2500);
    await p.screenshot({ path: `${OUT}/${key}_g3_boss.png` });
    R.issues.push(...(await p.evaluate(OVERLAP)).map((x) => '보스 HUD: ' + x));
    // 일시정지 버튼
    R.checks.pause = await tapBtn('#touch-ui .tc-pause'); await p.waitForTimeout(400);
    R.checks.pausedState = await p.evaluate(() => window.__game.state);
    await p.screenshot({ path: `${OUT}/${key}_g4_pause.png` });
    R.issues.push(...(await p.evaluate(AUDIT, '#screen-pause')).map((x) => '일시정지: ' + x));
    if (await p.evaluate(() => ['alert-banner', 'wave-banner', 'boss-hud', 'toast'].some((id) => { const e = document.getElementById(id); return e && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().height > 2 && getComputedStyle(e).opacity !== '0'; }))) R.issues.push('일시정지 위에 전투 알림이 보임');
    await p.locator('#btn-resume').tap().catch((e) => R.issues.push('계속하기 터치 실패'));
    await p.waitForTimeout(400);
    R.checks.resumed = await p.evaluate(() => window.__game.state);
    // 레벨업 보상 화면
    await p.evaluate(() => { const g = window.__game; g.experience.collect(g.experience.levels.required * 3); });
    await p.waitForFunction(() => window.__game.state === 'levelup', null, { timeout: 8000 }).catch(() => R.issues.push('레벨업 화면 안 뜸'));
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${OUT}/${key}_g5_levelup.png` });
    R.issues.push(...(await p.evaluate(AUDIT, '#screen-levelup')).map((x) => '레벨업: ' + x));
    if (await p.evaluate(() => ['alert-banner', 'wave-banner', 'boss-hud', 'toast'].some((id) => { const e = document.getElementById(id); return e && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().height > 2 && getComputedStyle(e).opacity !== '0'; }))) R.issues.push('레벨업 위에 전투 알림이 보임');
    for (let k = 0; k < 6 && (await p.evaluate(() => window.__game.state)) === 'levelup'; k++) {
      const card = p.locator('#lv-cards > *:visible').first();
      if (await card.count()) { await card.tap().catch(() => {}); } else break;
      await p.waitForTimeout(500);
    }
    R.checks.afterLevelup = await p.evaluate(() => window.__game.state);
    // 죽음 → 결과 화면
    await p.evaluate(() => { const g = window.__game; delete g.player.receiveAttack; g.player.health = 1; g.player.invulnerable = 0; g.player.receiveAttack({ damage: 999, point: g.player.position.clone(), direction: g.player.position.clone().set(1, 0, 0), sourceId: 'test', attackId: 1 }); });
    await p.waitForFunction(() => !document.getElementById('screen-gameover').hidden, null, { timeout: 15000 }).catch(() => R.issues.push('결과 화면 안 뜸'));
    await p.waitForTimeout(1200);
    await p.screenshot({ path: `${OUT}/${key}_g6_result.png` });
    R.issues.push(...(await p.evaluate(AUDIT, '#screen-gameover')).map((x) => '결과: ' + x));
    const goScroll = await p.evaluate(() => { const e = document.getElementById('screen-gameover'); let sc = null; for (const x of [e, ...e.querySelectorAll('*')]) { const s = getComputedStyle(x); if (/(auto|scroll)/.test(s.overflowY) && x.scrollHeight > x.clientHeight + 4) { sc = x; break; } } if (!sc) return null; sc.scrollTop = sc.scrollHeight; const btn = document.getElementById('btn-restart').getBoundingClientRect(); return { reach: Math.abs(sc.scrollTop + sc.clientHeight - sc.scrollHeight) < 3, restartVisible: btn.bottom <= innerHeight && btn.top >= 0 }; });
    R.checks.resultScroll = goScroll;
    await p.screenshot({ path: `${OUT}/${key}_g7_result_bottom.png` });
    await p.locator('#btn-restart').tap().catch((e) => R.issues.push('다시 하기 터치 실패 ' + String(e).slice(0, 60)));
    await p.waitForTimeout(1500);
    R.checks.restart = await p.evaluate(() => window.__game.state);
    R.errors = errs;
    await ctx.close();
    console.log(key, JSON.stringify(R));
  }
  await b.close();
})();
