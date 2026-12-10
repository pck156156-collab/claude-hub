// PROJECT DEAD ZONE 9.5단계 검증: PC + 모바일 터치 (Playwright 모바일 에뮬레이션 · CDP 실제 터치 이벤트)
const { chromium, devices } = require('playwright');
const url = process.argv[2];
const results = [];
const rec = (id, name, pass, detail) => { results.push({ id, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`); };
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

// 전체 화면 · 방향 고정: 헤드리스에서는 실패하도록 막고 호출 여부만 기록 (실패해도 게임이 진행되는지 확인)
const STUB_FULLSCREEN = () => {
  window.__lockCalls = 0;
  Element.prototype.requestFullscreen = function () { window.__lockCalls++; return Promise.reject(new Error('not allowed')); };
  try { Object.defineProperty(screen.orientation, 'lock', { configurable: true, value: () => { window.__lockCalls++; return Promise.reject(new Error('not supported')); } }); } catch {}
};

async function boot(b, ctxOpts, initScripts = [], query = '') {
  const ctx = await b.newContext({ ...ctxOpts, deviceScaleFactor: ctxOpts.deviceScaleFactor ?? 1 });
  for (const s of initScripts) await ctx.addInitScript(s);
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(url + query, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await p.waitForTimeout(500);
  return { ctx, p, errs };
}

(async () => {
  const b = await chromium.launch({ args: ARGS });
  const PHONE = devices['Pixel 7 landscape'];
  const IPHONE = devices['iPhone 13 landscape'];

  // ══ P1. 플랫폼 판별
  const det = {};
  {
    const cases = [
      ['PC (마우스 · 키보드)', { viewport: { width: 1280, height: 720 } }, [], ''],
      // 터치 노트북: 터치스크린 + 트랙패드. Chromium 에뮬레이션은 이 조합을 못 만들어 matchMedia 를 실제 기기 값으로 대체
      ['터치 노트북 (터치+트랙패드)', { viewport: { width: 1366, height: 768 } }, [() => {
        Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 10 });
        const real = window.matchMedia.bind(window);
        window.matchMedia = (q) => { const v = { '(pointer: coarse)': false, '(any-pointer: fine)': true, '(any-hover: hover)': true }[q]; return v === undefined ? real(q) : { matches: v, media: q, addEventListener() {}, removeEventListener() {} }; };
      }], ''],
      ['Android 폰 (Pixel 7 가로 에뮬)', PHONE, [], ''],
      ['iPhone (iPhone 13 가로 에뮬 · Chromium)', IPHONE, [], ''],
      ['태블릿 (iPad Pro 11 가로 에뮬)', devices['iPad Pro 11 landscape'], [], ''],
      ['PC + ?input=touch 강제', { viewport: { width: 1280, height: 720 } }, [], '?input=touch'],
    ];
    for (const [name, o, init, q] of cases) {
      const { ctx, p } = await boot(b, o, init, q);
      det[name] = await p.evaluate(() => ({ touch: window.__game.touchMode, cls: document.body.classList.contains('touch'), q: window.__game.quality }));
      await ctx.close();
    }
  }
  const dv = Object.values(det).map((d) => d.touch);
  rec('P1', '플랫폼 판별 (UA 아닌 터치 · 포인터 · 화면 특성): PC·터치노트북=키보드마우스, 폰·태블릿=터치, 강제 옵션',
    dv.join() === 'false,false,true,true,true,true' && Object.values(det).every((d) => d.cls === d.touch),
    Object.entries(det).map(([k, v]) => `${k}: ${v.touch ? '터치' : 'PC'}(${v.q})`).join(' · '));

  // ══ 모바일 본 테스트 (Pixel 7 가로)
  const { ctx, p, errs } = await boot(b, PHONE, [STUB_FULLSCREEN]);
  const E = (fn, arg) => p.evaluate(fn, arg);
  const cdp = await ctx.newCDPSession(p);
  const fingers = new Map();
  const send = async (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [...fingers].map(([id, [x, y]]) => ({ x, y, id, radiusX: 4, radiusY: 4, force: 1 })) });
  const down = async (id, x, y) => { fingers.set(id, [x, y]); await send('touchStart'); };
  const move = async (id, x, y) => { fingers.set(id, [x, y]); await send('touchMove'); };
  // CDP: touchEnd 에 적은 손가락만 떨어진다 (나머지는 계속 눌린 상태)
  const up = async (id) => { const [x, y] = fingers.get(id); fingers.delete(id); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x, y, id }] }); };
  const upAll = async () => { fingers.clear(); await send('touchEnd'); };
  const VW = await E(() => innerWidth), VH = await E(() => innerHeight);
  const R = await E(() => Math.max(42, Math.min(64, Math.min(innerWidth, innerHeight) * 0.15)));
  const LX = Math.round(VW * 0.2), LY = Math.round(VH * 0.62);
  const RX = Math.round(VW * 0.62), RY = Math.round(VH * 0.5);
  const rect = (sel) => E((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; }, sel);

  // ── P2. 메뉴 터치: 맵 · 모드 · 난이도 · 시작 (탭)
  const menu0 = await E(() => ({ map: window.__game.settings.map }));
  await p.tap('.map-card[data-map="factory"]');
  await p.tap('.mode-card[data-mode="challenge"]');
  await p.tap('.difficulty-group .q-btn[data-difficulty="easy"]');
  const menu1 = await E(() => ({ map: window.__game.world.def.id, mode: window.__game.settings.mode, diff: window.__game.settings.difficulty }));
  await p.tap('.map-card[data-map="city"]');
  await p.tap('.mode-card[data-mode="endless"]');
  await p.tap('.difficulty-group .q-btn[data-difficulty="normal"]');
  await p.tap('#btn-start');
  await p.waitForTimeout(300);
  const started = await E(() => ({ state: window.__game.state, ui: !document.getElementById('touch-ui').hidden, lock: window.__lockCalls }));
  rec('P2', '메뉴 탭: 맵 · 모드 · 난이도 선택 → 게임 시작 (가로/세로 모두 지원 → 방향 고정 안 함)',
    menu1.map === 'factory' && menu1.mode === 'challenge' && menu1.diff === 'easy' && started.state === 'playing' && started.ui && started.lock === 0,
    `처음 ${menu0.map} → 탭 후 맵 ${menu1.map} · 모드 ${menu1.mode} · 난이도 ${menu1.diff} · 시작 후 ${started.state} · 터치 UI ${started.ui ? '표시' : '숨김'} · 방향 고정 시도 ${started.lock}회`);

  await E(() => {
    const g = window.__game; g.stop();
    const V = g.player.position.constructor;
    window.T = {
      V,
      run(n) { for (let i = 0; i < n; i++) g.advance(1 / 60, false); },
      prep() { g.zombies.spawningEnabled = false; g.env.enabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; g.player.receiveAttack = () => false; for (const z of g.zombies.zombies) z.alive && (z.health = 0); },
      open(r, cx, cz) { for (let d = 0; d < 46; d += 1) for (let a = 0; a < 24; a++) { const x = cx + Math.sin(a / 24 * 6.283) * d, z = cz + Math.cos(a / 24 * 6.283) * d; if (Math.abs(x) < 40 && Math.abs(z) < 40 && !g.world.collision.overlapsCircle(x, z, r)) return [x, z]; } return null; },
      tp(x, z) { g.player.teleport(new V(x, 0, z), Math.PI); g.player.velocity.set(0, 0, 0); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
      cmd() { const c = g.controller.update(g.gameCamera.camera, g.player.position); return { mx: c.moveX, mz: c.moveZ, ax: c.aimPoint.x - g.player.position.x, az: c.aimPoint.z - g.player.position.z, fire: g.controller.fire }; },
      screenAngle() { const c = g.controller.command.aimPoint.clone().project(g.gameCamera.camera); const o = g.player.position.clone(); o.y = c.y; const q = new V(g.player.position.x, 1.2, g.player.position.z).project(g.gameCamera.camera); const s = g.controller.command.aimPoint.clone().project(g.gameCamera.camera); return Math.atan2((s.y - q.y) * innerHeight, (s.x - q.x) * innerWidth) * 180 / Math.PI; },
      reset() { g.weapons.reset(); g.melee.reset(); g.input.reset(); g.touch.reset(); },
    };
    T.prep();
    const s = T.open(1.2, 0, 0); T.tp(s[0], s[1]);
  });

  // ══ P3. 왼쪽 조이스틱 8방향 = WASD (방향 · 크기)
  const dirs = [[0, 'KeyW'], [45, 'KeyW+KeyD'], [90, 'KeyD'], [135, 'KeyS+KeyD'], [180, 'KeyS'], [225, 'KeyS+KeyA'], [270, 'KeyA'], [315, 'KeyW+KeyA']];
  const p3 = [];
  for (const [deg, keys] of dirs) {
    const a = deg * Math.PI / 180;
    await down(1, LX, LY);
    await move(1, LX + Math.sin(a) * R * 1.2, LY - Math.cos(a) * R * 1.2);
    const t = await E(() => T.cmd());
    await upAll();
    const k = await E((keys) => { const g = window.__game; keys.split('+').forEach((c) => g.input.keys.add(c)); const c = T.cmd(); g.input.reset(); return c; }, keys);
    const dot = t.mx * k.mx + t.mz * k.mz, mag = Math.hypot(t.mx, t.mz);
    p3.push({ deg, dot: +dot.toFixed(4), mag: +mag.toFixed(3) });
  }
  const rel = await E(() => T.cmd());
  rec('P3', '왼쪽 조이스틱 8방향 = WASD 화면 기준 방향 · 끝까지 밀면 크기 1 · 손 떼면 0',
    p3.every((d) => d.dot > 0.999 && Math.abs(d.mag - 1) < 1e-3) && rel.mx === 0 && rel.mz === 0,
    p3.map((d) => `${d.deg}°:${d.dot}`).join(' ') + ` · 떼면 (${rel.mx},${rel.mz})`);

  // ══ P4. 이동 속도 · 충돌 PC 와 동일 + 아날로그 · 정지
  const spd = {};
  {
    const start = await E(() => [window.__game.player.position.x, window.__game.player.position.z]);
    // 키보드 W 2초
    spd.kb = await E((s) => { const g = window.__game; T.tp(s[0], s[1]); g.input.keys.add('KeyW'); T.run(120); g.input.reset(); const r = [g.player.position.x - s[0], g.player.position.z - s[1]]; return { d: Math.hypot(...r), v: g.player.speed, end: [g.player.position.x, g.player.position.z] }; }, start);
    await E((s) => T.tp(s[0], s[1]), start);
    await down(1, LX, LY); await move(1, LX, LY - R * 1.2);
    spd.st = await E((s) => { const g = window.__game; T.run(120); const r = [g.player.position.x - s[0], g.player.position.z - s[1]]; return { d: Math.hypot(...r), v: g.player.speed, end: [g.player.position.x, g.player.position.z] }; }, start);
    // 아날로그: 절반만 밀기
    await move(1, LX, LY - R * 0.56);
    spd.half = await E(() => { T.run(60); return { v: window.__game.player.speed, max: window.__game.player.moveSpeed }; });
    await upAll();
    spd.stop = await E(() => { T.run(30); return window.__game.player.speed; });
    // 벽 충돌: 같은 방향으로 6초 (벽에 막히는 지점이 같아야 함)
    spd.wallKb = await E((s) => { const g = window.__game; T.tp(s[0], s[1]); g.input.keys.add('KeyD'); T.run(360); g.input.reset(); return [g.player.position.x, g.player.position.z]; }, start);
    await E((s) => T.tp(s[0], s[1]), start);
    await down(1, LX, LY); await move(1, LX + R * 1.2, LY);
    spd.wallSt = await E(() => { T.run(360); return [window.__game.player.position.x, window.__game.player.position.z]; });
    await upAll();
  }
  const wallDiff = Math.hypot(spd.wallKb[0] - spd.wallSt[0], spd.wallKb[1] - spd.wallSt[1]);
  rec('P4', '이동 속도 · 충돌 PC 와 동일, 아날로그(절반 → 느리게), 손 떼면 정지',
    Math.abs(spd.kb.d - spd.st.d) < 0.01 && wallDiff < 0.01 && spd.half.v < spd.half.max * 0.75 && spd.half.v > spd.half.max * 0.25 && spd.stop === 0,
    `2초 이동 키보드 ${spd.kb.d.toFixed(3)}m / 조이스틱 ${spd.st.d.toFixed(3)}m · 벽까지 이동 끝점 차이 ${wallDiff.toFixed(4)}m · 절반 밀기 속도 ${spd.half.v.toFixed(2)}/${spd.half.max} · 뗀 뒤 속도 ${spd.stop}`);

  // ══ P5. 오른쪽 조이스틱 360° 조준 (화면에서 민 방향 = 화면상 조준 방향)
  const p5 = [];
  for (let deg = 0; deg < 360; deg += 30) {
    const a = deg * Math.PI / 180;
    await down(2, RX, RY);
    await move(2, RX + Math.cos(a) * R, RY - Math.sin(a) * R);
    const s = await E(() => { T.cmd(); T.run(2); return T.screenAngle(); });
    let err = ((s - deg) % 360 + 540) % 360 - 180;
    p5.push({ deg, err: +err.toFixed(2) });
    await upAll();
  }
  rec('P5', '오른쪽 조이스틱 360° 조준: 화면에서 민 방향과 화면상 조준 방향 일치 (30° 간격 12방향)',
    p5.every((d) => Math.abs(d.err) < 2), p5.map((d) => `${d.deg}°(${d.err >= 0 ? '+' : ''}${d.err})`).join(' '));

  // ══ P6. 누르고 있는 동안 자동 사격 · 떼면 멈춤 · 마지막 방향 유지 · 살짝 대면 조준만
  await E(() => T.reset());
  await down(2, RX, RY); await move(2, RX + R, RY);
  const f1 = await E(() => { const g = window.__game; const a0 = g.weapon.shotsFired; T.run(60); return { shots: g.weapon.shotsFired - a0, aim: T.cmd() }; });
  await upAll();
  const f2 = await E(() => { const g = window.__game; const a0 = g.weapon.shotsFired; T.run(60); const c = T.cmd(); return { shots: g.weapon.shotsFired - a0, aim: c }; });
  const keepDot = (f1.aim.ax * f2.aim.ax + f1.aim.az * f2.aim.az) / (Math.hypot(f1.aim.ax, f1.aim.az) * Math.hypot(f2.aim.ax, f2.aim.az));
  await down(2, RX, RY); await move(2, RX + R * 0.3, RY);
  const f3 = await E(() => { const g = window.__game; const a0 = g.weapon.shotsFired; T.run(30); return { shots: g.weapon.shotsFired - a0, active: g.touch.aim.active }; });
  await upAll();
  const rate = await E(() => window.__game.weapon.stats.fireRate);
  rec('P6', '조준 유지 중 자동 사격(기존 연사 속도) · 떼면 사격 중지 · 마지막 조준 방향 유지 · 살짝(문턱 미만)은 조준만',
    f1.shots >= Math.floor(rate) - 1 && f1.shots <= Math.ceil(rate) + 1 && f2.shots === 0 && keepDot > 0.999 && f3.active && f3.shots === 0,
    `1초 유지 사격 ${f1.shots}발 (AR-12 초당 ${rate}) · 뗀 뒤 1초 ${f2.shots}발 · 방향 유지 cos ${keepDot.toFixed(4)} · 30% 밀기: 조준 ${f3.active} 사격 ${f3.shots}발`);

  // ══ P7. P9 반자동: 누르고 있어도 1발, 다시 밀면 1발 더 (연사 안 됨)
  const slotRect = [await rect('.tc-slot[data-slot="0"]'), await rect('.tc-slot[data-slot="1"]')];
  await E(() => T.reset());
  await down(3, slotRect[1].cx, slotRect[1].cy); await up(3);
  const p9a = await E(() => { const g = window.__game; T.run(60); return g.weapons.currentId; });
  await down(2, RX, RY); await move(2, RX + R, RY);
  const p9b = await E(() => { const g = window.__game; const a0 = g.weapon.shotsFired; T.run(120); return g.weapon.shotsFired - a0; });
  await upAll(); await E(() => T.run(10));
  await down(2, RX, RY); await move(2, RX, RY - R);
  const p9c = await E(() => { const g = window.__game; const a0 = g.weapon.shotsFired; T.run(60); return g.weapon.shotsFired - a0; });
  await upAll();
  rec('P7', 'P9 반자동: 조준을 2초 유지해도 1발 · 다시 밀 때마다 1발 (기존 방아쇠 규칙 그대로)',
    p9a === 'p9' && p9b === 1 && p9c === 1, `슬롯 2 탭 → ${p9a} · 2초 유지 ${p9b}발 · 다시 밀기 ${p9c}발`);

  // ══ P8. 총기 슬롯 버튼: 교체 · 탄약 · 선택 표시
  await down(3, slotRect[0].cx, slotRect[0].cy); await up(3);
  const sl = await E(() => {
    const g = window.__game; T.run(60);
    const b = [...document.querySelectorAll('.tc-slot')].map((el) => ({ active: el.classList.contains('active'), n: el.querySelector('.n').textContent, a: el.querySelector('.a').textContent }));
    return { id: g.weapons.currentId, b };
  });
  rec('P8', '총기 슬롯 1/2 버튼: 탭으로 교체 · 이름 · 탄약 · 선택 표시',
    sl.id === 'ar12' && sl.b[0].active && !sl.b[1].active && /\d+\/\d+/.test(sl.b[0].a) && sl.b[1].n.length > 0,
    `현재 ${sl.id} · 버튼 ${sl.b.map((x) => `[${x.active ? '●' : '○'} ${x.n} ${x.a}]`).join(' ')}`);

  // ══ P9. 재장전 버튼: 시작 · 진행 표시 · 완료
  const rlRect = await rect('.tc-reload');
  await E(() => { const g = window.__game; g.weapon.ammo = 3; T.run(2); });
  const needCls = await E(() => document.querySelector('.tc-reload').classList.contains('need'));
  await down(4, rlRect.cx, rlRect.cy); await up(4);
  const rl = await E(() => {
    const g = window.__game; const r0 = g.weapon.reloading; T.run(30);
    const p = getComputedStyle(document.querySelector('.tc-reload')).getPropertyValue('--p');
    const cls = document.querySelector('.tc-reload').classList.contains('reloading');
    T.run(Math.ceil(g.weapon.stats.reloadTime * 60) + 10);
    return { r0, p: +p, cls, ammo: g.weapon.ammo, mag: g.weapon.stats.magazineSize };
  });
  rec('P9', '재장전 버튼 = R: 탭하면 재장전 · 진행 링 표시 · 완료 후 탄창 가득 · 탄 부족 시 버튼 강조',
    needCls && rl.r0 && rl.cls && rl.p > 0 && rl.p < 1 && rl.ammo === rl.mag, `강조 ${needCls} · 시작 ${rl.r0} · 진행 ${rl.p.toFixed(2)} · 완료 탄약 ${rl.ammo}/${rl.mag}`);

  // ══ P10. 근접 버튼 = F: 근접 무기 4종 · 쿨다운 표시 · 적중
  const mlRect = await rect('.tc-melee');
  const mres = [];
  for (const id of ['knife', 'machete', 'bat', 'axe']) {
    await E((id) => { const g = window.__game; g.weapons.equipMelee(id); g.melee.reset(); T.run(5);
      const p = g.player.position; const yaw = g.player.bodyAimYaw; const z = g.zombies.spawnKind('walker', p.x + Math.sin(yaw) * 1.1, p.z + Math.cos(yaw) * 1.1); z.state = 'chase'; z.stateTime = 9; window.__mz = z; }, id);
    const s0 = await E(() => { window.__h0 = window.__mz.health; return window.__game.melee.swings; });
    await down(5, mlRect.cx, mlRect.cy); await up(5);
    // 공격 중 · 쿨다운 중 연타는 무시되어야 함
    await E(() => T.run(3));
    await down(5, mlRect.cx, mlRect.cy); await up(5);
    const r = await E((s0) => { const g = window.__game; const h0 = window.__h0;
      const cd = !document.querySelector('.tc-melee').classList.contains('ready'); const label = document.querySelector('.tc-melee .n').textContent;
      T.run(40); return { swing: g.melee.swings - s0, dmg: h0 - Math.max(0, window.__mz.health), cd, label }; }, s0);
    await E(() => { window.__mz.health = 0; T.run(90); });
    mres.push({ id, ...r });
  }
  rec('P10', '근접 버튼 = F: 근접 무기 4종 모두 공격 · 적중 · 버튼에 무기 이름 · 쿨다운 표시',
    mres.every((m) => m.swing === 1 && m.dmg > 0 && m.cd && m.label.length > 0),
    mres.map((m) => `${m.id}(${m.label}) 공격 ${m.swing}회(연타 무시) 피해 ${m.dmg.toFixed(0)} 쿨다운표시 ${m.cd}`).join(' · '));

  // ══ P11. 멀티터치 조합
  const mt = {};
  await E(() => { T.reset(); const s = T.open(1.2, 0, 0); T.tp(s[0], s[1]); });
  // 이동 + 조준(사격)
  await down(1, LX, LY); await move(1, LX, LY - R * 1.2);
  await down(2, RX, RY); await move(2, RX + R, RY);
  mt.moveAim = await E(() => { const g = window.__game; const p0 = g.player.position.clone(); const a0 = g.weapon.shotsFired; T.run(30); return { moved: g.player.position.distanceTo(p0), shots: g.weapon.shotsFired - a0 }; });
  // 이동 + 조준 유지 + 무기 교체 탭 (손가락 3개)
  await down(3, slotRect[1].cx, slotRect[1].cy);
  mt.switch = await E(() => { const g = window.__game; T.run(60); return { id: g.weapons.currentId, moving: g.touch.move.y > 0.9, aiming: g.touch.aim.active }; });
  await up(3);
  await down(3, slotRect[0].cx, slotRect[0].cy); await up(3);
  await E(() => T.run(60));
  // 조준 손가락만 떼기 → 이동은 계속
  await up(2);
  mt.lift = await E(() => { const g = window.__game; return { move: g.touch.move.y, aim: g.touch.aim.active, fire: g.touch.aim.fire }; });
  // 이동 + 근접
  await E(() => { const g = window.__game; g.melee.reset(); });
  const s0 = await E(() => window.__game.melee.swings);
  await down(5, mlRect.cx, mlRect.cy); await up(5);
  mt.melee = await E((s0) => { const g = window.__game; const p0 = g.player.position.clone(); T.run(20); return { swing: g.melee.swings - s0, moved: g.player.position.distanceTo(p0) }; }, s0);
  // 이동 + 재장전
  await E(() => { window.__game.weapon.ammo = 2; T.run(30); });
  await down(4, rlRect.cx, rlRect.cy); await up(4);
  mt.reload = await E(() => { const g = window.__game; const p0 = g.player.position.clone(); T.run(10); return { reloading: g.weapon.reloading, moved: g.player.position.distanceTo(p0), stillMove: g.touch.move.y }; });
  await upAll();
  rec('P11', '멀티터치: 이동+조준사격 · 이동+조준+무기교체(3손가락) · 한 손가락만 떼기 · 이동+근접 · 이동+재장전',
    mt.moveAim.moved > 0.5 && mt.moveAim.shots >= 3 && mt.switch.id === 'p9' && mt.switch.moving && mt.switch.aiming && mt.lift.move > 0.9 && !mt.lift.aim && !mt.lift.fire && mt.melee.swing === 1 && mt.melee.moved > 0.3 && mt.reload.reloading && mt.reload.moved > 0.1 && mt.reload.stillMove > 0.9,
    `이동+사격 ${mt.moveAim.moved.toFixed(2)}m·${mt.moveAim.shots}발 · 3손가락 교체 → ${mt.switch.id}(이동 ${mt.switch.moving}, 조준 ${mt.switch.aiming}) · 조준만 뗌 → 이동 ${mt.lift.move.toFixed(2)} 조준 ${mt.lift.aim} · 이동+근접 ${mt.melee.swing}회 ${mt.melee.moved.toFixed(2)}m · 이동+재장전 ${mt.reload.reloading} ${mt.reload.moved.toFixed(2)}m`);

  // ══ P12. 입력 정리: pointercancel · 창 이탈(blur) · 화면 회전
  await down(1, LX, LY); await move(1, LX + R, LY);
  await down(2, RX, RY); await move(2, RX, RY - R);
  const c0 = await E(() => ({ m: window.__game.touch.move.x, a: window.__game.touch.aim.fire }));
  fingers.clear(); await send('touchCancel');
  const c1 = await E(() => ({ m: window.__game.touch.move.x, a: window.__game.touch.aim.fire, cmd: T.cmd() }));
  await down(1, LX, LY); await move(1, LX + R, LY);
  await E(() => window.dispatchEvent(new Event('blur')));
  const c2 = await E(() => ({ m: window.__game.touch.move.x, state: window.__game.state }));
  fingers.clear(); await send('touchEnd');
  await p.tap('#btn-resume'); await E(() => window.__game.stop());
  await down(1, LX, LY); await move(1, LX + R, LY);
  await E(() => window.dispatchEvent(new Event('orientationchange')));
  const c3 = await E(() => window.__game.touch.move.x);
  fingers.clear(); await send('touchEnd');
  rec('P12', '입력 정리: pointercancel · 창 이탈 · 화면 회전 시 눌린 입력 해제 (손가락이 붙어 남지 않음)',
    c0.m > 0.9 && c0.a && c1.m === 0 && !c1.a && c1.cmd.mx === 0 && !c1.cmd.fire && c2.m === 0 && c2.state === 'paused' && c3 === 0,
    `취소 전 이동 ${c0.m.toFixed(2)} 사격 ${c0.a} → 취소 후 ${c1.m} / ${c1.a} · blur 후 이동 ${c2.m} 상태 ${c2.state} · 회전 후 ${c3}`);

  // ══ P13. 브라우저 기본 동작 방지
  const bd = await E(() => {
    const cs = (s) => getComputedStyle(document.querySelector(s));
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.querySelector('.tc-zone.left').dispatchEvent(ev);
    const ts = new Event('touchstart', { bubbles: true, cancelable: true });
    document.querySelector('.tc-zone.right').dispatchEvent(ts);
    const vp = document.querySelector('meta[name=viewport]').content;
    return { canvas: cs('#game-canvas').touchAction, zone: cs('.tc-zone.left').touchAction, btn: cs('.tc-melee').touchAction, screen: cs('#screen-start').touchAction, menuBtn: cs('#btn-start').touchAction, select: cs('body').userSelect || cs('body').webkitUserSelect, ctx: ev.defaultPrevented, ts: ts.defaultPrevented, overscroll: cs('body').overscrollBehaviorY, vp, scrollY };
  });
  rec('P13', '브라우저 기본 동작 방지: 게임 영역 touch-action none(스크롤 · 확대 · 당겨서 새로고침), 길게 누르기 메뉴 · 텍스트 선택 차단, 메뉴는 스크롤 허용, 확대 금지(10단계 지시)',
    bd.canvas === 'none' && bd.zone === 'none' && bd.btn === 'none' && bd.screen === 'pan-y' && bd.menuBtn === 'manipulation' && bd.select === 'none' && bd.ctx && bd.ts && bd.overscroll === 'none' && /user-scalable=no/.test(bd.vp) && /maximum-scale=1/.test(bd.vp) && /viewport-fit=cover/.test(bd.vp),
    `캔버스 ${bd.canvas} · 조작영역 ${bd.zone} · 버튼 ${bd.btn} · 메뉴 화면 ${bd.screen} · 메뉴 버튼 ${bd.menuBtn} · 선택 ${bd.select} · 길게누르기 차단 ${bd.ctx} · touchstart 차단 ${bd.ts} · overscroll ${bd.overscroll} · viewport "${bd.vp}" (10단계: 확대 금지)`);

  // ══ P14. HUD: 필수 정보 표시 · 조작 버튼과 겹치지 않음 · 안전 영역
  await E(() => window.__game.ui.setBoss({ name: 'TEST BOSS', health: 500, maxHealth: 1000, phase: 1 }));
  const hud = await E(() => {
    const vis = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.top >= -1 ? r : null; };
    const need = { HP: '.health', XP: '.xp', 레벨: '#xp-level', 웨이브: '.wave-label', 시간: '#survive-time', 총기탄약: '.tc-slot.active', 근접무기: '.tc-melee', 보스HP: '.boss-bar' };
    const shown = {}; for (const [k, s] of Object.entries(need)) shown[k] = !!vis(s);
    const huds = ['.hud-tl .health', '.xp', '.wave-box', '.objective', '.hud-tr', '.hud-boss'].map((s) => [s, vis(s)]).filter((x) => x[1]);
    const r = Math.max(42, Math.min(64, Math.min(innerWidth, innerHeight) * 0.15));
    const ctl = ['.tc-melee', '.tc-reload', '.tc-slot[data-slot="0"]', '.tc-slot[data-slot="1"]', '.tc-pause', '.tc-stick.left .tc-base', '.tc-stick.right .tc-base'].map((s) => [s, vis(s)]).filter((x) => x[1]);
    const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const over = [];
    for (const [hs, h] of huds) for (const [cs, c] of ctl) if (hit(h, c)) over.push(`${hs}×${cs}`);
    for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) if (hit(ctl[i][1], ctl[j][1])) over.push(`${ctl[i][0]}×${ctl[j][0]}`);
    const hidden = ['.hud-bl', '.hud-br', '.title'].map((s) => getComputedStyle(document.querySelector(s)).display);
    const css = [...document.styleSheets].map((s) => { try { return [...s.cssRules].map((r) => r.cssText).join(''); } catch { return ''; } }).join('');
    return { shown, over, hidden, safe: (css.match(/safe-area-inset/g) || []).length, ctl: ctl.length };
  });
  await E(() => window.__game.ui.setBoss(null));
  await p.screenshot({ path: process.argv[3] ? process.argv[3] + '/v95_hud.png' : 'v95_hud.png' });
  rec('P14', '터치 HUD: 필수 정보(HP · XP · 레벨 · 웨이브 · 시간 · 총기/탄약 · 근접 · 보스 HP) 화면 안 표시 · 조작 버튼과 겹침 없음 · 보조 정보 축소 · 안전 영역',
    Object.values(hud.shown).every(Boolean) && hud.over.length === 0 && hud.hidden.every((d) => d === 'none') && hud.safe >= 4 && hud.ctl === 7,
    `표시 ${Object.entries(hud.shown).map(([k, v]) => `${k}${v ? '✓' : '✗'}`).join(' ')} · 겹침 ${hud.over.length ? hud.over.join(', ') : '없음'} · 조작 안내/큰 탄약/제목 숨김 ${hud.hidden.join('/')} · safe-area 규칙 ${hud.safe}개`);

  // ══ P15. 일시정지 버튼 · 재개 · 레벨업 카드 탭 · 무기 보상 탭 · 보상 중 조작 UI 숨김
  const pz = await rect('.tc-pause');
  await down(6, pz.cx, pz.cy); await up(6);
  const ps = await E(() => ({ state: window.__game.state, ui: document.getElementById('touch-ui').hidden }));
  await p.tap('#btn-resume');
  await E(() => window.__game.stop());
  const ps2 = await E(() => window.__game.state);
  await E(() => { const g = window.__game; g.experience.collect(60); T.run(3); });
  const lv = await E(() => ({ state: window.__game.state, ui: document.getElementById('touch-ui').hidden, cards: document.querySelectorAll('#lv-cards .card').length }));
  let picks = 0, offers = 0;
  for (let i = 0; i < 8; i++) {
    const st = await E(() => window.__game.state);
    if (st !== 'levelup') break;
    const hasAct = await E(() => document.querySelectorAll('#lv-cards .card .act').length);
    if (hasAct) { await p.tap('#lv-cards .card .act >> nth=0'); offers++; } else { await p.tap('#lv-cards .card >> nth=0'); picks++; }
    await p.waitForTimeout(150);
    await E(() => { window.__game.stop(); T.run(2); });
  }
  const lv2 = await E(() => ({ state: window.__game.state, owned: window.__game.upgrades.ownedCount }));
  rec('P15', '일시정지 버튼 → 일시정지 · 탭으로 재개 · 레벨업 카드/무기 보상 탭 선택 · 보상 화면에서 조작 UI 숨김',
    ps.state === 'paused' && ps.ui && ps2 === 'playing' && lv.state === 'levelup' && lv.ui && lv.cards > 0 && picks >= 1 && lv2.state === 'playing' && lv2.owned >= 1,
    `일시정지 버튼 → ${ps.state} (조작 UI 숨김 ${ps.ui}) · 재개 → ${ps2} · 레벨업 ${lv.state} 카드 ${lv.cards}장 (조작 UI 숨김 ${lv.ui}) · 강화 탭 ${picks} · 무기 보상 탭 ${offers} → ${lv2.state}, 강화 ${lv2.owned}종`);

  // ══ P16. 게임 오버 → 다시 시작 / 메인 메뉴 탭
  await E(() => { const g = window.__game; g.player.receiveAttack = Object.getPrototypeOf(g.player).receiveAttack; g.player.health = 1; g.player.takeDamage ? g.player.takeDamage(999) : (g.player.health = 0, g.player.onDeath?.()); T.run(120); });
  const go = await E(() => ({ state: window.__game.state, shown: !document.getElementById('screen-gameover').hidden }));
  await p.tap('#btn-restart');
  const go2 = await E(() => { window.__game.stop(); return { state: window.__game.state, hp: window.__game.player.health, ui: !document.getElementById('touch-ui').hidden }; });
  await E(() => window.__game.pause('t'));
  await p.tap('#btn-menu-pause');
  const go3 = await E(() => ({ state: window.__game.state, menu: !document.getElementById('screen-start').hidden }));
  rec('P16', '게임 오버 화면 → 다시 시작 탭 · 일시정지 → 메인 메뉴 탭',
    go.state === 'gameover' && go.shown && go2.state === 'playing' && go2.hp > 0 && go3.state === 'start' && go3.menu,
    `사망 → ${go.state} (결과 화면 ${go.shown}) · 다시 시작 → ${go2.state} HP ${go2.hp} · 메인 메뉴 → ${go3.state}`);

  // ══ P17. 세로 화면에서도 플레이 계속 (회전 시 일시정지 · 가림 없음, 상태 유지)
  await p.tap('#btn-start'); await E(() => window.__game.stop());
  const k0 = await E(() => ({ t: window.__game.waves.time, hp: window.__game.player.health }));
  await p.setViewportSize({ width: VH, height: VW });
  await p.waitForTimeout(300);
  const po = await E(() => { const g = window.__game; g.advance(1 / 60, true); return { overlay: !!document.getElementById('rotate-overlay'), state: g.state, ar: +g.gameCamera.camera.aspect.toFixed(3), ui: !document.getElementById('touch-ui').hidden }; });
  await p.setViewportSize({ width: VW, height: VH });
  await p.waitForTimeout(300);
  const po2 = await E(() => { const g = window.__game; g.advance(1 / 60, true); return { state: g.state, ar: +g.gameCamera.camera.aspect.toFixed(3), t: g.waves.time }; });
  rec('P17', '세로 화면 플레이: 회전해도 일시정지 · 가림 없이 계속 · 카메라 비율 갱신 · 진행 상태 유지',
    !po.overlay && po.state === 'playing' && po.ui && Math.abs(po.ar - VH / VW) < 0.01 && po2.state === 'playing' && Math.abs(po2.ar - VW / VH) < 0.01 && po2.t >= k0.t,
    `세로: 상태 ${po.state} · 비율 ${po.ar} · 조작 UI ${po.ui} → 가로: 상태 ${po2.state} · 비율 ${po2.ar} · 생존 시간 ${k0.t.toFixed(2)}→${po2.t.toFixed(2)}`);

  // ══ P18. 모바일 그래픽 기본값 · 난이도와 분리
  const gq = await E(() => { const g = window.__game; return { q: g.quality, pr: g.pixelRatio, shadow: g.renderer.shadowMap.enabled, post: document.getElementById('app').classList.contains('post'), maxAlive: g.zombies.maxAlive ?? null, diff: g.settings.difficulty, rules: g.rules.enemy }; });
  const { ctx: dctx, p: dp } = await boot(b, { viewport: { width: 1280, height: 720 } });
  const dq = await dp.evaluate(() => { const g = window.__game; g.startRun(); g.stop(); return { q: g.quality, rules: g.rules.enemy, maxAlive: g.zombies.maxAlive ?? null }; });
  await dctx.close();
  rec('P18', '모바일 그래픽: 첫 실행 \'낮음\'(그림자 · 후처리 · 장식 끔, 파티클 감소, 배율 ≤1) · 난이도/웨이브 규칙은 PC 와 동일',
    gq.q === 'low' && gq.pr <= 1 && !gq.shadow && !gq.post && dq.q === 'medium' && JSON.stringify(gq.rules) === JSON.stringify(dq.rules),
    `모바일 품질 ${gq.q} · 배율 ${gq.pr} · 그림자 ${gq.shadow} · 후처리 ${gq.post} / PC 품질 ${dq.q} · 적 규칙 동일 ${JSON.stringify(gq.rules) === JSON.stringify(dq.rules)}`);

  // ══ P19. 조작 방식 설정 (모바일에서 키보드·마우스로 전환 → 다시 자동)
  await E(() => window.__game.pause('t'));
  await p.tap('#screen-pause .controls-group .q-btn[data-controls="mouse"]');
  const cm1 = await E(() => ({ touch: window.__game.touchMode, cls: document.body.classList.contains('touch'), saved: JSON.parse(localStorage.getItem('project-dead-zone.settings')).controls }));
  await p.click('#screen-pause .controls-group .q-btn[data-controls="auto"]');
  const cm2 = await E(() => window.__game.touchMode);
  rec('P19', '조작 방식 설정: 자동 · 터치 · 키보드마우스 전환 즉시 적용 · 저장',
    !cm1.touch && !cm1.cls && cm1.saved === 'mouse' && cm2 === true, `키보드마우스 선택 → 터치 ${cm1.touch} (저장 ${cm1.saved}) · 자동 → 터치 ${cm2}`);
  await ctx.close();

  // ══ P20. PC 조작 그대로 (터치 UI 숨김 · WASD · 마우스 조준/사격 · F · R · 1/2 · 휠)
  {
    const { ctx: c, p: q } = await boot(b, { viewport: { width: 1280, height: 720 } });
    await q.click('#btn-start');
    await q.mouse.move(900, 300);
    const r = await q.evaluate(() => {
      const g = window.__game; g.stop(); g.zombies.spawningEnabled = false; g.env.enabled = false;
      const o = { ui: document.getElementById('touch-ui').hidden, touch: g.touchMode };
      const p0 = g.player.position.clone(); g.input.keys.add('KeyW'); for (let i = 0; i < 30; i++) g.advance(1 / 60, false); g.input.reset(); o.moved = g.player.position.distanceTo(p0);
      return o;
    });
    await q.mouse.down();
    const r2 = await q.evaluate(() => { const g = window.__game; const a0 = g.weapon.shotsFired; for (let i = 0; i < 30; i++) g.advance(1 / 60, false); return { shots: g.weapon.shotsFired - a0, aimX: g.controller.command.aimPoint.x }; });
    await q.mouse.up();
    await q.keyboard.press('KeyR');
    const r3 = await q.evaluate(() => window.__game.weapon.reloading);
    await q.keyboard.press('Digit2');
    const r4 = await q.evaluate(() => { const g = window.__game; for (let i = 0; i < 60; i++) g.advance(1 / 60, false); return g.weapons.currentId; });
    await q.mouse.wheel(0, 200);
    const r5 = await q.evaluate(() => { const g = window.__game; for (let i = 0; i < 60; i++) g.advance(1 / 60, false); return g.weapons.currentId; });
    const s0 = await q.evaluate(() => window.__game.melee.swings);
    await q.keyboard.press('KeyF');
    const r6 = await q.evaluate((s0) => window.__game.melee.swings - s0, s0);
    // PC 에서 화면을 손가락으로 건드려도(터치 노트북) 마우스 사격이 켜지지 않음
    const r7 = await q.evaluate(() => { const g = window.__game; const c = document.getElementById('game-canvas'); c.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', button: 0, bubbles: true, clientX: 10, clientY: 10 })); return g.input.leftButton; });
    rec('P20', 'PC 조작 유지: 터치 UI 숨김 · WASD · 마우스 조준/좌클릭 연사 · R · 1/2 · 휠 · F · 화면 터치는 마우스로 오인 안 함',
      r.ui && !r.touch && r.moved > 1 && r2.shots >= 3 && r3 && r4 === 'p9' && r5 === 'ar12' && r6 === 1 && r7 === false,
      `터치UI 숨김 ${r.ui} · W 0.5초 ${r.moved.toFixed(2)}m · 좌클릭 0.5초 ${r2.shots}발 · R ${r3} · 2 → ${r4} · 휠 → ${r5} · F ${r6}회 · 터치 pointerdown → 사격 ${r7}`);
    await c.close();
  }

  rec('E0', '콘솔 오류 없음 (모바일 세션)', errs.length === 0, errs.slice(0, 3).join(' | ') || '없음');
  const fail = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - fail}/${results.length} 통과`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
