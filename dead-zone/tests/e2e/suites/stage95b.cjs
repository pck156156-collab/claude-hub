// 9.5 추가 수정 검증: 세로 화면 비율 · 근접 자동 타겟팅 (Playwright Chromium 모바일 에뮬레이션 + CDP 터치)
const { chromium, devices } = require('playwright');
const url = process.argv[2];
const outDir = process.argv[3] || '.';
const results = [];
const rec = (id, name, pass, detail) => { results.push({ id, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`); };
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

(async () => {
  const b = await chromium.launch({ args: ARGS });
  const ctx = await b.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 }); // 세로로 시작
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await p.waitForTimeout(600);
  const E = (fn, arg) => p.evaluate(fn, arg);
  const cdp = await ctx.newCDPSession(p);
  const tap = async (sel, id = 9) => {
    const r = await E((s) => { const e = document.querySelector(s).getBoundingClientRect(); return [e.x + e.width / 2, e.y + e.height / 2]; }, sel);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...held.values(), { x: r[0], y: r[1], id }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: r[0], y: r[1], id }] });
  };
  const held = new Map();
  const hold = async (id, x, y, dx, dy) => {
    held.set(id, { x, y, id });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...held.values()] });
    held.set(id, { x: x + dx, y: y + dy, id });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [...held.values()] });
  };
  const release = async (id) => { const t = held.get(id); held.delete(id); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [t] }); };

  // 화면 비율 측정: 초점 주변 1m 를 카메라 '오른쪽' · '위쪽' 방향으로 투영했을 때 화면 픽셀 길이 비 (1 이면 늘어남 없음)
  // + 캔버스 버퍼 · CSS · 카메라 비율 일치 + 캐릭터(1.8m) 화면 높이
  const measure = () => E(() => {
    const g = window.__game, cam = g.gameCamera.camera, cv = g.renderer.domElement;
    const V = g.player.position.constructor;
    const f = new V(g.gameCamera.focus.x, 1, g.gameCamera.focus.z);
    const r = new V().setFromMatrixColumn(cam.matrixWorld, 0).normalize(), u = new V().setFromMatrixColumn(cam.matrixWorld, 1).normalize();
    const W = cv.clientWidth, H = cv.clientHeight;
    const px = (v) => { const q = v.clone().project(cam); return [(q.x + 1) / 2 * W, (1 - q.y) / 2 * H]; };
    const d = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1]);
    const c0 = px(f), cr = px(f.clone().addScaledVector(r, 0.5)), cu = px(f.clone().addScaledVector(u, 0.5));
    const pp = g.player.position;
    const feet = px(new V(pp.x, 0, pp.z)), head = px(new V(pp.x, 1.8, pp.z));
    const pm = cam.projectionMatrix.elements;
    return { buf: [cv.width, cv.height], css: [W, H], bufAR: cv.width / cv.height, cssAR: W / H, camAR: cam.aspect, projAR: pm[5] / pm[0],
      stretch: d(c0, cr) / d(c0, cu), charPx: d(feet, head), fov: cam.fov, dist: g.gameCamera.framing.distance, tf: getComputedStyle(cv).transform };
  });
  const okAR = (m) => Math.abs(m.bufAR - m.cssAR) < 0.01 && Math.abs(m.camAR - m.cssAR) < 0.002 && Math.abs(m.projAR - m.camAR) < 0.002 && Math.abs(m.stretch - 1) < 0.03 && m.tf === 'none';
  const fmt = (m) => `버퍼 ${m.buf.join('×')} · CSS ${m.css.join('×')} · 카메라 ${m.camAR.toFixed(3)} · 투영 ${m.projAR.toFixed(3)} · 가로/세로 1m 픽셀비 ${m.stretch.toFixed(3)} · 캐릭터 ${m.charPx.toFixed(0)}px · FOV ${m.fov.toFixed(0)}° 거리 ${m.dist.toFixed(1)}`;

  // ══ V1. 세로 메인 메뉴: 맵 카드 · 미리보기 비율
  const menu = await E(() => {
    const cards = [...document.querySelectorAll('.map-card')].map((c) => { const r = c.getBoundingClientRect(); const cv = c.querySelector('canvas'); return { w: r.width, h: r.height, pw: cv.clientWidth, ph: cv.clientHeight, iw: cv.width, ih: cv.height }; });
    const fit = document.querySelector('.menu-panel').getBoundingClientRect().width <= innerWidth;
    return { cards, fit, scrollW: document.querySelector('.menu-panel').scrollWidth <= document.querySelector('.menu-panel').clientWidth + 1 };
  });
  await p.screenshot({ path: `${outDir}/v95b_menu_portrait.png` });
  const mm = await measure();
  rec('V1', '세로 메인 메뉴: 맵 카드가 세로로 길쭉해지지 않음 · 미리보기 정사각형(비균등 확대 없음) · 배경 3D 비율 정상',
    menu.cards.every((c) => c.w > c.h && c.pw === c.ph && c.iw === c.ih && Math.abs(c.pw / c.ph - c.iw / c.ih) < 0.01) && menu.fit && menu.scrollW && okAR(mm),
    `카드 ${menu.cards.map((c) => `${c.w.toFixed(0)}×${c.h.toFixed(0)} (미리보기 ${c.pw}×${c.ph}, 원본 ${c.iw}×${c.ih})`).join(' / ')} · 가로 넘침 없음 ${menu.scrollW} · 배경: ${fmt(mm)}`);

  // 게임 시작 (세로)
  await p.locator('#btn-start').tap(); // 세로 메뉴는 길어서 버튼이 아래에 있음 → 스크롤 후 탭
  await E(() => {
    const g = window.__game; g.stop(); g.zombies.spawningEnabled = false; g.env.enabled = false; g.player.receiveAttack = () => false;
    for (const z of g.zombies.zombies) if (z.alive) z.health = 0;
    for (let i = 0; i < 30; i++) g.advance(1 / 60, false);
    const V = g.player.position.constructor;
    window.T = {
      V,
      run(n, draw = false) { for (let i = 0; i < n; i++) g.advance(1 / 60, draw); },
      open(r, cx, cz) { for (let d = 0; d < 46; d += 1) for (let a = 0; a < 24; a++) { const x = cx + Math.sin(a / 24 * 6.283) * d, z = cz + Math.cos(a / 24 * 6.283) * d; if (Math.abs(x) < 40 && Math.abs(z) < 40 && !g.world.collision.overlapsCircle(x, z, r)) return [x, z]; } return null; },
      tp(x, z, yaw = 0) { g.player.teleport(new V(x, 0, z), yaw); g.player.velocity.set(0, 0, 0); g.gameCamera.snap(g.player.position); },
      clear() { for (const z of g.zombies.zombies) { g.registry.remove(z); z.state = 'dead'; } g.zombies.zombies.length = 0; },
      // 정지한 좀비 (AI 멈춤) · 체력 크게 → 맞은 피해를 정확히 측정
      z(x, z) { const zb = g.zombies.spawnKind('walker', x, z); zb.state = 'chase'; zb.stateTime = 9; zb.maxHealth = zb.health = 5000; return zb; },
      freeze(on) { if (on) { g.__zstep = g.__zstep || g.zombies.step.bind(g.zombies); g.zombies.step = () => {}; } else if (g.__zstep) g.zombies.step = g.__zstep; },
      yawTo(zb) { const P = g.player.position; return Math.atan2(zb.position.x - P.x, zb.position.z - P.z); },
      angDiff(a, c) { return Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))) * 180 / Math.PI; },
    };
    const s = T.open(1.6, 0, 0); T.tp(s[0], s[1]);
    T.run(10, true);
  });

  // ══ V2. 세로 게임 화면 비율 · 캐릭터 크기
  const mp = await measure();
  await p.screenshot({ path: `${outDir}/v95b_play_portrait.png` });
  // ══ V3. 세로 → 가로 회전
  await p.setViewportSize({ width: 915, height: 412 }); await p.waitForTimeout(300);
  await E(() => T.run(2, true));
  const ml = await measure();
  const stL = await E(() => window.__game.state);
  await p.screenshot({ path: `${outDir}/v95b_play_landscape.png` });
  // ══ V4. 가로 → 세로 회전
  await p.setViewportSize({ width: 412, height: 915 }); await p.waitForTimeout(300);
  await E(() => T.run(2, true));
  const mp2 = await measure();
  const stP = await E(() => window.__game.state);
  rec('V2', '세로 게임 화면: 버퍼 = CSS = 카메라 비율, 비균등 늘어남 없음(1m 가로/세로 픽셀비 ≈ 1), 캔버스 transform 없음', okAR(mp), fmt(mp));
  rec('V3', '세로 → 가로 회전: 비율 · 투영 행렬 즉시 갱신, 게임 계속', okAR(ml) && stL === 'playing' && ml.fov === 42, fmt(ml) + ` · 상태 ${stL}`);
  rec('V4', '가로 → 세로 회전: 비율 · 투영 행렬 갱신, 세로 화면 구성 적용, 게임 계속', okAR(mp2) && stP === 'playing' && mp2.fov > 42, fmt(mp2) + ` · 상태 ${stP}`);
  rec('V5', '세로 화면 캐릭터 크기: 가로 화면과 비슷 (너무 작아지지 않음, 0.7~1.5배) · 월드 스케일 불변',
    mp.charPx / ml.charPx > 0.7 && mp.charPx / ml.charPx < 1.5 && await E(() => window.__game.world.root.scale.toArray().every((v) => v === 1) && window.__game.scene.scale.toArray().every((v) => v === 1)),
    `캐릭터 1.8m 화면 높이: 세로 ${mp.charPx.toFixed(0)}px / 가로 ${ml.charPx.toFixed(0)}px (${(mp.charPx / ml.charPx).toFixed(2)}배) · 장면 · 월드 스케일 1`);

  // ══ V6. 세로 터치 HUD: 필수 정보 · 겹침 없음
  await E(() => { T.run(1, true); window.__game.ui.setBoss({ name: 'TEST BOSS', health: 500, maxHealth: 1000, phase: 1 }); });
  const hud = await E(() => {
    const vis = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return st.display !== 'none' && r.width > 0 && r.height > 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.top >= -1 ? r : null; };
    const need = { HP: '.health', XP: '.xp', 레벨: '#xp-level', 웨이브: '.wave-label', 시간: '#survive-time', 총기탄약: '.tc-slot.active', 근접: '.tc-melee', 보스HP: '.boss-bar', 처치: '.hud-tr' };
    const shown = {}; for (const [k, s] of Object.entries(need)) shown[k] = !!vis(s);
    const huds = ['.hud-tl .health', '.xp', '.wave-box', '.objective', '.hud-tr', '.hud-boss'].map((s) => [s, vis(s)]).filter((x) => x[1]);
    const ctl = ['.tc-melee', '.tc-reload', '.tc-slot[data-slot="0"]', '.tc-slot[data-slot="1"]', '.tc-pause', '.tc-stick.left .tc-base', '.tc-stick.right .tc-base'].map((s) => [s, vis(s)]).filter((x) => x[1]);
    const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const over = [];
    const all = [...huds, ...ctl];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (hit(all[i][1], all[j][1])) over.push(`${all[i][0]}×${all[j][0]}`);
    const tr = document.querySelector('.hud-tr').getBoundingClientRect();
    return { shown, over, ctl: ctl.length, trH: tr.height };
  });
  await p.screenshot({ path: `${outDir}/v95b_hud_portrait.png` });
  await E(() => window.__game.ui.setBoss(null));
  rec('V6', '세로 터치 HUD: 필수 정보 표시 · HUD/버튼/조이스틱끼리 겹침 없음',
    Object.values(hud.shown).every(Boolean) && hud.over.length === 0 && hud.ctl === 7 && hud.trH < 80,
    `${Object.entries(hud.shown).map(([k, v]) => `${k}${v ? '✓' : '✗'}`).join(' ')} · 겹침 ${hud.over.join(', ') || '없음'} · 처치 상자 높이 ${hud.trH.toFixed(0)}px`);

  // ══ 근접 자동 타겟팅 (터치 근접 버튼)
  const VW = () => E(() => [innerWidth, innerHeight]);
  // 기본 상황: 플레이어는 화면 위(북쪽 -z 쪽 아닌 고정 방향)를 조준 → 좀비는 뒤쪽 · 옆쪽에 배치
  const setup = (id, list) => E(({ id, list }) => {
    const g = window.__game; T.freeze(true); T.clear(); g.weapons.equipMelee(id); g.melee.reset(); g.weapons.current.cancelReload();
    const s = T.open(2.6, 0, 0); T.tp(s[0], s[1], 0); T.run(3);
    const P = g.player.position; const r = g.weapons.meleeStats.range;
    const base = g.player.bodyAimYaw; // 각도는 플레이어가 바라보는 방향 기준 (180 = 바로 뒤)
    window.__zs = list.map(([ang, surf]) => { const d = r * surf + 0.45; const a = base + ang * Math.PI / 180; return T.z(P.x + Math.sin(a) * d, P.z + Math.cos(a) * d); });
    T.run(1);
    return { aim: g.player.aimYaw * 180 / Math.PI, range: r };
  }, { id, list });
  const swing = (frames = 50) => E((frames) => {
    const g = window.__game; const yaw0 = g.player.aimYaw; const zs = window.__zs; const h0 = zs.map((z) => z.health);
    const P0 = g.player.position.clone();
    let face = null, minYaw = null;
    for (let i = 0; i < frames; i++) { T.run(1); if (g.melee.busy && face === null) face = g.player.aimYaw; }
    const t = g.melee.lastAutoTarget;
    return { target: t ? zs.indexOf(t) : -1, dmg: zs.map((z, i) => +(h0[i] - z.health).toFixed(1)), face: face === null ? null : face, yaw0, yawEnd: g.player.aimYaw, swings: g.melee.swings, moved: g.player.position.distanceTo(P0), toT: t ? T.yawTo(t) : null };
  }, frames);

  // M1. 가장 가까운 좀비를 바라보고 공격 (조준 반대쪽 · 옆쪽 · 가까움/먼 것 섞기)
  await setup('bat', [[180, 0.75], [100, 0.35], [250, 0.6]]);
  await tap('.tc-melee');
  const m1 = await swing();
  const faceErr1 = await E((f) => T.angDiff(f, Math.atan2(window.__zs[1].position.x - window.__game.player.position.x, window.__zs[1].position.z - window.__game.player.position.z)), m1.face);
  rec('M1', '근접 버튼: 사거리 안 가장 가까운 좀비를 골라 그쪽으로 즉시 회전 후 공격 (위치 이동 없음)',
    m1.target === 1 && faceErr1 < 3 && m1.dmg[1] > 0 && m1.moved < 1e-6,
    `후보 거리(표면) 0.75/0.35/0.6 × 사거리 → 선택 ${m1.target}번(0.35) · 회전 오차 ${faceErr1.toFixed(2)}° · 피해 ${m1.dmg.join('/')} · 위치 변화 ${m1.moved.toFixed(4)}m`);

  // M2. 사거리 밖만 있으면: 대상 없음 · 기존 방향 공격 · 피해 없음
  const s2 = await setup('bat', [[180, 1.3], [90, 1.15]]);
  await tap('.tc-melee');
  const m2 = await swing();
  rec('M2', '사거리 밖 좀비는 고르지 않음 → 원래 바라보던 방향으로 공격, 피해 없음, 회전 없음',
    m2.target === -1 && m2.swings === 1 && m2.dmg.every((d) => d === 0) && T_ang(m2.face, m2.yaw0) < 0.5,
    `사거리 ${s2.range} · 표면 거리 ×1.3 · ×1.15 → 대상 ${m2.target} · 공격 ${m2.swings}회 · 피해 ${m2.dmg.join('/')} · 방향 변화 ${T_ang(m2.face, m2.yaw0).toFixed(2)}°`);

  // M3. 장애물 뒤 좀비 제외 (벽 뒤 가까운 좀비 vs 열린 곳 먼 좀비)
  const m3s = await E(() => {
    const g = window.__game; T.freeze(true); T.clear(); g.weapons.equipMelee('bat'); g.melee.reset();
    const range = g.weapons.meleeStats.range; const col = g.world.collision; const ray = { t: 0, x: 0, z: 0, nx: 0, nz: 0, collider: null };
    for (let gx = -38; gx <= 38; gx += 0.7) for (let gz = -38; gz <= 38; gz += 0.7) {
      if (col.overlapsCircle(gx, gz, 0.6)) continue;
      for (let a = 0; a < 16; a++) {
        const ang = a / 16 * Math.PI * 2; const d = 0.45 + range * 0.8;
        const zx = gx + Math.sin(ang) * d, zz = gz + Math.cos(ang) * d;
        if (col.overlapsCircle(zx, zz, 0.45)) continue;
        if (!col.raycast(gx, gz, zx, zz, 0.9, ray)) continue;
        // 열린 쪽 (반대 방향) 에 더 먼 좀비를 둘 수 있는지
        const ox = gx - Math.sin(ang) * (0.45 + range * 0.9), oz = gz - Math.cos(ang) * (0.45 + range * 0.9);
        if (col.overlapsCircle(ox, oz, 0.45) || col.raycast(gx, gz, ox, oz, 0.9, ray)) continue;
        T.tp(gx, gz, ang + Math.PI / 2); T.run(2);
        window.__zs = [T.z(zx, zz), T.z(ox, oz)]; T.run(1);
        return { found: true, at: [gx.toFixed(1), gz.toFixed(1)] };
      }
    }
    return { found: false };
  });
  let m3 = null;
  if (m3s.found) { await tap('.tc-melee'); m3 = await swing(); }
  rec('M3', '장애물(벽 · 건물) 뒤 좀비 제외: 벽 뒤 더 가까운 좀비 대신 열린 곳 좀비 선택',
    m3s.found && m3.target === 1 && m3.dmg[0] === 0 && m3.dmg[1] > 0,
    m3s.found ? `위치 (${m3s.at}) · 벽 뒤 좀비(표면 ×0.8) / 열린 곳(×0.9) → 선택 ${m3.target} · 피해 ${m3.dmg.join('/')}` : '벽을 사이에 둔 배치를 찾지 못함');

  // M4. 여러 좀비: 범위 무기(방망이)는 대상 중심 부채꼴 · 최대 대상 수 · 공격 각도 밖은 안 맞음
  await setup('bat', [[200, 0.3], [180, 0.5], [225, 0.5], [160, 0.7], [240, 0.7], [20, 0.4], [200, 0.62]]);
  await tap('.tc-melee');
  const m4 = await swing();
  const st4 = await E(() => window.__game.weapons.meleeStats);
  const hit4 = m4.dmg.filter((d) => d > 0).length;
  rec('M4', '여러 좀비: 가장 가까운 대상을 중심으로 휘두름 · 최대 대상 수 · 공격 각도 지킴 (반대편 좀비는 안 맞음)',
    m4.target === 0 && hit4 === Math.min(st4.maxTargets, 6) && m4.dmg[5] === 0,
    `방망이(최대 ${st4.maxTargets}마리, ${st4.arcDeg}°) · 선택 ${m4.target}번 · 맞은 수 ${hit4} · 피해 ${m4.dmg.join('/')} (5번 = 반대쪽 20°, 피해 ${m4.dmg[5]})`);

  // M5. 근접 무기 4종 (조준 반대쪽 좀비)
  const m5 = [];
  for (const id of ['knife', 'machete', 'bat', 'axe']) {
    await setup(id, [[180, 0.5]]);
    await tap('.tc-melee');
    const r = await swing(60);
    const exp = await E(() => window.__game.weapons.meleeStats.damage);
    m5.push({ id, target: r.target, dmg: r.dmg[0], exp });
  }
  rec('M5', '근접 무기 4종 모두: 뒤쪽 좀비를 자동으로 바라보고 명중 · 피해는 무기 기본 공격력 그대로',
    m5.every((r) => r.target === 0 && r.dmg >= r.exp - 0.01),
    m5.map((r) => `${r.id} 피해 ${r.dmg} (공격력 ${r.exp})`).join(' · '));

  // M6. 이동하면서 근접 (왼쪽 조이스틱 유지)
  await setup('machete', [[90, 0.4]]);
  const [w, h] = await VW();
  await hold(1, w * 0.2, h * 0.8, 0, -70);
  await tap('.tc-melee');
  const m6 = await swing(40);
  await release(1);
  rec('M6', '이동하면서 근접: 이동은 계속되고 공격은 자동 대상으로', m6.target === 0 && m6.dmg[0] > 0 && m6.moved > 0.5,
    `이동 ${m6.moved.toFixed(2)}m · 선택 ${m6.target} · 피해 ${m6.dmg[0]}`);

  // M7. 오른쪽 조준 중 근접 → 공격 순간 자동 방향 우선, 끝나면 조준 방향 복귀 · 사격 재개
  await setup('knife', [[0, 0.3]]); // 임시 (아래에서 재배치)
  const [w2, h2] = await VW();
  await hold(2, w2 * 0.75, h2 * 0.8, 70, 0); // 화면 오른쪽 조준
  const m7a = await E(() => { const g = window.__game; T.clear(); T.run(20); const yaw = g.player.aimYaw; const P = g.player.position; const back = yaw + Math.PI; window.__zs = [T.z(P.x + Math.sin(back) * 1.2, P.z + Math.cos(back) * 1.2)]; T.run(1); return { yaw, aim: g.controller.command.aimPoint.clone(), shots: g.weapon.shotsFired }; });
  await tap('.tc-melee');
  const m7 = await E((a) => {
    const g = window.__game; let face = null;
    for (let i = 0; i < 4; i++) { T.run(1); if (g.melee.busy && face === null) face = g.player.aimYaw; }
    const during = g.player.aimYaw;
    let n = 0; while (g.melee.busy && n++ < 120) T.run(1);
    T.run(3);
    const after = g.player.aimYaw; const s0 = g.weapon.shotsFired; T.run(30);
    return { face, during, after, yaw0: a.yaw, dmg: 5000 - window.__zs[0].health, shotsAfter: g.weapon.shotsFired - s0, aimSame: g.controller.command.aimPoint.distanceTo(g.player.position) > 1 };
  }, { yaw: m7a.yaw });
  await release(2);
  const turned = T_ang(m7.during, m7.yaw0), back = T_ang(m7.after, m7.yaw0);
  rec('M7', '조준 조이스틱을 누른 채 근접: 공격 동안 자동 대상 방향 우선 → 끝나면 조이스틱 조준 방향 복귀 · 사격 재개',
    turned > 150 && back < 2 && m7.dmg > 0 && m7.shotsAfter >= 2,
    `공격 중 조준 대비 ${turned.toFixed(0)}° 회전(뒤쪽 좀비) · 피해 ${m7.dmg} · 공격 후 조준 방향 차이 ${back.toFixed(2)}° · 복귀 후 0.5초 사격 ${m7.shotsAfter}발`);

  // M8. 가로 화면에서도 동일
  await p.setViewportSize({ width: 915, height: 412 }); await p.waitForTimeout(300);
  await setup('bat', [[180, 0.7], [270, 0.4]]);
  await tap('.tc-melee');
  const m8 = await swing();
  rec('M8', '가로 화면에서도 동일하게 동작 (세로 M1~M7 과 같은 규칙)', m8.target === 1 && m8.dmg[1] > 0,
    `가로: 선택 ${m8.target} (가까운 쪽) · 피해 ${m8.dmg.join('/')}`);

  // M9. 설정에서 끄면 자동 타겟팅 없음 (기존 방향)
  await E(() => { window.__game.settings.meleeAutoTarget = false; });
  await setup('bat', [[180, 0.4]]);
  await tap('.tc-melee');
  const m9 = await swing();
  await E(() => { window.__game.settings.meleeAutoTarget = true; });
  const uiToggle = await E(() => document.querySelectorAll('[data-meleeauto]').length);
  rec('M9', '자동 타겟팅 설정 분리: 끄면 근접 버튼도 기존 방향으로 공격 · 설정 화면 체크박스 제공',
    m9.target === -1 && m9.dmg[0] === 0 && m9.swings === 1 && uiToggle === 2, `끔: 대상 ${m9.target} · 뒤쪽 좀비 피해 ${m9.dmg[0]} · 체크박스 ${uiToggle}개 (시작 · 일시정지)`);
  await E(() => T.freeze(false));
  await ctx.close();

  // ══ M10. PC F 키: 마우스 조준 방향 그대로 (자동 회전 없음)
  {
    const c = await b.newContext({ viewport: { width: 1280, height: 720 } }); const q = await c.newPage();
    await q.goto(url, { waitUntil: 'domcontentloaded' }); await q.waitForFunction(() => window.__game); await q.waitForTimeout(400);
    await q.click('#btn-start'); await q.mouse.move(1100, 360);
    const r0 = await q.evaluate(() => {
      const g = window.__game; g.stop(); g.zombies.spawningEnabled = false; g.env.enabled = false; g.player.receiveAttack = () => false;
      for (let i = 0; i < 10; i++) g.advance(1 / 60, false);
      g.zombies.step = () => {};
      const P = g.player.position; const yaw = g.player.bodyAimYaw; const back = yaw + Math.PI;
      const zb = g.zombies.spawnKind('walker', P.x + Math.sin(back) * 1.1, P.z + Math.cos(back) * 1.1); zb.health = zb.maxHealth = 5000; zb.state = 'chase'; zb.stateTime = 9;
      const front = g.zombies.spawnKind('walker', P.x + Math.sin(yaw) * 1.1, P.z + Math.cos(yaw) * 1.1); front.health = front.maxHealth = 5000; front.state = 'chase'; front.stateTime = 9;
      window.__pz = [zb, front]; g.advance(1 / 60, false);
      return { yaw: g.player.aimYaw, touch: g.touchMode };
    });
    await q.keyboard.press('KeyF');
    const r1 = await q.evaluate(() => { const g = window.__game; let maxTurn = 0; const y0 = g.player.aimYaw; for (let i = 0; i < 40; i++) { g.advance(1 / 60, false); maxTurn = Math.max(maxTurn, Math.abs(Math.atan2(Math.sin(g.player.aimYaw - y0), Math.cos(g.player.aimYaw - y0)))); } return { back: 5000 - window.__pz[0].health, front: 5000 - window.__pz[1].health, auto: g.melee.lastAutoTarget, turn: maxTurn * 180 / Math.PI }; });
    rec('M10', 'PC F 키: 기존과 동일하게 마우스 조준 방향으로 공격 (자동 회전 없음)',
      !r0.touch && r1.back === 0 && r1.front > 0 && r1.auto === null && r1.turn < 1,
      `앞(조준 방향) 좀비 피해 ${r1.front} · 뒤 좀비 피해 ${r1.back} · 자동 대상 ${r1.auto} · 회전 ${r1.turn.toFixed(2)}°`);
    await c.close();
  }

  rec('E0', '콘솔 오류 없음', errs.length === 0, errs.slice(0, 3).join(' | ') || '없음');
  const fail = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - fail}/${results.length} 통과`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

function T_ang(a, c) { if (a === null || c === null) return 999; return Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))) * 180 / Math.PI; }
