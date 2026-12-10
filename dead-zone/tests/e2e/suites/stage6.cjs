// PROJECT DEAD ZONE 6단계 검증: 특수 좀비 · 엘리트 · 보스
const { chromium } = require('playwright');
const url = process.argv[2] || 'http://localhost:5173/';
const results = [];
const rec = (id, name, pass, detail) => { results.push({ id, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`); };

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await p.click('#btn-start');
  const E = (fn, arg) => p.evaluate(fn, arg);
  await E(() => {
    const g = window.__game; g.stop();
    const V = g.player.position.constructor;
    window.T = {
      V,
      run(n, fn) { for (let i = 0; i < n; i++) { g.advance(1 / 60, false); if (fn && fn(i) === true) return i; } return n; },
      fresh() { g.restart(); g.stop(); g.zombies.spawningEnabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; T.log = []; T.capture(); },
      tp(x, z, yaw = Math.PI) { g.player.teleport(new V(x, 0, z), yaw); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
      // 플레이어 피해 기록 (실제 체력 감소 없음)
      capture() { g.player._ra = g.player._ra || g.player.receiveAttack; g.player.receiveAttack = (h) => { T.log.push({ dmg: h.damage, src: h.sourceId, t: g.time }); return true; }; },
      real() { if (g.player._ra) g.player.receiveAttack = g.player._ra; },
      log: [],
      // 넓은 빈 공간 찾기 (반경 r)
      open(r, cx = 0, cz = 0) {
        for (let d = 0; d < 60; d += 2) for (let a = 0; a < 16; a++) {
          const x = cx + Math.sin(a / 16 * 6.283) * d, z = cz + Math.cos(a / 16 * 6.283) * d;
          if (Math.abs(x) > g.world.collision.bound - r || Math.abs(z) > g.world.collision.bound - r) continue;
          if (!g.world.collision.overlapsCircle(x, z, r)) return [x, z];
        }
        return null;
      },
      spawn(kind, x, z, opts) { const zb = g.zombies.spawnKind(kind, x, z, opts); zb.state = 'chase'; zb.stateTime = 9; return zb; },
      aim(x, z) { g.controller.update = function (cam) { Object.getPrototypeOf(this).update.call(this, cam); this.command.aimPoint.set(x, 1.32, z); this.command.hasAim = true; return this.command; }; },
      unaim() { delete g.controller.update; },
      freeze(zb) { zb.stats = { ...zb.stats, moveSpeed: 0, attackRange: 0, steerRate: 0, attackType: 'none' }; zb.behavior = { chase: () => true }; },
    };
  });

  if (process.env.ONLY) { const only = process.env.ONLY; }
  // ══ 1. 생성: 웨이브별 해금 · 비율 · 엘리트
  const s1 = await E(() => {
    const g = window.__game; T.fresh();
    const { waveParams } = { waveParams: (w) => ({ ...g.zombies.difficulty, wave: w, healthMultiplier: 1, speedMultiplier: 1 }) };
    const out = {};
    let seed = 7; g.zombies.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (const w of [1, 2, 3, 4, 5, 6, 7, 12]) {
      g.zombies.setDifficulty(waveParams(w));
      const c = {};
      for (let i = 0; i < 3000; i++) { const st = g.zombies.pickSpawn(); const k = st.kind + (st.elite ? '*' : ''); c[k] = (c[k] || 0) + 1; }
      out[w] = c;
    }
    g.zombies.random = Math.random;
    return out;
  });
  const kinds = (w) => Object.keys(s1[w]).map((k) => k.replace('*', ''));
  const has = (w, k) => kinds(w).includes(k);
  const elites = (w) => Object.keys(s1[w]).filter((k) => k.endsWith('*')).reduce((a, k) => a + s1[w][k], 0);
  const ok1 = kinds(1).every((k) => k === 'walker') && has(2, 'runner') && !has(2, 'spitter') && has(3, 'spitter') && !has(3, 'tank')
    && has(4, 'tank') && !has(5, 'exploder') && has(6, 'exploder') && elites(6) === 0 && elites(7) > 0 && elites(12) > elites(7)
    && has(12, 'runner') && has(12, 'tank');
  rec('S1', '웨이브별 적 해금 · 구성 비율 · 엘리트 (3000회 추첨)', ok1,
    Object.entries(s1).map(([w, c]) => `W${w} ${Object.entries(c).map(([k, v]) => `${k}${Math.round(v / 30)}%`).join(' ')}`).join(' | '));

  // 1b. 실제 생성 루프: 웨이브 8 진행 중 생성된 종류 · 동시 출현 상한
  const s1b = await E(() => {
    const g = window.__game; T.fresh(); const o = T.open(3); T.tp(o[0], o[1]);
    g.waves.time = 7 * 60 + 1; g.waves.step(0); g.zombies.spawningEnabled = true;
    const caps = { runner: 0, spitter: 0, tank: 0, exploder: 0, elite: 0 };
    const probe = () => { for (const k of ['runner', 'spitter', 'tank', 'exploder']) caps[k] = Math.max(caps[k], g.zombies.aliveOf(k)); caps.elite = Math.max(caps.elite, g.zombies.eliteAlive); };
    T.run(60 * 50, probe);
    // 폭발 좀비 비율 ≈8% → 50초(약 40회 생성)에 한 번도 안 나올 확률 ≈3%. 관찰 창만 최대 40초 연장 (상한 검사는 그대로)
    for (let i = 0; i < 8 && ['runner', 'spitter', 'tank', 'exploder'].some((k) => !g.zombies.spawnedByKind[k]); i++) { g.waves.time = Math.min(g.waves.time, 8 * 60 - 6); T.run(60 * 5, probe); }
    const { spawnCap } = { spawnCap: null };
    return { by: { ...g.zombies.spawnedByKind }, caps, wave: g.waves.wave, alive: g.zombies.aliveCount };
  });
  // 웨이브 8 상한: runner 3+0.5*6=6, spitter 2+0.34*5=3, tank 1+0.25*4=2, exploder 2+0.25*2=2
  const ok1b = s1b.by.walker > 0 && s1b.by.runner > 0 && s1b.by.spitter > 0 && s1b.by.tank > 0 && s1b.by.exploder > 0
    && s1b.caps.runner <= 6 && s1b.caps.spitter <= 3 && s1b.caps.tank <= 2 && s1b.caps.exploder <= 2 && s1b.caps.elite <= 2;
  rec('S2', '기존 웨이브 생성 루프로 특수 좀비 생성 · 동시 출현 상한', ok1b, `웨이브 ${s1b.wave} 50초: 생성 ${JSON.stringify(s1b.by)} · 최대 동시 ${JSON.stringify(s1b.caps)} (상한 러너6 · 스피터3 · 탱커2 · 폭발2 · 엘리트2)`);

  // ══ 2. 종류별 이동 · 공격 특성
  const s2 = await E(() => {
    const g = window.__game; const out = {};
    for (const k of ['walker', 'runner', 'tank']) {
      T.fresh(); const o = T.open(9); T.tp(o[0], o[1]);
      const zb = T.spawn(k, o[0] + 8, o[1]);
      const x0 = zb.position.x; let arrive = -1; let speedMax = 0;
      T.run(60 * 8, (i) => { speedMax = Math.max(speedMax, zb.moveSpeed); if (arrive < 0 && T.log.length) arrive = i / 60; });
      const hits = T.log.map((l) => l.t);
      const gaps = hits.slice(1).map((t, i) => +(t - hits[i]).toFixed(2));
      out[k] = { firstHit: arrive, maxSpeed: +speedMax.toFixed(2), dmg: T.log[0]?.dmg, hits: hits.length, gap: gaps.length ? Math.min(...gaps) : 0, telegraphSeen: false };
    }
    // 탱커 예비 동작 중 바닥 범위 표시
    T.fresh(); const o = T.open(6); T.tp(o[0], o[1]); const tk = T.spawn('tank', o[0] + 1.6, o[1]);
    let seen = 0, windup = 0;
    T.run(120, () => { if (tk.state === 'attack' && !tk.attackResolved) { windup += 1 / 60; if (g.telegraphs.drawn.some((d) => d.shape === 'sector')) seen++; } });
    out.tank.telegraphSeen = seen > 0; out.tank.windup = +windup.toFixed(2);
    return out;
  });
  const ok2 = s2.runner.maxSpeed > 5.5 && s2.runner.firstHit < s2.walker.firstHit && s2.tank.firstHit > s2.walker.firstHit
    && s2.walker.dmg === 10 && s2.runner.dmg === 8 && s2.tank.dmg === 25
    && Math.abs(s2.runner.gap - 0.8) < 0.05 && Math.abs(s2.tank.gap - 1.8) < 0.05 && s2.tank.telegraphSeen && s2.tank.windup >= 0.9;
  rec('S3', '종류별 이동 · 공격 차이 (8m 밖에서 추적)', ok2,
    Object.entries(s2).map(([k, v]) => `${k}: 첫 공격 ${v.firstHit.toFixed(2)}초 · 최고속도 ${v.maxSpeed} · 피해 ${v.dmg} · 간격 ${v.gap}초${k === 'tank' ? ` · 예비동작 ${v.windup}초 범위표시 ${v.telegraphSeen}` : ''}`).join(' / '));

  // ══ 3. 장애물 통과 금지 (모든 종류 + 보스 돌진 + 투사체)
  const s3 = await E(() => {
    const g = window.__game; T.fresh();
    const col = g.world.collision; let bad = 0, steps = 0;
    // 플레이어를 건물 근처에 두고 사방에서 추적
    const box = col.colliders ? col.colliders.find((c) => c.kind === 'box' && c.height > 2 && Math.max(c.hx, c.hz) > 3) : null;
    const cx = box ? box.x : 0, cz = box ? box.z : 0;
    const side = box ? Math.max(box.hx, box.hz) + 2.5 : 6;
    const o = T.open(1.2, cx + side, cz) || T.open(1.2, cx, cz); T.tp(o[0], o[1]);
    const zs = [];
    const ks = ['walker', 'runner', 'tank', 'spitter', 'exploder'];
    for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283; const q = T.open(1, cx - Math.sin(a) * (side + 4), cz - Math.cos(a) * (side + 4)); if (q) zs.push(T.spawn(ks[i % 5], q[0], q[1])); }
    const bq = T.open(2.6, cx - side - 6, cz); if (bq) zs.push(T.spawn('boss', bq[0], bq[1]));
    T.run(60 * 25, () => { for (const z of zs) { if (!z.alive) continue; steps++; if (col.overlapsCircle(z.position.x, z.position.z, z.stats.radius * 0.7)) bad++; } });
    // 투사체 → 벽
    const wallBox = col.colliders.find((c) => c.kind === 'box' && c.height > 2 && c.rot === 0 && c.hz > 1.5);
    g.zombies.reset(); g.enemyShots.clear();
    const sx = wallBox.x - wallBox.hx - 4, sz = wallBox.z;
    T.tp(wallBox.x + wallBox.hx + 3, wallBox.z);
    g.enemyShots.fire(sx, 1.25, sz, 1, 0, 11, 0.28, 12, 30, 'test');
    let maxX = -1e9; T.run(240, () => { for (const pp of g.enemyShots.pool) if (pp.active) maxX = Math.max(maxX, pp.x); });
    return { box: !!box, zs: zs.length, steps, bad, wallX: +(wallBox.x - wallBox.hx).toFixed(2), maxX: +maxX.toFixed(2), wallHits: g.enemyShots.stats.hitWall, playerHits: g.enemyShots.stats.hitPlayer, kinds: zs.map((z) => z.stats.kind) };
  });
  const ok3 = s3.bad === 0 && s3.steps > 1000 && s3.maxX <= s3.wallX + 0.01 && s3.wallHits === 1 && s3.playerHits === 0;
  rec('S4', '장애물 통과 없음 (특수 좀비 10 + 보스, 25초) · 독 투사체 벽에서 정지', ok3,
    `${s3.zs}마리(${[...new Set(s3.kinds)].join('·')}) ${s3.steps}회 검사 중 벽 겹침 ${s3.bad}회 · 투사체 최대 x ${s3.maxX} (벽 면 ${s3.wallX}) · 벽 충돌 ${s3.wallHits} · 벽 뒤 플레이어 피격 ${s3.playerHits}`);

  // ══ 4. 러너 추적 · 가속 · 회전 제한
  const s4 = await E(() => {
    const g = window.__game; T.fresh(); const o = T.open(10); T.tp(o[0], o[1]);
    const zb = T.spawn('runner', o[0] + 14, o[1]);
    let dashes = 0, prep = 0, maxTurn = 0, prevH = null, reached = -1;
    T.run(60 * 6, (i) => {
      if (zb.special === 'dashPrep') prep++;
      if (zb.special === 'dash') { if (prevH !== null) maxTurn = Math.max(maxTurn, Math.abs(Math.atan2(Math.sin(zb.heading - prevH), Math.cos(zb.heading - prevH)))); prevH = zb.heading; dashes++; } else prevH = null;
      if (reached < 0 && Math.hypot(zb.position.x - g.player.position.x, zb.position.z - g.player.position.z) < 1.6) reached = i / 60;
    });
    // 회피: 러너가 가속을 시작하면 옆으로 이동 → 지나치는지 (공격 판정 실패 or 지연)
    T.fresh(); const o2 = T.open(10); T.tp(o2[0], o2[1]);
    const r2 = T.spawn('runner', o2[0] + 7, o2[1]);
    let dodgeStart = -1; const cmd0 = g.controller.update;
    T.run(60 * 1.2, (i) => { if (r2.special === 'dash' && dodgeStart < 0) { dodgeStart = i; return true; } });
    g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.moveX = 0; c.moveZ = 1; return c; };
    T.run(40);
    const hitDuringDash = T.log.length;
    delete g.controller.update;
    return { reached, prep: +(prep / 60).toFixed(2), dashFrames: dashes, maxTurnDegPerStep: +(maxTurn * 180 / Math.PI).toFixed(2), turnLimitDegPerStep: +(1.8 / 60 * 180 / Math.PI).toFixed(2), dodgeStart, hitDuringDash };
  });
  const ok4 = s4.reached > 0 && s4.reached < 4 && s4.prep >= 0.28 && s4.dashFrames > 10 && s4.maxTurnDegPerStep <= s4.turnLimitDegPerStep + 0.01 && s4.hitDuringDash === 0;
  rec('S5', '러너 추적 · 가속 전 웅크림 · 가속 중 회전 제한 · 옆 이동으로 회피', ok4,
    `14m → ${s4.reached.toFixed(2)}초 만에 접근 · 웅크림 ${s4.prep}초 · 가속 ${s4.dashFrames}스텝, 스텝당 최대 회전 ${s4.maxTurnDegPerStep}° (제한 ${s4.turnLimitDegPerStep}°) · 가속 시작 후 옆으로 피하면 피격 ${s4.hitDuringDash}회`);

  // ══ 5. 스피터: 거리 유지 · 후퇴 · 투사체 회피
  const s5 = await E(() => {
    const g = window.__game; const res = {};
    // a) 가만히 있으면 맞음
    T.fresh(); let o = T.open(14); T.tp(o[0], o[1]);
    let sp = T.spawn('spitter', o[0] + 9, o[1]);
    let windupT = -1;
    T.run(60 * 4, (i) => { if (sp.special === 'spit' && windupT < 0) windupT = i; });
    res.stillHits = T.log.filter((l) => l.src.includes('spitter')).length; res.fired = g.enemyShots.stats.fired; res.dmg = T.log[0]?.dmg;
    // b) 준비 동작이 보이면 옆으로 이동 → 회피
    T.fresh(); o = T.open(14); T.tp(o[0], o[1]);
    sp = T.spawn('spitter', o[0] + 9, o[1]);
    let moving = false; let visible = 0;
    T.run(60 * 4, () => {
      if (sp.special === 'spit' && !moving) { moving = true; g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.moveX = 0; c.moveZ = 1; return c; }; }
      if (g.enemyShots.activeCount > 0) visible = Math.max(visible, g.enemyShots.ball.count);
    });
    delete g.controller.update;
    res.dodgeHits = T.log.length; res.dodgeFired = g.enemyShots.stats.fired; res.rendered = visible;
    // c) 가까이 붙으면 후퇴
    T.fresh(); o = T.open(14); T.tp(o[0], o[1]);
    sp = T.spawn('spitter', o[0] + 3, o[1]); sp.attackCooldown = 99;
    T.run(60 * 2.5);
    res.retreat = +Math.hypot(sp.position.x - g.player.position.x, sp.position.z - g.player.position.z).toFixed(2);
    // d) 멀면 접근 · 적정 거리 유지
    T.fresh(); o = T.open(14); T.tp(o[0], o[1]);
    sp = T.spawn('spitter', o[0] + 13.5, o[1]); sp.attackCooldown = 99;
    T.run(60 * 5);
    res.keep = +Math.hypot(sp.position.x - g.player.position.x, sp.position.z - g.player.position.z).toFixed(2);
    // e) 여러 마리 동시: 비행 중 투사체 최대 수 · 발사 간격 제한
    T.fresh(); o = T.open(14); T.tp(o[0], o[1]);
    for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283; const q = T.open(0.8, o[0] + Math.sin(a) * 9, o[1] + Math.cos(a) * 9); if (q) T.spawn('spitter', q[0], q[1]).attackCooldown = 0; }
    let maxFly = 0; const fireTimes = []; let lastFired = 0;
    T.run(60 * 8, () => { maxFly = Math.max(maxFly, g.enemyShots.activeCount); if (g.enemyShots.stats.fired > lastFired) { fireTimes.push(g.time); lastFired = g.enemyShots.stats.fired; } });
    const gaps = fireTimes.slice(1).map((t, i) => t - fireTimes[i]);
    res.maxFly = maxFly; res.minGap = gaps.length ? +Math.min(...gaps).toFixed(3) : 0; res.multiFired = fireTimes.length;
    return res;
  });
  const ok5 = s5.stillHits >= 1 && s5.dmg === 12 && s5.dodgeHits === 0 && s5.dodgeFired >= 1 && s5.rendered >= 1 && s5.retreat > 4.5 && s5.keep >= 6.5 && s5.keep <= 11.5
    && s5.maxFly <= 4 && s5.minGap >= 0.39 && s5.multiFired >= 4;
  rec('S6', '스피터 원거리 공격 · 회피 가능 · 거리 유지 · 후퇴 · 동시 발사 제한', ok5,
    `정지 시 피격 ${s5.stillHits}회(피해 ${s5.dmg}) · 준비 동작 보고 옆 이동 시 피격 ${s5.dodgeHits}회(발사 ${s5.dodgeFired}, 표시 ${s5.rendered}개) · 3m 접근 → ${s5.retreat}m 후퇴 · 13.5m → ${s5.keep}m 유지 · 6마리: 동시 비행 최대 ${s5.maxFly}발, 최소 발사 간격 ${s5.minGap}초, 8초간 ${s5.multiFired}발`);

  // ══ 6. 폭발 좀비: 경고 · 회피 · 총격 처치 시 폭발 없음 · 연쇄 없음
  const s6 = await E(() => {
    const g = window.__game; const res = {};
    // a) 머무르면 피해 30, 경고 표시 시간 = 1.2초, 표시 반경 = 피해 반경
    T.fresh(); let o = T.open(8); T.tp(o[0], o[1]);
    let ex = T.spawn('exploder', o[0] + 4, o[1]);
    const w = T.spawn('walker', o[0] + 5.5, o[1] + 1.5); T.freeze(w); w.health = 5000;
    let warn = 0, radius = 0, primeAt = -1, boomAt = -1;
    T.run(60 * 5, (i) => {
      const d = g.telegraphs.drawn.find((z) => z.shape === 'circle');
      if (d) { warn++; radius = d.radius; }
      if (ex.special === 'prime' && primeAt < 0) primeAt = i;
      if (ex.exploded && boomAt < 0) boomAt = i;
    });
    res.stay = T.log.map((l) => l.dmg); res.warnSec = +(warn / 60).toFixed(2); res.radius = radius; res.primeToBoom = +((boomAt - primeAt) / 60).toFixed(2);
    res.walkerHp = w.health; res.kills = g.zombies.kills; res.orbs = g.orbs.count; res.exploded = ex.exploded; res.removed = !g.zombies.zombies.includes(ex);
    // b) 준비 시작 후 범위 밖으로 이동 → 피해 없음
    T.fresh(); o = T.open(10); T.tp(o[0], o[1]);
    ex = T.spawn('exploder', o[0] + 3, o[1]);
    let run = false;
    T.run(60 * 3, () => { if (ex.special === 'prime' && !run) { run = true; g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.moveX = -1; c.moveZ = 0; return c; }; } });
    delete g.controller.update;
    res.escape = T.log.length; res.escapeExploded = ex.exploded;
    res.escapeDist = +Math.hypot(ex.position.x - g.player.position.x, ex.position.z - g.player.position.z).toFixed(2);
    // c) 준비 중 총으로 처치 → 폭발 없이 일반 사망 (처치 수 · 경험치)
    T.fresh(); o = T.open(8); T.tp(o[0], o[1]);
    ex = T.spawn('exploder', o[0] + 3, o[1]);
    T.run(60, () => ex.special === 'prime');
    const primed = ex.special === 'prime';
    let dropped = 0; const sp0 = g.orbs.spawn.bind(g.orbs); g.orbs.spawn = (x, z, v) => { dropped += v; sp0(x, z, v); };
    T.aim(ex.position.x, ex.position.z); g.weapons.current.ammo = 999; g.input.leftButton = true;
    T.run(90, () => !ex.alive); g.input.leftButton = false; T.unaim();
    T.run(120);
    g.orbs.spawn = sp0;
    res.shot = { primed, alive: ex.alive, exploded: ex.exploded, dmg: T.log.length, kills: g.zombies.kills, orbXp: dropped };
    return res;
  });
  const ok6 = s6.stay.length === 1 && s6.stay[0] === 30 && s6.warnSec >= 1.15 && s6.radius === 4 && Math.abs(s6.primeToBoom - 1.2) < 0.03
    && s6.walkerHp === 5000 && s6.kills === 0 && s6.removed && s6.escape === 0 && s6.escapeExploded && s6.escapeDist > 4
    && s6.shot.primed && !s6.shot.alive && !s6.shot.exploded && s6.shot.dmg === 0 && s6.shot.kills === 1 && s6.shot.orbXp === 25;
  rec('S7', '폭발 좀비: 1.2초 경고 · 표시 반경 = 피해 반경 · 범위 밖 회피 · 총격 처치 시 폭발 없음 · 연쇄 없음', ok6,
    `머무름: 피해 ${s6.stay} · 경고 ${s6.warnSec}초 · 표시 반경 ${s6.radius} · 준비→폭발 ${s6.primeToBoom}초 · 옆 좀비 체력 ${s6.walkerHp}/5000 · 처치 수 ${s6.kills} · 제거 ${s6.removed} / 달아남: 피해 ${s6.escape}회, 폭발 거리 ${s6.escapeDist}m / 준비 중 사격: 처치 ${s6.shot.kills} · 폭발 ${s6.shot.exploded} · 피해 ${s6.shot.dmg} · 경험치 ${s6.shot.orbXp}`);

  // ══ 7. 넉백 저항 (탱커 · 엘리트 · 보스)
  const s7 = await E(() => {
    const g = window.__game; const res = {};
    for (const [k, el] of [['walker', false], ['walker', true], ['tank', false], ['boss', false]]) {
      T.fresh(); const o = T.open(6); T.tp(o[0], o[1]);
      const zb = T.spawn(k, o[0] + 3, o[1], { elite: el }); T.freeze(zb); zb.health = 1e5;
      T.run(2);
      const x0 = zb.position.x;
      const spec = { attackId: g.combat.nextAttackId(), sourceId: 'bat', kind: 'melee', damage: 10, critChance: 0, critMultiplier: 2, knockback: 6.5, point: zb.position.clone(), direction: new T.V(1, 0, 0) };
      g.combat.apply(zb, spec);
      const st = zb.state;
      T.run(60);
      res[k + (el ? '*' : '')] = { push: +(zb.position.x - x0).toFixed(3), stun: st === 'hit', resist: zb.stats.knockbackResistance };
    }
    return res;
  });
  const ok7 = s7.walker.push > 0.4 && s7.walker.stun && s7['walker*'].push > 0.1 && s7['walker*'].push < s7.walker.push * 0.6
    && s7.tank.push < s7.walker.push * 0.25 && !s7.tank.stun && s7.boss.push === 0 && !s7.boss.stun;
  rec('S8', '넉백 저항: 워커 · 엘리트(부분) · 탱커(높음) · 보스(면역)', ok7,
    Object.entries(s7).map(([k, v]) => `${k} 저항 ${v.resist} → 밀림 ${v.push}m, 경직 ${v.stun}`).join(' / ') + ' (방망이 넉백 6.5)');

  // ══ 8. 엘리트 능력치 · 보상 · 표시
  const s8 = await E(() => {
    const g = window.__game; T.fresh(); const o = T.open(6); T.tp(o[0], o[1]);
    const toasts = []; const t0 = g.ui.toast.bind(g.ui); g.ui.toast = (s) => { toasts.push(s); t0(s); };
    const base = g.zombies.statsFor('runner'); const el = g.zombies.statsFor('runner', true);
    const zb = T.spawn('runner', o[0] + 6, o[1], { elite: true }); T.freeze(zb);
    T.run(2);
    g.advance(1 / 60, true);
    const bars = g.zombieRenderer.bars.count; const aura = g.zombieRenderer.meshes.get('aura').count;
    zb.health = 1;
    const spec = { attackId: g.combat.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage: 50, critChance: 0, critMultiplier: 2, knockback: 1, point: zb.position.clone(), direction: new T.V(1, 0, 0) };
    g.combat.apply(zb, spec);
    T.run(2);
    g.ui.toast = t0;
    return { hp: [base.maxHealth, el.maxHealth], dmg: [base.attackDamage, el.attackDamage], spd: [base.moveSpeed, el.moveSpeed], xp: [base.xp, el.xp], kb: [base.knockbackResistance, el.knockbackResistance], scale: [base.appearance.scale, el.appearance.scale], bars, aura, orbXp: g.orbs.totalValue, toasts, eliteKills: g.zombies.eliteKills };
  });
  const ok8 = s8.hp[1] === s8.hp[0] * 3 && Math.abs(s8.dmg[1] - s8.dmg[0] * 1.5) < 0.01 && Math.abs(s8.spd[1] - s8.spd[0] * 1.1) < 0.01 && s8.xp[1] === s8.xp[0] * 5
    && s8.kb[1] > s8.kb[0] && s8.scale[1] > s8.scale[0] && s8.bars >= 2 && s8.aura === 1 && s8.orbXp === s8.xp[1] && s8.toasts.some((t) => t.includes('출현')) && s8.eliteKills === 1;
  rec('S9', '엘리트 능력치 · 외형 · 체력바 · 알림 · 경험치 5배', ok8,
    `러너→엘리트: 체력 ${s8.hp.join('→')} · 피해 ${s8.dmg.join('→')} · 속도 ${s8.spd.join('→')} · 경험치 ${s8.xp.join('→')} · 넉백저항 ${s8.kb.join('→')} · 크기 ${s8.scale.map((v) => v.toFixed(2)).join('→')} · 체력바 ${s8.bars / 2}개(풀피에도 표시) · 빛 고리 ${s8.aura} · 처치 경험치 ${s8.orbXp} · 알림 "${s8.toasts.join(' / ')}"`);

  // ══ 9. 보스 등장: 5웨이브 한 번 · 안전 위치 · 10웨이브 강화 · 대기 정책
  const s9 = await E(() => {
    const g = window.__game; T.fresh(); const o = T.open(4); T.tp(o[0], o[1]);
    const alerts = []; const a0 = g.ui.showAlert.bind(g.ui); g.ui.showAlert = (t, s, k) => { alerts.push(`${t}|${s}`); a0(t, s, k); };
    g.waves.time = 4 * 60 - 1; g.waves.step(0);
    const before = g.bosses.log.length;
    let spawnT = -1, waveT = -1, nearest = 99, hitEarly = 0;
    T.run(60 * 8, (i) => {
      if (waveT < 0 && g.waves.wave === 5) waveT = i / 60;
      const bz = g.zombies.boss;
      if (bz && spawnT < 0) { spawnT = i / 60; nearest = Math.hypot(bz.position.x - g.player.position.x, bz.position.z - g.player.position.z); }
    });
    hitEarly = T.log.filter((l) => l.src.startsWith('zombie:boss')).length;
    const boss = g.zombies.boss;
    // 같은 웨이브 이벤트 반복 → 중복 없음
    g.bosses.onWave(5, g.zombies); T.run(60 * 4);
    const count5 = g.zombies.zombies.filter((z) => z.alive && z.stats.kind === 'boss').length;
    const log5 = g.bosses.log.length;
    // 10웨이브: 1번째 보스 생존 중 → 대기
    g.waves.time = 9 * 60 - 0.5; T.run(60 * 6);
    const queued = g.bosses.pendingWave; const count10 = g.zombies.zombies.filter((z) => z.alive && z.stats.kind === 'boss').length;
    // 1번째 보스 처치 → 대기 보스 등장 (강화)
    boss.health = 1; g.combat.apply(boss, { attackId: g.combat.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage: 10, critChance: 0, critMultiplier: 2, knockback: 0, point: boss.position.clone(), direction: new T.V(1, 0, 0) });
    g.orbs.reset(); // 경험치 결정 흡수 → 레벨업 화면(로직 정지) 방지
    g.rewards.clear(); // 8단계: 보스 선택 보상 화면(로직 정지) 건너뜀
    let second = null; T.run(60 * 8, () => { second = g.zombies.boss; return !!second; });
    g.ui.showAlert = a0;
    return {
      before, waveT, spawnT, delay: +(spawnT - waveT).toFixed(2), nearest: +nearest.toFixed(2), hitEarly, count5, log5, queued, count10,
      second: second ? { hp: second.maxHealth, dmg: second.stats.attackDamage } : null, first: { hp: boss.maxHealth, dmg: boss.stats.attackDamage },
      log: g.bosses.log.map((l) => `${l.wave}:${l.index}${l.queued ? 'q' : ''}`), alerts,
    };
  });
  const ok9 = s9.before === 0 && s9.spawnT > 0 && s9.delay >= 2.7 && s9.nearest >= 13 && s9.hitEarly === 0 && s9.count5 === 1 && s9.log5 === 1
    && s9.queued === 10 && s9.count10 === 1 && s9.second && s9.second.hp > s9.first.hp && s9.second.dmg > s9.first.dmg && s9.log.join() === '5:1,10:2q'
    && s9.alerts.some((a) => a.startsWith('THE ABOMINATION'));
  rec('S10', '보스 5웨이브 1회 등장 · 안전 거리 · 중복 방지 · 10웨이브 강화 보스 대기 후 등장', ok9,
    `웨이브 5 시작 ${s9.delay}초 후 등장 · 거리 ${s9.nearest}m · 등장 직후 피격 ${s9.hitEarly} · 웨이브 이벤트 반복 후 보스 ${s9.count5}마리(기록 ${s9.log5}) · 10웨이브: 1번째 생존 중 보스 ${s9.count10}마리, 대기 웨이브 ${s9.queued} · 처치 후 2번째 등장: 체력 ${s9.first.hp}→${s9.second?.hp}, 피해 ${s9.first.dmg}→${s9.second?.dmg} · 기록 ${s9.log.join(', ')} · 알림 "${s9.alerts[0]}"`);

  // ══ 10. 보스 패턴 A · B · C (표시 범위 = 피해 범위)
  const s10 = await E(() => {
    const g = window.__game; const res = {};
    const mk = (dist) => { T.fresh(); const o = T.open(11); T.tp(o[0], o[1]); const bz = T.spawn('boss', o[0] + dist, o[1]); bz.cdGap = 0; return [bz, o]; };
    // A: 근접 — 정면 안쪽이면 피해, 준비 동작 동안 부채꼴 표시
    let [bz] = mk(2.6); bz.cdC = 99; bz.cdB = 99;
    let warn = 0, sector = null, hitAt = -1;
    T.run(60 * 2.5, (i) => { const d = g.telegraphs.drawn.find((z) => z.shape === 'sector'); if (d) { warn++; sector = d; } if (T.log.length && hitAt < 0) hitAt = i; });
    res.A = { warn: +(warn / 60).toFixed(2), range: sector?.radius, arc: sector ? +(sector.half * 2 * 180 / Math.PI).toFixed(0) : 0, dmg: T.log[0]?.dmg, seen: g.zombies.boss.special };
    // A 회피: 준비 시작 후 뒤로 물러나면 피해 없음
    [bz] = mk(2.6); bz.cdC = 99; bz.cdB = 99; let back = false;
    T.run(60 * 2, () => { if (bz.special === 'melee' && !back) { back = true; g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.moveX = -1; c.moveZ = 0; return c; }; } });
    delete g.controller.update; res.Adodge = T.log.length;
    // C: 지면 강타 — 원 안이면 피해, 반경 밖이면 없음
    const slam = (offset) => {
      const [b2, o] = mk(3.5); b2.cdA = 99; b2.cdB = 99; b2.cdC = 0;
      let r = 0, w = 0, did = false;
      T.run(60 * 3, () => {
        const d = g.telegraphs.drawn.find((z) => z.shape === 'circle');
        if (d) { r = d.radius; w++; if (!did) { did = true; const p = g.player.position; const ang = Math.atan2(p.x - b2.position.x, p.z - b2.position.z); T.tp(b2.position.x + Math.sin(ang) * (r + offset), b2.position.z + Math.cos(ang) * (r + offset)); } }
      });
      return { r, warn: +(w / 60).toFixed(2), hits: T.log.length, dmg: T.log[0]?.dmg };
    };
    res.Cin = slam(-0.3); res.Cout = slam(0.3);
    // B: 돌진 — 직선 표시 후 돌진, 직선 안이면 피해 · 옆으로 피하면 없음, 장애물에 부딪히면 종료
    let [b3, o3] = mk(10); b3.cdA = 99; b3.cdC = 99; b3.cdB = 0;
    let lane = null, prepT = 0, charged = false, rec2 = '';
    T.run(60 * 4, () => { const d = g.telegraphs.drawn.find((z) => z.shape === 'lane'); if (d && b3.special === 'chargePrep') { lane = d; prepT++; } if (b3.special === 'charge') charged = true; if (b3.special === 'recover') rec2 = 'recover'; });
    res.B = { prep: +(prepT / 60).toFixed(2), len: lane ? +lane.radius.toFixed(1) : 0, half: lane ? +lane.half.toFixed(2) : 0, charged, hits: T.log.length, dmg: T.log[0]?.dmg, rec: rec2 };
    [b3, o3] = mk(10); b3.cdA = 99; b3.cdC = 99; b3.cdB = 0; let side = false;
    T.run(60 * 4, () => { if (b3.special === 'chargePrep' && b3.specialTime > 0.9 && !side) { side = true; g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.moveX = 0; c.moveZ = 1; return c; }; } });
    delete g.controller.update; res.Bdodge = T.log.length;
    // B: 벽 충돌 종료
    T.fresh();
    const col = g.world.collision;
    // 벽 앞 12m 가 넓게 비어 있는 건물 면 찾기 (돌진 → 벽 충돌)
    const laneFree = (c) => { for (let d = 1.7; d <= 12; d += 0.5) if (col.overlapsCircle(c.x - c.hx - d, c.z, 1.7)) return false; return Math.abs(c.x - c.hx - 12) < col.bound - 2; };
    const box = col.colliders.find((c) => c.kind === 'box' && c.rot === 0 && c.height > 2 && c.hz > 2 && laneFree(c));
    const bx = box.x - box.hx - 9, bzz = box.z;
    const okSpot = !col.overlapsCircle(bx, bzz, 1.4);
    T.tp(box.x - box.hx - 1.2, bzz);
    const b4 = T.spawn('boss', bx, bzz); b4.cdA = 99; b4.cdC = 99; b4.cdB = 0; b4.cdGap = 0; b4.yaw = Math.PI / 2;
    let wall = false, maxX = -1e9, ends = '', moved = false;
    const em = g.zombies.context.events.emit; g.zombies.context.events = { ...g.zombies.context.events, emit: (t, z, v) => { if (t === 'chargeWall') wall = true; em(t, z, v); } };
    T.run(60 * 5, () => {
      if (b4.special === 'chargePrep' && b4.specialTime > 1.0 && !moved) { moved = true; T.tp(box.x - box.hx - 1.2, bzz + 6); }
      maxX = Math.max(maxX, b4.position.x + b4.radius); if (b4.special === 'recover' && !ends) ends = 'recover';
    });
    res.Bwall = { okSpot, wall, ends, overshoot: +(maxX - (box.x - box.hx)).toFixed(2) };
    return res;
  });
  const ok10 = s10.A.warn >= 0.75 && s10.A.range === 3.3 && s10.A.dmg === 35 && s10.Adodge === 0
    && s10.Cin.r === 5 && s10.Cin.hits === 1 && Math.abs(s10.Cin.dmg - 31.5) < 0.01 && s10.Cout.hits === 0 && s10.Cin.warn >= 1.3
    && s10.B.prep >= 1.1 && s10.B.len > 5 && s10.B.charged && s10.B.hits === 1 && Math.abs(s10.B.dmg - 42) < 0.01 && s10.Bdodge === 0
    && s10.Bwall.okSpot && s10.Bwall.wall && s10.Bwall.ends === 'recover' && s10.Bwall.overshoot <= 0.05;
  rec('S11', '보스 패턴 A 근접 · B 돌진 · C 지면 강타 (예고 표시 · 회피 가능 · 표시 = 판정)', ok10,
    `A: 부채꼴 ${s10.A.range}m/${s10.A.arc}° 예고 ${s10.A.warn}초 → 피해 ${s10.A.dmg}, 물러나면 ${s10.Adodge}회 / C: 원 반경 ${s10.Cin.r} 예고 ${s10.Cin.warn}초, 경계 0.3m 안 ${s10.Cin.hits}회(${s10.Cin.dmg}) · 0.3m 밖 ${s10.Cout.hits}회 / B: 직선 ${s10.B.len}m×폭${(s10.B.half * 2).toFixed(2)} 예고 ${s10.B.prep}초 → 돌진 피해 ${s10.B.dmg}, 옆으로 피하면 ${s10.Bdodge}회 / 벽 충돌: 감지 ${s10.Bwall.wall} → ${s10.Bwall.ends}, 벽 침범 ${s10.Bwall.overshoot}m`);

  // ══ 11 · 12. 2페이즈 한 번 · 보스 체력바
  const s11 = await E(() => {
    const g = window.__game; T.fresh(); const o = T.open(10); T.tp(o[0], o[1]);
    const bz = T.spawn('boss', o[0] + 8, o[1]);
    const alerts = []; const a0 = g.ui.showAlert.bind(g.ui); g.ui.showAlert = (t, s, k) => { alerts.push(s); a0(t, s, k); };
    T.run(2); g.advance(1 / 60, true);
    const hud = document.getElementById('boss-hud');
    const bar0 = { hidden: hud.hidden, name: document.getElementById('boss-name').textContent, w: document.getElementById('boss-fill').style.width };
    const hit = (d) => g.combat.apply(bz, { attackId: g.combat.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage: d, critChance: 0, critMultiplier: 2, knockback: 0, point: bz.position.clone(), direction: new T.V(1, 0, 0) });
    hit(1400); T.run(30); const p1 = bz.phase; const w1 = document.getElementById('boss-fill').style.width;
    hit(200); T.run(90); const p2 = bz.phase; const sp2 = bz.special;
    const roarSeen = alerts.filter((a) => a.includes('PHASE 2')).length;
    hit(600); T.run(200); hit(10); T.run(60);
    const phaseClass = hud.classList.contains('p2');
    g.ui.showAlert = a0;
    return { bar0, w1, p1, p2, shifts: bz.phaseShifts, roarSeen, phaseClass, phaseText: document.getElementById('boss-phase').textContent, hp: Math.round(bz.health) };
  });
  const ok11 = s11.p1 === 1 && s11.p2 === 2 && s11.shifts === 1 && s11.roarSeen === 1 && s11.phaseClass;
  rec('S12', '보스 2페이즈: 50% 이하에서 한 번만 전환 · 연출', ok11,
    `체력 3000→1600: 페이즈 ${s11.p1} · →1400: 페이즈 ${s11.p2} · 추가 피해 후 전환 횟수 ${s11.shifts} · 전환 알림 ${s11.roarSeen}회 · 체력바 강조 ${s11.phaseClass} ("${s11.phaseText}")`);
  const ok12 = !s11.bar0.hidden && s11.bar0.name === 'THE ABOMINATION' && s11.bar0.w === '100%' && Math.abs(parseFloat(s11.w1) - (1600 / 3000) * 100) < 0.01;
  rec('S13', '보스 대형 체력바 (이름 · 비율)', ok12, `표시 ${!s11.bar0.hidden} · 이름 "${s11.bar0.name}" · 처음 ${s11.bar0.w} → 1400 피해 후 ${s11.w1}`);

  // ══ 13. 보스 처치 보상
  const s13 = await E(() => {
    const g = window.__game; T.fresh(); T.real(); const o = T.open(10); T.tp(o[0], o[1]);
    const xp0 = g.experience.levels.xp;
    g.player.health = 85;
    const bz = T.spawn('boss', o[0] + 6, o[1]); T.freeze(bz);
    let alert = ''; const a0 = g.ui.showAlert.bind(g.ui); g.ui.showAlert = (t, s, k) => { alert = `${t}|${s}`; a0(t, s, k); };
    bz.health = 5;
    g.combat.apply(bz, { attackId: g.combat.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage: 10, critChance: 0, critMultiplier: 2, knockback: 0, point: bz.position.clone(), direction: new T.V(1, 0, 0) });
    const orbXp = g.orbs.totalValue, orbN = g.orbs.count;
    const hpAfter = g.player.health;
    // 결정 흡수 → 경험치 시스템 경유
    g.upgrades.stats.pickupRadius = 40; let collected = 0; const c0 = g.experience.collect.bind(g.experience); g.experience.collect = (v) => { collected += v; return c0(v); };
    for (let i = 0; i < 60 * 4; i++) { g.advance(1 / 60, false); if (g.state === 'levelup') { g.rewards.clear(); g.resumeFromLevelUp(); } }
    g.experience.collect = c0;
    const lv = g.experience.levels; const gained = g.experience.totalCollected ?? null;
    g.ui.showAlert = a0;
    T.capture();
    return { orbXp, orbN, hp: hpAfter, alert, reward: g.lastBossReward, level: lv.level, bossKills: g.zombies.bossKills, kills: g.zombies.kills, orbsLeft: g.orbs.count, rewards: g.rewards.length, collected };
  });
  const ok13 = s13.orbXp === 300 && s13.orbN >= 5 && s13.hp === 100 && s13.reward && s13.reward.xp === 300 && s13.reward.heal === 15 && s13.alert.startsWith('BOSS DEFEATED')
    && s13.bossKills === 1 && s13.kills === 1 && s13.orbsLeft === 0 && s13.collected === 300 && s13.level > 1;
  rec('S14', '보스 처치 보상: 경험치 300(결정) · 체력 +30(최대 체력까지) · 알림 · 확장 구조', ok13,
    `결정 ${s13.orbN}개 합계 ${s13.orbXp}XP → 경험치 시스템으로 ${s13.collected}XP 흡수, 레벨 ${s13.level} · 체력 85→${s13.hp} (회복 ${s13.reward?.heal}, 최대 100) · 알림 "${s13.alert}" · 보상 객체 ${JSON.stringify(s13.reward)}`);

  // ══ 14. 모든 무기로 모든 적 공격 · 샷건 중복 · 관통 중복
  const s14 = await E(() => {
    const g = window.__game; const res = {}; const bad = [];
    const kinds = [['walker'], ['runner'], ['tank'], ['spitter'], ['exploder'], ['tank', true], ['boss']];
    for (const gid of ['ar12', 'p9', 'viper', 'bulldog', 'titan']) {
      for (const [k, el] of kinds) {
        T.fresh(); const o = T.open(6); T.tp(o[0], o[1]);
        const zb = T.spawn(k, o[0] + 3.2, o[1], { elite: el }); T.freeze(zb); zb.health = 1e5; zb.hitShape.x = zb.position.x; zb.hitShape.z = zb.position.z;
        const w = g.weapons; if (!w.slots.includes(gid)) w.equipGun(gid, 0); w.active = w.slots.indexOf(gid); w.switchTimer = 0;
        const gun = w.current; gun.ammo = 99;
        T.aim(zb.position.x, zb.position.z);
        const h0 = zb.health; g.input.leftButton = true; T.run(4); g.input.leftButton = false; T.run(30); T.unaim();
        const dealt = h0 - zb.health; if (!(dealt > 0)) bad.push(`${gid}->${k}${el ? '*' : ''}`);
        if (gid === 'bulldog' && k === 'boss') res.shotgunBoss = { dealt: Math.round(dealt), pelletDmg: gun.stats.damage, shots: gun.shotsFired, mastery: Math.round(w.gunMastery.xp?.[gid] ?? 0) };
      }
    }
    for (const mid of ['knife', 'machete', 'bat', 'axe']) {
      for (const [k, el] of kinds) {
        T.fresh(); const o = T.open(6); T.tp(o[0], o[1], Math.PI / 2);
        g.weapons.equipMelee(mid);
        const zb = T.spawn(k, o[0] + 0.9 + (k === 'boss' ? 1.2 : k === 'tank' ? 0.4 : 0), o[1], { elite: el }); T.freeze(zb); zb.health = 1e5;
        T.aim(zb.position.x, zb.position.z); T.run(3);
        const h0 = zb.health; g.melee.tryAttack(); T.run(70); T.unaim();
        if (!(h0 - zb.health > 0)) bad.push(`${mid}->${k}${el ? '*' : ''}`);
      }
    }
    // 관통: 같은 탄이 같은 보스에 두 번 피해 주지 않음
    T.fresh(); const o = T.open(8); T.tp(o[0], o[1]);
    const bz = T.spawn('boss', o[0] + 4, o[1]); T.freeze(bz); bz.health = 1e5; bz.hitShape.x = bz.position.x; bz.hitShape.z = bz.position.z;
    const w = g.weapons; w.active = 0; w.switchTimer = 0; w.current.ammo = 99; w.current.stats = { ...w.current.stats, pierce: 3 };
    const hits = []; const ap = g.combat.apply.bind(g.combat); g.combat.apply = (t, s) => { const r = ap(t, s); if (r) hits.push(s.attackId); return r; };
    T.aim(bz.position.x, bz.position.z); g.input.leftButton = true; T.run(2); g.input.leftButton = false; T.run(30); T.unaim();
    g.combat.apply = ap;
    const ids = new Set(hits);
    res.pierce = { hits: hits.length, unique: ids.size, fired: w.current.shotsFired };
    res.bad = bad; res.total = 5 * kinds.length + 4 * kinds.length;
    return res;
  });
  const sb = s14.shotgunBoss;
  const ok14 = s14.bad.length === 0 && sb && sb.dealt === Math.round(sb.pelletDmg * 8 * sb.shots) && s14.pierce.hits === s14.pierce.unique && s14.pierce.hits >= 1;
  rec('S15', '총기 5종 · 근접 4종으로 모든 적(+엘리트 · 보스) 공격 · 샷건 산탄 · 관통 중복 없음', ok14,
    `${s14.total - s14.bad.length}/${s14.total} 조합 피해 확인${s14.bad.length ? ` (실패 ${s14.bad.join(',')})` : ''} · 샷건→보스 ${sb?.shots}발: 피해 ${sb?.dealt} = 산탄 ${sb?.pelletDmg}×8×${sb?.shots} · 관통 탄 보스 명중 ${s14.pierce.hits}회(고유 공격 ${s14.pierce.unique})`);

  // ══ 15. 재시작 초기화
  const s15 = await E(() => {
    const g = window.__game; T.fresh(); const o = T.open(10); T.tp(o[0], o[1]);
    const bz = T.spawn('boss', o[0] + 8, o[1]); bz.health = 1000; bz.phase = 2;
    T.spawn('spitter', o[0] - 8, o[1]); T.spawn('runner', o[0], o[1] + 8, { elite: true });
    g.waves.time = 4 * 60 + 30; g.waves.step(0); g.bosses.onWave(5, g.zombies);
    g.enemyShots.fire(o[0] + 3, 1.2, o[1], 1, 0, 1, 0.3, 12, 20, 't');
    T.run(30); g.advance(1 / 60, true);
    const before = { boss: !!g.zombies.boss, hud: !document.getElementById('boss-hud').hidden, shots: g.enemyShots.activeCount, zones: g.telegraphs.drawn.length, pending: g.bosses.pendingWave };
    g.restart(); g.stop(); g.advance(1 / 60, true);
    return {
      before, after: {
        zombies: g.zombies.zombies.length, boss: !!g.zombies.boss, hud: !document.getElementById('boss-hud').hidden, shots: g.enemyShots.activeCount,
        zones: g.telegraphs.drawn.length, pending: g.bosses.pendingWave, log: g.bosses.log.length, wave: g.waves.wave, kills: g.zombies.kills, byKind: Object.keys(g.zombies.spawnedByKind).length, eliteKills: g.zombies.eliteKills, reward: g.lastBossReward,
      },
    };
  });
  const a15 = s15.after;
  const ok15 = s15.before.boss && s15.before.hud && a15.zombies === 0 && !a15.boss && !a15.hud && a15.shots === 0 && a15.zones === 0 && a15.pending === 0 && a15.log === 0 && a15.wave === 1 && a15.kills === 0 && a15.reward === null;
  rec('S16', '재시작 시 특수 적 · 보스 · 투사체 · 체력바 · 보스 대기열 초기화', ok15, `재시작 전 ${JSON.stringify(s15.before)} → 후 ${JSON.stringify(a15)}`);

  // ══ 16. 성능: 특수 좀비 다수 + 엘리트 + 보스 + 연사
  const s16 = await E(() => {
    const g = window.__game; T.fresh(); const o = T.open(6); T.tp(o[0], o[1]);
    const ks = ['walker', 'runner', 'spitter', 'tank', 'exploder'];
    let n = 0;
    for (let i = 0; i < 44; i++) { const a = i / 44 * 6.283; const d = 12 + (i % 4) * 4; const q = T.open(0.8, o[0] + Math.sin(a) * d, o[1] + Math.cos(a) * d); if (q) { const z = T.spawn(ks[i % 5], q[0], q[1], { elite: i % 11 === 0 }); z.health *= 4; n++; } }
    const bq = T.open(2.6, o[0] + 16, o[1]); const bz = T.spawn('boss', bq[0], bq[1]); bz.health = 1e5;
    const w = g.weapons; w.equipGun('titan', 0); w.active = 0; w.switchTimer = 0;
    T.aim(o[0] + 10, o[1]); g.input.leftButton = true;
    const times = []; let maxAlive = 0;
    for (let i = 0; i < 60 * 30; i++) {
      w.current.ammo = 100;
      const t0 = performance.now(); g.advance(1 / 60, i % 6 === 0); times.push(performance.now() - t0);
      maxAlive = Math.max(maxAlive, g.zombies.aliveCount);
    }
    g.input.leftButton = false; T.unaim();
    times.sort((a, b) => a - b);
    return { spawned: n + 1, maxAlive, p50: +times[Math.floor(times.length * 0.5)].toFixed(2), p95: +times[Math.floor(times.length * 0.95)].toFixed(2), ai: +g.zombies.aiMs.toFixed(3), particles: g.effects.particleCount, shots: g.enemyShots.stats.fired, calls: g.renderer.info.render.calls, culled: g.zombieRenderer.culled };
  });
  rec('S17', '성능: 특수 좀비 44 + 보스 + LMG 연사 30초', s16.ai < 2 && s16.p50 < 16,
    `적 ${s16.spawned}마리 (최대 동시 ${s16.maxAlive}) · 스텝 CPU 중앙값 ${s16.p50}ms / 95% ${s16.p95}ms (6프레임마다 실제 렌더 포함, 소프트웨어 GPU) · AI ${s16.ai}ms/스텝 · 파티클 ${s16.particles} · 독 투사체 ${s16.shots}발 · 드로우콜 ${s16.calls} · 화면 밖 생략 ${s16.culled}마리`);

  try { await p.screenshot({ path: process.argv[3] || '/tmp/v6.png', timeout: 60000 }); } catch (e) { console.log('스크린샷 생략: ' + e.message.split('\n')[0]); }
  console.log(`콘솔 오류: ${errs.length ? errs.join(' | ') : '없음'}`);
  console.log(`합계: ${results.filter((r) => r.pass).length}/${results.length} 통과`);
  await b.close();
})();
