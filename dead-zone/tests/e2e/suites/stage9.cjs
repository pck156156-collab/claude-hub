// PROJECT DEAD ZONE 9단계 검증: 맵 3종 · 게임 모드 3종 · 환경 이벤트 · 기록 · 통합
const { chromium } = require('playwright');
const url = process.argv[2];
const results = [];
const rec = (id, name, pass, detail) => { results.push({ id, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`); };

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  // 이전 단계 기록 이전 확인용: 옛 키에 기록을 넣어 둔 상태로 시작
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('project-dead-zone.records', JSON.stringify({ time: 321, wave: 6, kills: 140 })); });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await p.waitForTimeout(800);
  const E = (fn, arg) => p.evaluate(fn, arg);

  // ── 메뉴: 맵 카드 · 미리보기 · 모드 카드
  const m0 = await E(() => {
    const cards = [...document.querySelectorAll('.map-card')];
    const prev = cards.map((c) => { const cv = c.querySelector('canvas'); const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++; return lit; });
    return { maps: cards.map((c) => c.dataset.map), modes: [...document.querySelectorAll('.mode-card')].map((c) => c.dataset.mode), prev, imgs: document.querySelectorAll('img').length, menu: !document.getElementById('screen-start').hidden, record: document.getElementById('menu-record').textContent };
  });
  rec('U0', '메인 메뉴: 맵 3 · 모드 3 · 실제 배치 기반 미리보기 · 이전 기록 이전', m0.maps.join() === 'city,factory,hospital' && m0.modes.join() === 'endless,challenge,hardcore' && m0.prev.every((n) => n > 500) && m0.imgs === 0 && m0.menu && m0.record.includes('05:21'),
    `맵 카드 ${m0.maps.join(',')} · 모드 ${m0.modes.join(',')} · 미리보기 그린 픽셀 ${m0.prev.join('/')} (이미지 파일 ${m0.imgs}개) · 메뉴 기록 "${m0.record}"`);

  await p.click('#btn-start');
  await E(() => {
    const g = window.__game; g.stop();
    const V = g.player.position.constructor;
    window.T = {
      V,
      run(n, fn) { for (let i = 0; i < n; i++) { g.advance(1 / 60, false); if (fn && fn(i) === true) return i; } return n; },
      map(id, mode = 'endless', diff = 'normal') { g.settings.map = id; g.settings.mode = mode; g.settings.difficulty = diff; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; g.env.enabled = false; },
      god() { g.player.receiveAttack = () => false; },
      open(r, cx, cz) { for (let d = 0; d < 46; d += 1) for (let a = 0; a < 24; a++) { const x = cx + Math.sin(a / 24 * 6.283) * d, z = cz + Math.cos(a / 24 * 6.283) * d; if (Math.abs(x) < 46 && Math.abs(z) < 46 && !g.world.collision.overlapsCircle(x, z, r)) return [x, z]; } return null; },
      tp(x, z) { g.player.teleport(new V(x, 0, z), Math.PI); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
      kill(z) { return g.combat.apply(z, { attackId: g.combat.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage: 1e7, critChance: 0, critMultiplier: 2, knockback: 0, point: z.position.clone(), direction: new V(1, 0, 0) }); },
      spawn(k, x, z, o) { const zb = g.zombies.spawnKind(k, x, z, o); zb.state = 'chase'; zb.stateTime = 9; return zb; },
      // 경로 격자: 시작점에서 도달 가능한 이동 칸 비율
      reach() { const n = g.zombies.nav; const N = n.size; const start = n.cellIndex(g.world.spawnPoint.x, g.world.spawnPoint.z); const seen = new Uint8Array(N * N); const q = [start]; seen[start] = 1; let c = 0; while (q.length) { const i = q.pop(); c++; const x = i % N, z = (i / N) | 0; for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, nz = z + dz; if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue; const j = nz * N + nx; if (seen[j] || n.blocked[j]) continue; seen[j] = 1; q.push(j); } } let free = 0; for (const v of n.blocked) if (!v) free++; return { reach: c, free }; },
    };
  });

  // ══ M1. 맵 3종 로딩 · 하나만 렌더 · 연결성
  const m1 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['city', 'factory', 'hospital']) {
      T.map(id);
      const roots = g.scene.children.filter((c) => c.name && c.name.startsWith('world-')).map((c) => c.name);
      const r = T.reach();
      let lights = 0; g.world.root.traverse((o) => { if (o.isPointLight) lights++; });
      out[id] = { roots, colliders: g.collision.colliders.length, sites: g.world.eventSites.length, occl: g.world.occluders.length, reach: +(r.reach / r.free).toFixed(3), free: r.free, spawn: [g.player.position.x, g.player.position.z].map((v) => +v.toFixed(1)), fog: g.scene.fog.color.getHexString(), lights, event: g.env.kind };
    }
    return out;
  });
  const ok1 = Object.entries(m1).every(([id, v]) => v.roots.length === 1 && v.roots[0] === `world-${id}` && v.colliders > 60 && v.sites >= 6 && v.occl >= 3 && v.reach > 0.97)
    && new Set(Object.values(m1).map((v) => v.fog)).size === 3 && new Set(Object.values(m1).map((v) => v.event)).size === 3;
  rec('M1', '맵 3종 로딩 · 한 번에 한 맵만 · 모든 이동 칸 연결', ok1, Object.entries(m1).map(([k, v]) => `${k}: 씬 맵 ${v.roots.join(',')} · 충돌체 ${v.colliders} · 가림 대상 ${v.occl} · 이벤트(${v.event}) 지점 ${v.sites} · 점광원 ${v.lights} · 안개 #${v.fog} · 이동 칸 ${v.free}개 중 시작점에서 도달 ${Math.round(v.reach * 100)}%`).join(' / '));

  // ══ M2 · M3. 장애물 충돌: 플레이어 · 좀비 · 보스가 벽을 통과하지 않음
  const m2 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['city', 'factory', 'hospital']) {
      T.map(id); T.god();
      const col = g.collision; let bad = 0, steps = 0, playerBad = 0;
      const ks = ['walker', 'runner', 'tank', 'spitter', 'exploder'];
      const zs = [];
      for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283; const q = T.open(0.9, g.player.position.x + Math.sin(a) * 18, g.player.position.z + Math.cos(a) * 18); if (q) zs.push(T.spawn(ks[i % 5], q[0], q[1], { elite: i === 3 })); }
      const bq = T.open(2.6, g.player.position.x + 15, g.player.position.z); if (bq) zs.push(T.spawn('boss', bq[0], bq[1]));
      // 플레이어는 8방향으로 장애물을 향해 달림
      let dir = 0;
      g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.moveX = Math.cos(dir); c.moveZ = Math.sin(dir); return c; };
      T.run(60 * 25, (i) => { if (i % 90 === 0) dir += 0.8; for (const z of zs) { if (!z.alive) continue; steps++; if (col.overlapsCircle(z.position.x, z.position.z, z.stats.radius * 0.7)) bad++; } if (col.overlapsCircle(g.player.position.x, g.player.position.z, 0.3)) playerBad++; });
      delete g.controller.update;
      const attacked = zs.filter((z) => z.lastAttackLanded || z.stats.kind === 'boss').length;
      out[id] = { n: zs.length, steps, bad, playerBad, bossPatterns: zs.find((z) => z.stats.kind === 'boss')?.cdB !== 0 };
    }
    return out;
  });
  rec('M2', '장애물 충돌: 플레이어 · 좀비 · 엘리트 · 보스 (맵마다 25초)', Object.values(m2).every((v) => v.bad === 0 && v.playerBad === 0 && v.n >= 12 && v.steps > 5000), Object.entries(m2).map(([k, v]) => `${k}: 적 ${v.n}마리 ${v.steps}회 검사 · 벽 겹침 ${v.bad} · 플레이어 벽 겹침 ${v.playerBad}`).join(' / '));

  // ══ M4. 유효한 위치에서만 생성 (실제 생성 루프, 웨이브 8)
  const m4 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['city', 'factory', 'hospital']) {
      T.map(id); T.god(); g.zombies.spawningEnabled = true;
      g.waves.time = 7 * 60 + 1; g.waves.step(0);
      let n = 0, bad = 0, near = 99, noPath = 0; const kinds = {};
      const on = g.zombies.onSpawned; g.zombies.onSpawned = (z) => { n++; kinds[z.stats.kind] = (kinds[z.stats.kind] || 0) + 1; if (g.collision.overlapsCircle(z.position.x, z.position.z, z.radius - 0.01) || Math.abs(z.position.x) > g.collision.bound || Math.abs(z.position.z) > g.collision.bound) bad++; near = Math.min(near, Math.hypot(z.position.x - g.player.position.x, z.position.z - g.player.position.z)); if (!Number.isFinite(g.zombies.nav.pathDistance(z.position.x, z.position.z))) noPath++; on && on(z); };
      // 플레이어는 맵 곳곳으로 이동
      const pts = [[0, 0], [20, 20], [-25, 10], [10, -30], [-20, -20]];
      for (const [x, z] of pts) { const q = T.open(0.6, x, z); T.tp(q[0], q[1]); T.run(60 * 8); }
      g.zombies.onSpawned = on;
      out[id] = { n, bad, near: +near.toFixed(1), noPath, kinds: Object.keys(kinds).length };
    }
    return out;
  });
  rec('M4', '좀비 생성 위치 (장애물 · 맵 밖 · 경로 없음 · 너무 가까움 없음)', Object.values(m4).every((v) => v.n > 20 && v.bad === 0 && v.noPath === 0 && v.near >= 17.9), Object.entries(m4).map(([k, v]) => `${k}: ${v.n}마리(${v.kinds}종) · 잘못된 위치 ${v.bad} · 경로 없음 ${v.noPath} · 최소 거리 ${v.near}m`).join(' / '));

  // ══ M5. 맵 전환 후 카메라 · 조준 · 사격 · 근접
  const m5 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['factory', 'hospital', 'city']) {
      T.map(id); T.god();
      g.input.mouseNdc.x = 0.35; g.input.mouseNdc.y = 0.15; g.input.mouseInside = true; T.run(3);
      const aim = g.controller.update(g.gameCamera.camera).aimPoint.clone();
      const focus = g.gameCamera.focus.distanceTo(new T.V(g.player.position.x, 0, g.player.position.z));
      { const st = { ...g.weapons.current.stats, spreadDeg: 0, moveSpreadDeg: 0 }; g.weapons.current.stats = st; g.weapons.current.shot.stats = st; }
      g.input.leftButton = true; T.run(1); const pr = g.projectiles.pool.find((q) => q.active); g.input.leftButton = false;
      const want = Math.atan2(aim.x - pr.pos.x, aim.z - pr.pos.z); const got = Math.atan2(pr.dir.x, pr.dir.z);
      out[id] = { focus: +focus.toFixed(2), err: +(Math.abs(Math.atan2(Math.sin(want - got), Math.cos(want - got))) * 180 / Math.PI).toFixed(2), swing: g.melee.tryAttack() };
      T.run(60);
    }
    return out;
  });
  rec('M5', '맵 전환 후 카메라 추적 · 마우스 조준 방향 · 사격 · 근접', Object.values(m5).every((v) => v.focus < 0.2 && v.err <= 0.1 && v.swing), Object.entries(m5).map(([k, v]) => `${k}: 카메라-플레이어 ${v.focus}m · 탄 방향 오차 ${v.err}° (퍼짐 0으로 고정) · 근접 ${v.swing}`).join(' / '));

  // ══ G6 · G8 · G7. 모드
  const g6 = await E(() => {
    const g = window.__game; const res = {};
    // 무한 생존: 승리 없음, 보스 처치해도 계속
    T.map('city', 'endless'); T.god(); const o = T.open(3, 0, 4); T.tp(o[0], o[1]);
    g.waves.time = 9 * 60 + 58; T.run(60 * 5); // 웨이브 10 도달
    const b1 = g.zombies.boss; if (b1) T.kill(b1); g.orbs.reset(); g.rewards.clear();
    T.run(30);
    res.endless = { wave: g.waves.wave, state: g.state, final: g.finalBossId, rules: g.rules.label };
    // 도전: 웨이브 10 도달만으로는 승리 아님, 웨이브 5 보스 처치도 승리 아님
    T.map('city', 'challenge'); T.god(); T.tp(o[0], o[1]);
    g.waves.time = 4 * 60 - 0.5; T.run(60 * 7); // 등장 2.8초 + 땅에서 올라오는 2.4초
    const w5 = g.zombies.boss; const w5id = w5?.id;
    if (w5) T.kill(w5); g.orbs.reset(); g.rewards.clear(); T.run(10);
    const after5 = g.state;
    g.waves.time = 10 * 60 - 0.5; T.run(60 * 1);
    const atWave10 = { state: g.state, wave: g.waves.wave, final: g.finalBossId };
    T.run(60 * 6); // 최종 보스 등장 (2.8초 뒤) + 올라오기
    const fb = g.zombies.boss; const finalSpawned = { id: fb?.id, isFinal: fb && fb.id === g.finalBossId, hp: fb?.maxHealth };
    T.run(60 * 20); // 처치하지 않고 20초
    const noKill = { state: g.state, wave: g.waves.wave };
    // 최종 보스 처치 → 승리
    if (fb) T.kill(fb);
    for (let i = 0; i < 200; i++) g.advance(1 / 60, false);
    res.challenge = {
      w5id, after5, atWave10, finalSpawned, noKill, state: g.state, title: document.getElementById('go-title').textContent, kicker: document.getElementById('go-kicker').textContent, meta: document.getElementById('go-meta').textContent,
      shown: !document.getElementById('screen-gameover').hidden, victory: document.getElementById('screen-gameover').classList.contains('victory'), best: g.records.best, weapons: document.getElementById('go-weapons').textContent, level: document.getElementById('go-level').textContent,
    };
    return res;
  });
  rec('G6', '무한 생존: 기존 규칙 (웨이브 10 · 보스 처치 후에도 계속, 승리 없음)', g6.endless.state === 'playing' && g6.endless.wave >= 10 && g6.endless.final === -1, JSON.stringify(g6.endless));
  const c = g6.challenge;
  rec('G7', '10웨이브 도전: 웨이브 10 최종 보스 처치 → MISSION COMPLETE · 클리어 기록', c.finalSpawned.isFinal && c.finalSpawned.hp === 4800 && c.state === 'gameover' && c.shown && c.victory && c.title === 'MISSION COMPLETE' && c.best.cleared && c.best.bestClear > 0,
    `최종 보스 체력 ${c.finalSpawned.hp} · 처치 후 ${c.state} · "${c.kicker} / ${c.title}" · ${c.meta} · 레벨 ${c.level} · ${c.weapons} · 기록 클리어 ${c.best.cleared} 최단 ${Math.round(c.best.bestClear)}초`);
  rec('G8', '보스를 처치하지 않으면 승리하지 않음', c.after5 === 'playing' && c.atWave10.state === 'playing' && c.atWave10.final === -1 && c.noKill.state === 'playing',
    `웨이브 5 보스 처치 후 ${c.after5} · 웨이브 10 도달(최종 보스 등장 전) ${c.atWave10.state} · 최종 보스 생존 20초 ${c.noKill.state} (웨이브 ${c.noKill.wave})`);

  // ══ G9. 하드코어 규칙
  const g9 = await E(() => {
    const g = window.__game; T.map('city', 'hardcore', 'easy');
    const r = g.rules; const z = g.zombies;
    const res = { label: r.label, diff: r.difficultyId, hp: g.player.health, max: g.player.maxHealth, walker: z.statsFor('walker').attackDamage, special: z.mode.specialWeight, interval: z.effectiveInterval, bossHeal: 0, eliteHeal: 0 };
    // 보스 처치 회복 · 엘리트 회복
    T.god(); g.player.health = 20; const o = T.open(3, 0, 4); T.tp(o[0], o[1]);
    const bz = T.spawn('boss', o[0] + 6, o[1]); T.kill(bz); res.bossHeal = Math.round(g.player.health - 20); g.rewards.clear(); g.orbs.reset();
    g.player.health = 20; const el = T.spawn('walker', o[0] + 4, o[1], { elite: true }); T.kill(el); res.eliteHeal = Math.round(g.player.health - 20);
    // 메뉴의 난이도 버튼 잠금
    g.goToMenu(); g.settings.mode = 'hardcore'; g.refreshMenu();
    res.locked = [...document.querySelectorAll('#screen-start .difficulty-group button')].map((b) => `${b.dataset.difficulty}:${b.disabled ? 'off' : 'on'}`).join(',');
    const p9 = g.weapons.gun('p9').stats; res.ar = [p9.damage, p9.fireRate].join('/');
    return res;
  });
  rec('G9', '하드코어: 시작 체력 70% · 적 피해 ×1.25 · 특수 증가 · 회복 감소 · 어려움 고정', g9.hp === 70 && g9.max === 100 && g9.walker === 12.5 && g9.special > 1.4 && g9.bossHeal === 15 && g9.eliteHeal === 4 && g9.diff === 'hard' && g9.locked === 'easy:off,normal:off,hard:on' && g9.ar === '35/3',
    `${g9.label} · 체력 ${g9.hp}/${g9.max} · 워커 피해 ${g9.walker} (어려움 1.3 과 중복 곱 없음) · 특수 비율 ×${g9.special} · 보스 처치 회복 ${g9.bossHeal} · 엘리트 회복 ${g9.eliteHeal} · 난이도 버튼 ${g9.locked} · P9 ${g9.ar}`);

  // ══ G10. 기록: 조합별 분리 · 이전 기록 이전 · 새로고침 후 유지
  const g10 = await E(() => {
    const g = window.__game; const R = g.records;
    R.setCombo('factory', 'endless', 'normal'); R.submit({ time: 100, wave: 2, kills: 10, level: 3 });
    R.setCombo('hospital', 'challenge', 'easy'); R.submit({ time: 700, wave: 11, kills: 300, level: 15 }, true);
    R.setCombo('city', 'hardcore', 'hard'); R.submit({ time: 50, wave: 1, kills: 5, level: 2 });
    return { raw: JSON.parse(localStorage.getItem('project-dead-zone.records.v2')) };
  });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__game);
  const g10b = await E(() => { const R = window.__game.records; return { cityNormal: R.get('city', 'endless', 'normal'), factory: R.get('factory', 'endless', 'normal'), hosp: R.get('hospital', 'challenge', 'easy'), hospEndless: R.get('hospital', 'endless', 'easy'), hard: R.get('city', 'hardcore', 'hard') }; });
  const ok10 = g10b.cityNormal.time === 321 && g10b.factory.time === 100 && g10b.factory.level === 3 && g10b.hosp.cleared && g10b.hosp.bestClear === 700 && g10b.hospEndless.time === 0 && g10b.hard.kills === 5 && Object.keys(g10.raw).length >= 4;
  rec('G10', '기록: 맵 · 모드 · 난이도 조합별 저장 · 이전 기록 이전 · 새로고침 후 유지', ok10, `저장 조합 ${Object.keys(g10.raw).join(', ')} / 새로고침 후: 도시·무한·보통(옛 기록) ${g10b.cityNormal.time}초 · 공장 ${g10b.factory.time}초 Lv${g10b.factory.level} · 병원·도전·쉬움 클리어 ${g10b.hosp.cleared} 최단 ${g10b.hosp.bestClear}초 · 병원·무한·쉬움 ${g10b.hospEndless.time}초 (덮어쓰지 않음)`);

  await p.click('#btn-start');
  await E(() => {
    const g = window.__game; g.stop(); const V = g.player.position.constructor;
    window.T = Object.assign(window.T || {}, {
      V, run(n, fn) { for (let i = 0; i < n; i++) { g.advance(1 / 60, false); if (fn && fn(i) === true) return i; } return n; },
      map(id, mode = 'endless', diff = 'normal') { g.settings.map = id; g.settings.mode = mode; g.settings.difficulty = diff; g.startRun(); g.stop(); g.zombies.spawningEnabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; },
      tp(x, z) { g.player.teleport(new V(x, 0, z), Math.PI); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
      open(r, cx, cz) { for (let d = 0; d < 46; d += 1) for (let a = 0; a < 24; a++) { const x = cx + Math.sin(a / 24 * 6.283) * d, z = cz + Math.cos(a / 24 * 6.283) * d; if (Math.abs(x) < 46 && Math.abs(z) < 46 && !g.world.collision.overlapsCircle(x, z, r)) return [x, z]; } return null; },
      spawn(k, x, z, o) { const zb = g.zombies.spawnKind(k, x, z, o); zb.state = 'chase'; zb.stateTime = 9; return zb; },
      kill(z) { return g.combat.apply(z, { attackId: g.combat.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage: 1e7, critChance: 0, critMultiplier: 2, knockback: 0, point: z.position.clone(), direction: new V(1, 0, 0) }); },
      freeze(z) { z.stats = { ...z.stats, moveSpeed: 0, attackRange: 0, attackType: 'none', steerRate: 0 }; z.behavior = { chase: () => true }; },
    });
  });

  // ══ E11 · E12. 맵별 이벤트 발생 · 표시 범위 = 피해 범위
  const e11 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['city', 'factory', 'hospital']) {
      T.map(id); const env = g.env;
      const log = []; g.player.receiveAttack = (h) => { if (h.sourceId.startsWith('env')) log.push(h.damage); return true; };
      // 자연 발생: 첫 대기 후 80초 동안 (플레이어는 지점 근처)
      const s0 = g.world.eventSites[0]; const q = T.open(0.6, s0.x + 6, s0.z + 6); T.tp(q[0], q[1]);
      env.timer = 1; let started = 0, warnSec = 0, shown = 0;
      T.run(60 * 80, () => { if (env.phase === 'warn') { warnSec += 1 / 60; if (g.telegraphs.drawn.length) shown++; } });
      started = env.stats.started;
      // 범위 판정: 경계 바로 안 · 바로 밖
      const def = g.world.def.event; const res = {};
      for (const [label, off] of [['inside', -0.2], ['outside', 0.25]]) {
        env.phase = 'idle'; env.timer = 99; log.length = 0;
        const site = g.world.eventSites[2]; env.trigger(2);
        const z = env.zone; let px, pz;
        if (z.shape === 'circle') { px = z.x + (z.radius + off); pz = z.z; }
        else { px = z.x + Math.sin(z.yaw) * z.radius * 0.5 + Math.cos(z.yaw) * (z.half + off); pz = z.z + Math.cos(z.yaw) * z.radius * 0.5 - Math.sin(z.yaw) * (z.half + off); }
        g.player.position.set(px, 0, pz); g.player.prevPosition?.copy?.(g.player.position);
        const drawnZone = { ...z };
        for (let i = 0; i < 60 * (def.warn + def.active + 0.3); i++) { g.player.position.set(px, 0, pz); g.player.velocity.set(0, 0, 0); g.advance(1 / 60, false); }
        res[label] = { hits: log.length, dmg: Math.round(log.reduce((a, b) => a + b, 0)), shape: drawnZone.shape, r: drawnZone.radius, half: drawnZone.half };
      }
      out[id] = { kind: env.kind, started, warnSec: +(warnSec / Math.max(1, started)).toFixed(2), shown: shown > 0, ...res };
    }
    return out;
  });
  rec('E11', '맵별 환경 이벤트 자연 발생 (경고 → 방출/지속)', Object.values(e11).every((v) => v.started >= 3 && v.shown) && e11.city.kind === 'spark' && e11.factory.kind === 'steam' && e11.hospital.kind === 'gas',
    Object.entries(e11).map(([k, v]) => `${k}(${v.kind}): 80초 ${v.started}회 · 경고 평균 ${v.warnSec}초 · 바닥 표시 ${v.shown}`).join(' / '));
  rec('E12', '경고 범위 = 실제 피해 범위 (경계 0.2m 안 피해 · 0.25m 밖 피해 없음)', Object.values(e11).every((v) => v.inside.hits >= 1 && v.outside.hits === 0),
    Object.entries(e11).map(([k, v]) => `${k}: ${v.inside.shape} ${v.inside.r}${v.inside.shape === 'lane' ? `×${(v.inside.half * 2).toFixed(1)}` : ''} → 안쪽 ${v.inside.hits}회 ${v.inside.dmg} · 바깥 ${v.outside.hits}회`).join(' / '));

  // ══ E13. 일시정지 · 레벨업 화면 중 이벤트 정지
  const e13 = await E(() => {
    const g = window.__game; T.map('factory'); g.env.trigger(0);
    const t0 = g.env.timer, ph0 = g.env.phase;
    g.pause('test'); for (let i = 0; i < 120; i++) g.advance(1 / 60, false);
    const t1 = g.env.timer, st = g.state;
    g.beginPlay(); g.stop(); g.experience.collect(30); T.run(2);
    const lv = g.state; const t2 = g.env.timer; for (let i = 0; i < 120; i++) g.advance(1 / 60, false); const t3 = g.env.timer;
    return { ph0, t0: +t0.toFixed(3), t1: +t1.toFixed(3), st, lv, t2: +t2.toFixed(3), t3: +t3.toFixed(3) };
  });
  rec('E13', '일시정지 · 레벨업 화면 중 환경 이벤트 정지', e13.ph0 === 'warn' && e13.st === 'paused' && e13.t0 === e13.t1 && e13.lv === 'levelup' && e13.t2 === e13.t3, `경고 타이머 ${e13.t0} → 일시정지 2초 뒤 ${e13.t1} · 레벨업 화면 2초 ${e13.t2} → ${e13.t3}`);

  // ══ E14. 이벤트로 죽은 적: 처치 수 · 경험치 · 폭발 좀비 폭발 없음
  const e14 = await E(() => {
    const g = window.__game; T.map('city'); g.player.receiveAttack = () => false;
    const s = g.world.eventSites[0]; const q = T.open(0.6, s.x + 8, s.z); T.tp(q[0], q[1]);
    const z1 = T.spawn('walker', s.x + 0.5, s.z); T.freeze(z1); z1.health = 30;
    const z2 = T.spawn('exploder', s.x - 0.5, s.z + 0.5); T.freeze(z2); z2.health = 30;
    let dropped = 0; const sp = g.orbs.spawn.bind(g.orbs); g.orbs.spawn = (x, z, v) => { dropped += v; sp(x, z, v); };
    const k0 = g.zombies.kills;
    g.env.trigger(0); T.run(60 * 1.5); g.orbs.spawn = sp;
    return { kills: g.zombies.kills - k0, xp: dropped, exploded: z2.exploded, alive: [z1.alive, z2.alive], zk: g.env.stats.zombieKills };
  });
  rec('E14', '환경 이벤트로 죽은 적: 일반 처치 규칙 (처치 수 · 경험치, 폭발 좀비는 폭발 없이 사망)', e14.kills === 2 && e14.xp === 35 && !e14.exploded && !e14.alive[0] && !e14.alive[1], `처치 ${e14.kills} · 경험치 결정 ${e14.xp} (워커 10 + 폭발 25) · 폭발 ${e14.exploded}`);

  // ══ E15. 보스전: 보스 공격 중 이벤트 시작 미룸 · 플레이어가 서 있는 지점 제외 · 간격 증가
  const e15 = await E(() => {
    const g = window.__game; T.map('hospital'); g.player.receiveAttack = () => false;
    const env = g.env; const s = g.world.eventSites[1];
    T.tp(s.x, s.z); // 플레이어가 지점 한가운데
    const bz = T.spawn('boss', s.x + 15, s.z); bz.stats = { ...bz.stats, moveSpeed: 0 }; bz.setSpecial('roar');
    env.timer = 0.01; const d0 = env.stats.deferred;
    for (let i = 0; i < 30; i++) { bz.specialTime = 0; g.advance(1 / 60, false); }
    const deferredWhileAttack = env.stats.deferred - d0; const startedWhileAttack = env.phase !== 'idle';
    bz.endSpecial(); bz.cdA = bz.cdB = bz.cdC = bz.cdGap = 99;
    const picks = []; for (let i = 0; i < 40; i++) { env.phase = 'idle'; env.timer = 0.001; g.advance(1 / 60, false); if (env.phase !== 'idle') picks.push(env.currentSite); }
    const containsPlayer = picks.filter((i) => i === 1).length;
    env.phase = 'warn'; env.timer = 0.001; env.zone.mode = 'warn';
    g.advance(1 / 60, false); for (let i = 0; i < 400 && env.phase !== 'idle'; i++) g.advance(1 / 60, false);
    const nextWait = +env.timer.toFixed(1);
    return { deferredWhileAttack, startedWhileAttack, picks: picks.length, containsPlayer, nextWait, range: g.world.def.event.interval.map((v) => v * g.world.def.event.bossIntervalMul) };
  });
  rec('E15', '보스전: 보스 공격 중 이벤트 시작 안 함 · 플레이어 위치 지점 제외 · 간격 ×1.8', e15.deferredWhileAttack > 0 && !e15.startedWhileAttack && e15.picks > 10 && e15.containsPlayer === 0 && e15.nextWait >= e15.range[0] - 0.1,
    `보스 강타 준비 중 이벤트 미룸 ${e15.deferredWhileAttack}회 · 시작 ${e15.startedWhileAttack} · 보스전 지점 선택 ${e15.picks}회 중 플레이어가 선 지점 ${e15.containsPlayer}회 · 다음 대기 ${e15.nextWait}초 (보스전 범위 ${e15.range.map((v) => v.toFixed(0)).join('~')}초)`);

  // ══ I16. 총기 5종 · 근접 4종 모든 맵
  const i16 = await E(() => {
    const g = window.__game; const bad = []; let ok = 0;
    for (const id of ['city', 'factory', 'hospital']) {
      T.map(id); g.player.receiveAttack = () => false; g.env.enabled = false;
      const o = T.open(4, g.player.position.x, g.player.position.z); T.tp(o[0], o[1]);
      for (const gid of ['p9', 'viper', 'ar12', 'bulldog', 'titan']) {
        const zb = T.spawn('tank', o[0] + 3, o[1]); T.freeze(zb); zb.health = 1e6; zb.hitShape.x = zb.position.x; zb.hitShape.z = zb.position.z;
        const w = g.weapons; if (!w.slots.includes(gid)) w.equipGun(gid, 0); w.active = w.slots.indexOf(gid); w.switchTimer = 0; w.current.ammo = 50;
        g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.aimPoint.set(zb.position.x, 1.3, zb.position.z); c.hasAim = true; return c; };
        g.input.leftButton = true; T.run(3); g.input.leftButton = false; T.run(30); delete g.controller.update;
        if (zb.health < 1e6) ok++; else bad.push(`${id}:${gid}`);
        g.zombies.reset();
      }
      for (const mid of ['knife', 'machete', 'bat', 'axe']) {
        g.weapons.equipMelee(mid);
        const zb = T.spawn('walker', o[0] + 1, o[1]); T.freeze(zb); zb.health = 1e6;
        g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.aimPoint.set(zb.position.x, 1.3, zb.position.z); c.hasAim = true; return c; };
        T.run(3); g.melee.tryAttack(); T.run(70); delete g.controller.update;
        if (zb.health < 1e6) ok++; else bad.push(`${id}:${mid}`);
        g.zombies.reset();
      }
    }
    return { ok, bad };
  });
  rec('I16', '총기 5종 · 근접 4종 모든 맵에서 피해', i16.bad.length === 0, `${i16.ok}/27 조합 피해${i16.bad.length ? ` · 실패 ${i16.bad.join(',')}` : ''}`);

  // ══ I17 · I18. 경험치 · 레벨업 · 특수 좀비 · 보스 행동 (새 맵)
  const i18 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['factory', 'hospital']) {
      T.map(id); const hits = {}; g.player.receiveAttack = (h) => { hits[h.sourceId] = (hits[h.sourceId] || 0) + 1; return true; }; g.env.enabled = false;
      const o = T.open(3, g.player.position.x, g.player.position.z); T.tp(o[0], o[1]);
      const ks = ['runner', 'spitter', 'tank', 'exploder', 'walker'];
      const seen = {};
      for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283; const q = T.open(0.9, o[0] + Math.sin(a) * 10, o[1] + Math.cos(a) * 10); if (q) T.spawn(ks[i % 5], q[0], q[1]); }
      const bq = T.open(2.6, o[0] + 12, o[1]); const bz = bq ? T.spawn('boss', bq[0], bq[1]) : null;
      T.run(60 * 25, () => { for (const z of g.zombies.zombies) if (z.special) seen[`${z.stats.kind}:${z.special}`] = 1; if (g.state === 'levelup') { g.rewards.clear(); g.resumeFromLevelUp(); } });
      // 경험치 · 레벨업
      g.zombies.reset(); const lv0 = g.experience.levels.level; g.orbs.spawn(g.player.position.x + 0.3, g.player.position.z, 30); T.run(30);
      const lvState = g.state; if (g.state === 'levelup') { g.levelUp.select(0); }
      out[id] = { specials: Object.keys(seen).sort().join(','), hitBy: Object.keys(hits).join(','), boss: !!bz, lv0, lvState, lv: g.experience.levels.level };
    }
    return out;
  });
  rec('I17', '새 맵에서 경험치 · 레벨업', Object.values(i18).every((v) => v.lvState === 'levelup' && v.lv > v.lv0), Object.entries(i18).map(([k, v]) => `${k}: 결정 흡수 → ${v.lvState}, 레벨 ${v.lv0}→${v.lv}`).join(' / '));
  rec('I18', '특수 좀비 · 보스 행동 (새 맵)', Object.values(i18).every((v) => v.boss && v.specials.includes('boss:') && v.specials.includes('spitter:spit') && v.specials.includes('exploder:prime') && v.specials.includes('runner:dash')),
    Object.entries(i18).map(([k, v]) => `${k}: 특수 행동 [${v.specials}] · 플레이어 피격 출처 [${v.hitBy}]`).join(' / '));

  // ══ I19. 재시작 · 메인 메뉴 · 다른 맵 재진입 초기화
  const i19 = await E(() => {
    const g = window.__game; T.map('factory', 'challenge');
    g.env.enabled = true; g.env.trigger(1); g.finalBossId = 99; g.experience.collect(200); g.rewards.clear(); g.state = 'playing';
    g.zombies.spawnKind('boss', 10, 10); T.run(20);
    g.restart(); g.stop(); T.run(1);
    const r1 = { env: g.env.phase, final: g.finalBossId, lv: g.experience.levels.level, z: g.zombies.aliveCount, map: g.world.def.id, mode: g.rules.mode.id };
    g.goToMenu(); const menu = { state: g.state, screen: !document.getElementById('screen-start').hidden, z: g.zombies.zombies.length };
    g.settings.map = 'hospital'; g.settings.mode = 'endless'; g.startRun(); g.stop(); T.run(1);
    const r2 = { state: g.state, map: g.world.def.id, mode: g.rules.mode.id, env: g.env.kind, hp: g.player.health, wave: g.waves.wave, slots: g.weapons.slots.join(',') };
    return { r1, menu, r2 };
  });
  rec('I19', '재시작 · 메인 메뉴 · 다른 맵 재진입 시 상태 초기화', i19.r1.env === 'idle' && i19.r1.final === -1 && i19.r1.lv === 1 && i19.r1.z === 0 && i19.r1.map === 'factory' && i19.menu.state === 'start' && i19.menu.screen && i19.menu.z === 0 && i19.r2.state === 'playing' && i19.r2.map === 'hospital' && i19.r2.env === 'gas' && i19.r2.hp === 100 && i19.r2.wave === 1 && i19.r2.slots === 'ar12,p9',
    JSON.stringify(i19));

  // ══ I20. 맵 전환 반복: 메모리 · 객체 수 · 리스너 · 루프
  const i20 = await E(async () => {
    const g = window.__game; const info = g.renderer.info;
    const snap = () => { for (let f = 0; f < 4; f++) g.advance(1 / 60, true); return { geo: info.memory.geometries, tex: info.memory.textures, children: g.scene.children.length, col: g.collision.colliders.length, heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : 0 }; };
    const seq = ['city', 'factory', 'hospital'];
    T.map('city'); const base = snap(); const per = [];
    for (let k = 0; k < 4; k++) for (const id of seq) { T.map(id); T.run(10); per.push({ id, ...snap() }); }
    if (window.gc) window.gc();
    await new Promise((r) => setTimeout(r, 300));
    const lastCity = per.filter((x) => x.id === 'city');
    return { base, firstCity: lastCity[0], lastCity: lastCity[lastCity.length - 1], loads: g.mapLoads, running: g.running, heapFirst: per[2].heap, heapLast: per[per.length - 1].heap };
  });
  const ok20 = i20.lastCity.geo <= i20.firstCity.geo + 5 && i20.lastCity.tex <= i20.firstCity.tex + 2 && i20.lastCity.children === i20.firstCity.children && i20.lastCity.col === i20.firstCity.col && i20.running === false;
  rec('I20', '맵 전환 12회 반복: GPU 지오메트리 · 텍스처 · 씬 객체 · 충돌체 누적 없음', ok20,
    `도시 첫 진입 지오메트리 ${i20.firstCity.geo} · 텍스처 ${i20.firstCity.tex} · 씬 자식 ${i20.firstCity.children} · 충돌체 ${i20.firstCity.col} → 12회 전환 후 도시 ${i20.lastCity.geo} · ${i20.lastCity.tex} · ${i20.lastCity.children} · ${i20.lastCity.col} · JS 힙 ${i20.heapFirst}MB → ${i20.heapLast}MB · 맵 로드 ${i20.loads}회 · 별도 루프 실행 ${i20.running}`);

  // ══ 결과 화면 · 메뉴 버튼 (실제 클릭)
  await E(() => { const g = window.__game; T.map('hospital', 'endless'); g.player.health = 1; g.player.invulnerable = 0; g.player.receiveAttack = g.player.constructor.prototype.receiveAttack.bind(g.player); g.player.receiveAttack({ damage: 50, point: g.player.position.clone(), direction: new T.V(1, 0, 0), sourceId: 't' }); for (let i = 0; i < 120; i++) g.advance(1 / 60, false); });
  await p.waitForTimeout(100);
  const go = await E(() => ({ title: document.getElementById('go-title').textContent, kicker: document.getElementById('go-kicker').textContent, meta: document.getElementById('go-meta').textContent, wave: document.getElementById('go-wave').textContent, level: document.getElementById('go-level').textContent }));
  await p.click('#btn-menu');
  const afterMenu = await E(() => ({ state: window.__game.state, start: !document.getElementById('screen-start').hidden }));
  await p.click('.map-card[data-map="factory"]');
  await p.click('.mode-card[data-mode="challenge"]');
  await p.click('#btn-start');
  const started = await E(() => (window.__game.advance(1 / 60, true), { state: window.__game.state, map: window.__game.world.def.id, mode: window.__game.rules.mode.id, obj: document.getElementById('obj-goal').textContent }));
  rec('U21', '결과 화면(패배) · 메인 메뉴 버튼 · 메뉴에서 맵 · 모드 고르고 시작', go.title === 'GAME OVER' && go.kicker.includes('패배') && go.meta.includes('폐병원') && afterMenu.state === 'start' && afterMenu.start && started.state === 'playing' && started.map === 'factory' && started.mode === 'challenge' && started.obj.includes('WAVE 10'),
    `결과 "${go.kicker} / ${go.title}" · ${go.meta} · 웨이브 ${go.wave} · 레벨 ${go.level} → 메인 메뉴 ${afterMenu.state} → 공장 · 도전 선택 후 시작: ${started.state} ${started.map} ${started.mode} · 목표 "${started.obj}"`);

  console.log(`콘솔 오류: ${errs.length ? errs.join(' | ') : '없음'}`);
  console.log(`합계: ${results.filter((r) => r.pass).length}/${results.length} 통과`);
  await b.close();
})();
