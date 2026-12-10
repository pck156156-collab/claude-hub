// PROJECT DEAD ZONE 4단계 검증: 경험치 · 레벨업 · 강화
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
    // 5단계 호환: 이전 테스트의 투사체 발사 형식(ShotEvent) → BulletSpec
    { const orig = g.projectiles.spawn.bind(g.projectiles);
      g.projectiles.spawn = (s) => { if (s.stats) { const st = s.stats; return orig({ origin: s.origin, direction: s.direction, speed: st.projectileSpeed, range: st.range, damage: st.damage, pierce: st.pierce ?? 0, sourceId: st.id, attackId: g.combat.nextAttackId(), knockback: st.knockback ?? 2.6, falloffStart: 999, falloffEnd: 999, minFalloff: 1, tracerColor: 0xffd28a, tracerWidth: 0.08, elapsed: s.elapsed || 0 }); } return orig(s); }; }

    // 4단계 범위 테스트: 보상은 강화 카드만 (무기 보상은 verify5 에서 따로 검증)
    g.rewards.addLevel = function (l) { this.items.push({ kind: 'upgrade', level: l }); };

    const V = g.player.position.constructor;
    window.T = {
      V,
      run(n, fn) { for (let i = 0; i < n; i++) { g.advance(1 / 60, false); if (fn && fn(i) === true) return i; } return n; },
      fresh() { g.restart(); g.stop(); g.zombies.spawningEnabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; T.tp(0, 4); },
      tp(x, z) { g.player.teleport(new V(x, 0, z), Math.PI); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
      god(on) { if (on) { g.player._ra = g.player._ra || g.player.receiveAttack; g.player.receiveAttack = () => false; } else if (g.player._ra) g.player.receiveAttack = g.player._ra; },
      give(id, n = 1) { for (let i = 0; i < n; i++) g.upgrades.apply(id); },
      shoot(origin, dir) { g.projectiles.spawn({ origin, direction: dir, stats: { ...g.weapon.stats, spreadDeg: 0 }, elapsed: 0 }); },
      // 레벨업 상태에서 첫 카드 고르기 (테스트용 바로 적용)
      pickFirst() { const c = document.querySelector('#lv-cards .card'); c && c.click(); },
    };
  });

  // ── 1. 좀비 사망 시 경험치 결정 생성 (실제 총알로 처치)
  const t1 = await E(() => {
    const g = window.__game; T.fresh(); T.god(true);
    const z = g.zombies.spawnAt(0, -2); T.run(70); z.stats = { ...z.stats, moveSpeed: 0 };
    const before = { n: g.orbs.count, v: g.orbs.totalValue };
    for (let k = 0; k < 6 && z.alive; k++) { T.shoot(new T.V(0, 1.32, 3), new T.V(0, 0, -1)); T.run(10); }
    const zp = [z.position.x, z.position.z];
    return { dead: !z.alive, n: g.orbs.count - before.n, v: g.orbs.totalValue - before.v, zp, kills: g.zombies.kills };
  });
  rec(1, '좀비 사망 시 경험치 결정 생성', t1.dead && t1.n === 1 && t1.v === 10, `좀비 처치 → 결정 ${t1.n}개, 경험치 ${t1.v} XP (좀비 위치 ${t1.zp.map((v) => v.toFixed(1)).join(', ')})`);

  // ── 2. 흡수: 범위 안은 끌려와 획득, 범위 밖은 그대로
  const t2 = await E(() => {
    const g = window.__game; T.fresh(); T.god(true);
    g.orbs.spawn(2.2, 4, 10);   // 거리 2.2 (범위 2.5 안)
    g.orbs.spawn(-4, 4, 10);    // 거리 4 (밖)
    const xp0 = g.experience.levels.totalXp;
    let got = -1;
    T.run(120, (i) => { if (got < 0 && g.experience.levels.totalXp > xp0) got = (i + 1) / 60; });
    return { got, xp: g.experience.levels.totalXp - xp0, remain: g.orbs.count, remainV: g.orbs.totalValue };
  });
  rec(2, '접근 시 결정 흡수', t2.got > 0 && t2.xp === 10 && t2.remain === 1 && t2.remainV === 10,
    `거리 2.2 결정 ${t2.got.toFixed(2)}초 만에 흡수(+${t2.xp} XP), 거리 4 결정은 그대로 ${t2.remain}개 남음 (화면 밖이어도 사라지지 않음)`);

  // ── 3. 경험치 정확 증가 · 이월 · 배율 끝수 보존
  const t3 = await E(() => {
    const g = window.__game; T.fresh();
    const L = g.experience.levels;
    const req = [L.required];
    g.experience.collect(25); const a = [L.level, L.xp];      // 25/30
    g.experience.collect(10); const b2 = [L.level, L.xp, g.rewards.length]; // 35 → Lv2, 5 이월 (보상 대기열 1)
    req.push(L.required);
    g.rewards.clear();
    // 경험치 증폭 Lv1 (×1.15): 10 XP 결정 20개 = 230 (끝수 누적)
    T.give('xp-boost');
    const total0 = L.totalXp;
    for (let i = 0; i < 20; i++) g.experience.collect(10);
    return { a, b2, req, gained: L.totalXp - total0, table: [1, 2, 3, 4, 5, 6, 7, 8].map((l) => window.__game.experience.levels.constructor && null) };
  });
  const xpTable = await E(() => { const L = window.__game.experience.levels; const lv0 = L.level; const out = []; for (let l = 1; l <= 10; l++) { L.level = l; out.push(L.required); } L.level = lv0; return out; });
  rec(3, '경험치 정확 증가 · 이월', t3.a[0] === 1 && t3.a[1] === 25 && t3.b2[0] === 2 && t3.b2[1] === 5 && t3.b2[2] === 1 && t3.gained === 230,
    `25 XP → Lv1 25/30, +10 → Lv2 5/45 (초과 5 이월), 증폭 +15% 상태에서 10 XP×20 = ${t3.gained} XP (끝수 손실 없음) / 요구량 Lv1~10: ${xpTable.join(', ')}`);

  // ── 4. 레벨업 시 게임 일시정지 (실제 입력을 누른 채로 5초)
  await E(() => {
    const g = window.__game; T.fresh(); T.god(true); g.levelUp.armDelayMs = 450;
    g.zombies.spawnAt(0, -12); g.zombies.spawnAt(8, -6); T.run(80);
    g.orbs.spawn(10, 10, 10);
    T.shoot(new T.V(0, 1.32, 3), new T.V(1, 0, 0)); T.run(2);
    g.experience.collect(30); T.run(1);
  });
  await p.keyboard.down('w');
  await p.mouse.move(900, 300);
  await p.mouse.down();
  await p.waitForTimeout(10);
  const t4 = await E(() => {
    const g = window.__game;
    const snap = () => ({ st: g.state, p: g.player.position.toArray().join(), shots: g.weapon.shotsFired, z: g.zombies.zombies.map((z) => z.position.toArray().join() + z.state + z.stateTime.toFixed(3)).join('|'),
      spawned: g.zombies.spawned, time: g.waves.time, proj: g.projectiles.activeCount, orbs: g.orbs.totalValue + ':' + g.orbs.count, hp: g.player.health });
    const a = snap();
    g.zombies.spawningEnabled = true;
    T.run(300);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    T.run(5);
    const b2 = snap();
    return { a, b2, screen: !document.getElementById('screen-levelup').hidden };
  });
  await p.mouse.up();
  await p.keyboard.up('w');
  const same = ['p', 'shots', 'z', 'spawned', 'time', 'orbs', 'hp'].filter((k) => t4.a[k] !== t4.b2[k]);
  rec(4, '레벨업 시 게임 일시정지', t4.a.st === 'levelup' && t4.b2.st === 'levelup' && same.length === 0 && t4.screen,
    `레벨업 화면에서 W · 좌클릭을 누른 채 5초 + ESC: 상태 ${t4.b2.st}, 변한 항목 [${same.join(',')}] (플레이어 · 사격 · 좀비 위치/상태 · 생성 · 생존 시간 · 결정 모두 정지), 화면 닫히지 않음`);
  // 레벨업 화면 스크린샷 후 마우스 클릭으로 선택
  await E(() => window.__game.advance(1 / 60, true));
  await p.screenshot({ path: 'v4_levelup.png' });
  const accidental = await E(() => ({ st: window.__game.state, n: window.__game.upgrades.history.length }));
  await p.waitForTimeout(500);
  await E(() => T.run(1));
  const cardBox = await p.locator('#lv-cards .card').nth(1).boundingBox();
  await p.mouse.click(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await p.waitForTimeout(50);
  const after4 = await E(() => ({ st: window.__game.state, owned: window.__game.upgrades.history.slice() }));
  // 클릭 직후 연타 → 중복 적용 없음 (피드백 지연 260ms 환경)
  const dbl = await E(() => {
    const g = window.__game; g.levelUp.feedbackMs = 260; g.levelUp.armDelayMs = 450; g.experience.collect(g.experience.levels.required); T.run(1);
    return g.state;
  });
  // 화면이 뜬 직후 연타 (0.45초 안) → 무시되어야 함
  await p.keyboard.press('1'); await p.keyboard.press('2');
  const early = await E(() => window.__game.upgrades.history.length);
  await p.waitForTimeout(500);
  await p.keyboard.press('1'); await p.keyboard.press('1'); await p.keyboard.press('2'); await p.keyboard.press('3');
  const c1 = await p.locator('#lv-cards .card').first().boundingBox();
  await p.mouse.click(c1.x + 20, c1.y + 20);
  await p.waitForTimeout(450);
  const dblRes = await E(() => ({ st: window.__game.state, hist: window.__game.upgrades.history.length }));
  rec('4b', '마우스 · 키 선택 + 오입력 · 중복 적용 방지', accidental.st === 'levelup' && accidental.n === 0 && after4.st === 'playing' && after4.owned.length === 1 && dbl === 'levelup' && early === 1 && dblRes.st === 'playing' && dblRes.hist === 2,
    `사격 버튼을 누른 채 화면 위에서 뗌 → 선택 ${accidental.n}회(무시) / 마우스 클릭 선택 → ${after4.owned[0]} 적용, 게임 재개 / 다음 레벨업: 뜬 직후 0.45초 안 키 연타 → 적용 ${early - 1}회, 이후 1·1·2·3 키 + 클릭 연타 → 적용 ${dblRes.hist - 1}회 (중복 없음)`);

  // ── 5. 카드 3장 중복 없음 · 희귀도 분포 / 7. 최대 레벨 제외
  const t5 = await E(() => {
    const g = window.__game; T.fresh();
    const ctx = { health: 50, maxHealth: 100, level: (id) => g.upgrades.level(id) };
    let dup = 0, short = 0; const rar = { common: 0, rare: 0, epic: 0 }; let firstCards = 0;
    for (let i = 0; i < 3000; i++) {
      const c = g.upgrades.rollChoices(ctx);
      if (new Set(c.map((x) => x.def.id)).size !== c.length) dup++;
      if (c.length !== 3) short++;
      rar[c[0].def.rarity]++; firstCards++;
    }
    // 최대 레벨 강화 + 체력 가득일 때 응급 치료
    T.give('power-rounds', 5); T.give('piercing', 3);
    const full = { health: 100, maxHealth: 100, level: (id) => g.upgrades.level(id) };
    let maxed = 0, aid = 0, maxedLevelAfter = 0;
    for (let i = 0; i < 3000; i++) {
      for (const c of g.upgrades.rollChoices(full)) { if (c.def.id === 'power-rounds' || c.def.id === 'piercing') maxed++; if (c.def.id === 'first-aid') aid++; }
    }
    g.upgrades.apply('power-rounds'); maxedLevelAfter = g.upgrades.level('power-rounds');
    // 거의 모든 강화를 최대로 → 남은 것이 1~2개여도 그만큼만 표시
    for (const id of ['rapid-fire', 'extended-mag', 'quick-reload', 'critical', 'swift', 'toughness', 'armor', 'magnet', 'melee-power', 'melee-area', 'melee-speed', 'melee-impact', 'melee-leech']) T.give(id, 5);
    const few = g.upgrades.rollChoices(full).map((c) => c.def.id);
    return { dup, short, rar: Object.fromEntries(Object.entries(rar).map(([k, v]) => [k, +(100 * v / firstCards).toFixed(1)])), maxed, aid, maxedLevelAfter, few };
  });
  rec(5, '강화 카드 3장 중복 없음', t5.dup === 0 && t5.short === 0,
    `3000회 추첨: 중복 ${t5.dup}회, 3장 미만 ${t5.short}회 / 첫 카드 희귀도 일반 ${t5.rar.common}% · 희귀 ${t5.rar.rare}% · 영웅 ${t5.rar.epic}% (설정 70/25/5)`);
  rec(7, '최대 레벨 강화 제외', t5.maxed === 0 && t5.aid === 0 && t5.maxedLevelAfter === 5 && t5.few.length === 1 && t5.few[0] === 'xp-boost',
    `강화 탄환 5/5 · 관통 3/3 상태에서 3000회 추첨: 등장 ${t5.maxed}회, 체력 가득일 때 응급 치료 등장 ${t5.aid}회, 최대 레벨에서 강제 적용 시도 → 레벨 ${t5.maxedLevelAfter} 유지 / 하나만 남으면 카드 ${t5.few.length}장(${t5.few.join(',')})`);

  // ── 6. 강화 효과가 실제 시스템에 반영
  const t6 = await E(() => {
    const g = window.__game; const r = {};
    // 공격력: 실제 좀비 체력 감소량
    T.fresh(); T.god(true);
    const dmgTest = () => { const z = g.zombies.spawnAt(0, -2); T.run(70); z.stats = { ...z.stats, moveSpeed: 0 }; const h0 = z.health; T.shoot(new T.V(0, 1.32, 3), new T.V(0, 0, -1)); T.run(12); const d = h0 - z.health; z.takeDamage({ damage: 999, point: z.position, direction: new T.V(1, 0, 0), sourceId: 't' }); g.zombies.notifyDamaged(z); T.run(400); return +d.toFixed(2); };
    r.dmg0 = dmgTest(); T.give('power-rounds'); r.dmg1 = dmgTest(); T.give('power-rounds'); r.dmg2 = dmgTest();
    // 발사 속도: 실제 2초간 발사 수
    T.fresh(); T.god(true);
    const fireTest = () => { g.weapon.reset(); g.weapon.ammo = 999; const s0 = g.weapon.shotsFired; g.input.leftButton = true; T.run(120); g.input.leftButton = false; T.run(5); return g.weapon.shotsFired - s0; };
    g.controller.update = function (cam) { Object.getPrototypeOf(this).update.call(this, cam); this.command.aimPoint.set(10, 1.32, 4); this.command.hasAim = true; return this.command; };
    r.fire0 = fireTest(); T.give('rapid-fire', 2); r.fire2 = fireTest();
    // 탄창 · 재장전 시간 (실측)
    T.fresh();
    r.mag0 = g.weapon.stats.magazineSize; T.give('extended-mag'); r.mag1 = [g.weapon.stats.magazineSize, g.weapon.ammo];
    const reloadTest = () => { g.weapon.ammo = 1; g.weapon.requestReload(); let n = 0; T.run(400, () => { n++; return !g.weapon.reloading; }); return +(n / 60).toFixed(2); };
    r.rl0 = reloadTest(); T.give('quick-reload', 2); r.rl2 = reloadTest();
    // 이동 속도 (실측)
    T.fresh();
    const speedTest = () => { T.tp(0, 4); g.input.keys.add('KeyD'); T.run(30); const a = g.player.position.clone(); T.run(60); const d = g.player.position.distanceTo(a); g.input.keys.delete('KeyD'); T.run(20); return +d.toFixed(2); };
    r.spd0 = speedTest(); T.give('swift', 2); r.spd2 = speedTest();
    // 체력 강화 · 응급 치료
    T.fresh(); g.player.health = 50; T.give('toughness'); r.tough = [g.player.health, g.player.maxHealth];
    g.player.health = 90; T.give('first-aid'); r.aid = [g.player.health, g.player.maxHealth];
    // 자석: 거리 3.0 결정 (기본 범위 2.5 밖 → 자석 1레벨 3.125 안)
    T.fresh(); g.orbs.spawn(3.0, 4, 10); T.run(60); r.mag0Orb = g.orbs.count; T.give('magnet'); T.run(60); r.mag1Orb = g.orbs.count;
    delete g.controller.update;
    return r;
  });
  rec(6, '강화가 실제 능력치에 적용', t6.dmg0 === 25 && t6.dmg1 === 28.75 && t6.dmg2 === 32.5 && t6.fire2 > t6.fire0 && t6.mag1[0] === 36 && t6.mag1[1] === 36 && t6.rl2 < t6.rl0 && t6.spd2 > t6.spd0 && t6.tough[0] === 70 && t6.tough[1] === 120 && t6.aid[0] === 120 && t6.mag0Orb === 1 && t6.mag1Orb === 0,
    `실제 명중 피해 ${t6.dmg0} → ${t6.dmg1} → ${t6.dmg2} / 2초 발사 ${t6.fire0} → ${t6.fire2}발(속사 2) / 탄창 ${t6.mag0} → ${t6.mag1[0]} (탄 ${t6.mag1[1]}) / 재장전 실측 ${t6.rl0}s → ${t6.rl2}s / 1초 이동 ${t6.spd0} → ${t6.spd2}m(신속 2) / 강인함: 체력 50→${t6.tough[0]}, 최대 ${t6.tough[1]} / 응급 치료 90→${t6.aid[0]} (최대 ${t6.aid[1]} 초과 안 함) / 자석: 거리 3.0 결정 ${t6.mag0Orb}개 남음 → 자석 후 ${t6.mag1Orb}개`);

  // ── 8. 치명타 · 관통
  const t8 = await E(() => {
    const g = window.__game; const r = {};
    T.fresh(); T.god(true);
    T.give('critical');
    const z = g.zombies.spawnAt(0, -2); T.run(70); z.stats = { ...z.stats, moveSpeed: 0 };
    g.critRandom = () => 0.01; let h0 = z.health; T.shoot(new T.V(0, 1.32, 3), new T.V(0, 0, -1)); T.run(12); r.crit = h0 - z.health;
    g.critRandom = () => 0.99; h0 = z.health; T.shoot(new T.V(0, 1.32, 3), new T.V(0, 0, -1)); T.run(12); r.normal = h0 - z.health;
    // 실제 확률 (5%): 2000번 판정
    g.critRandom = Math.random; let crits = 0; const c0 = g.critHits;
    // 좀비를 3마리 일렬로, 관통 0 / 2
    T.fresh(); T.god(true);
    const line = () => { const zs = [g.zombies.spawnAt(0, -1), g.zombies.spawnAt(0, -3), g.zombies.spawnAt(0, -5)]; T.run(70); zs.forEach((q) => (q.stats = { ...q.stats, moveSpeed: 0, maxHealth: 1000 })); zs.forEach((q) => (q.health = 1000)); return zs; };
    let zs = line(); T.shoot(new T.V(0, 1.32, 3), new T.V(0, 0, -1)); T.run(30); r.p0 = zs.map((q) => 1000 - q.health);
    T.fresh(); T.god(true); T.give('piercing', 2);
    zs = line(); const st0 = g.projectiles.stats.pierced; T.shoot(new T.V(0, 1.32, 3), new T.V(0, 0, -1)); T.run(30); r.p2 = zs.map((q) => 1000 - q.health); r.pierced = g.projectiles.stats.pierced - st0;
    // 같은 좀비를 관통 탄으로: 한 번만 피해 (관통 3, 좀비 1마리)
    T.fresh(); T.god(true); T.give('piercing', 3);
    const one = g.zombies.spawnAt(0, -2); T.run(70); one.stats = { ...one.stats, moveSpeed: 0 }; one.health = one.maxHealth = 1000;
    T.shoot(new T.V(0, 1.32, 3), new T.V(0, 0, -1)); T.run(30); r.once = 1000 - one.health;
    // 확률 실측: critChance 0.25 로 400발
    T.fresh(); T.god(true); T.give('critical', 5);
    const tgt = g.zombies.spawnAt(0, -2); T.run(70); tgt.stats = { ...tgt.stats, moveSpeed: 0 };
    let n = 0; const ch0 = g.critHits;
    const hits0 = tgt.health;
    let landed = 0;
    for (let i = 0; i < 400; i++) { tgt.health = 100000; tgt.position.set(0, 0, -2); tgt.prevPosition.copy(tgt.position); T.shoot(new T.V(0, 1.32, 3), new T.V(0, 0, -1)); T.run(6); if (tgt.health < 100000) landed++; n++; }
    n = landed; void hits0;
    r.rate = (g.critHits - ch0) / n; void crits; void c0;
    return r;
  });
  rec(8, '치명타 · 관통 탄환', t8.crit === 50 && t8.normal === 25 && t8.p0.join() === '25,0,0' && t8.p2.join() === '25,17.5,12.25' /* 8단계: 관통마다 ×0.7 */ && t8.once === 25 && Math.abs(t8.rate - 0.25) < 0.07,
    `치명타 판정 시 피해 ${t8.crit} (보통 ${t8.normal}), 치명타 확률 25% 설정 400발 실측 ${(t8.rate * 100).toFixed(1)}% / 일렬 좀비 3마리: 관통 0 → 피해 ${t8.p0.join('/')}, 관통 2 → ${t8.p2.join('/')} / 관통 3 탄이 좀비 1마리를 지나갈 때 피해 ${t8.once} (중복 피해 없음)`);

  // ── 9. 방탄 장비: 실제 좀비 공격 피해
  const t9 = await E(() => {
    const g = window.__game; const r = [];
    for (const lv of [0, 1, 5]) {
      T.fresh(); T.god(false); if (lv) T.give('armor', lv);
      g.player.health = 100; g.player.invulnerable = 0;
      const z = g.zombies.spawnAt(0, 5.6); T.run(60 * 4, () => g.player.health < 100);
      r.push(+(100 - g.player.health).toFixed(2));
    }
    return r;
  });
  rec(9, '방탄 장비가 실제 피해 감소', t9[0] === 10 && t9[1] === 9.2 && Math.abs(t9[2] - 10 * Math.pow(0.92, 5)) < 0.02 /* 8단계: 곱셈 누적 */,
    `좀비 공격 1회 실제 피해: 방탄 0레벨 ${t9[0]} → 1레벨 ${t9[1]} → 5레벨 ${t9[2]} (-8%/레벨, 상한 60%)`);

  // ── 10. 연속 레벨업 (한 번에 여러 레벨) → 기회 누락 없음, 실제 키로 선택
  await E(() => { const g = window.__game; T.fresh(); g.levelUp.feedbackMs = 0; g.experience.collect(30 + 45 + 65 + 90 + 10); T.run(1); });
  const t10a = await E(() => ({ st: window.__game.state, pending: window.__game.rewards.length, level: window.__game.experience.levels.level, shown: document.getElementById('lv-level').textContent, more: document.querySelector('#screen-levelup .lv-sub').textContent }));
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const s = await E(() => ({ st: window.__game.state, lv: document.getElementById('lv-level').textContent }));
    if (s.st !== 'levelup') break;
    seen.push(s.lv);
    await p.keyboard.press(String((i % 3) + 1));
    await p.waitForTimeout(30);
  }
  const t10 = await E(() => ({ st: window.__game.state, hist: window.__game.upgrades.history.length, pending: window.__game.rewards.length, level: window.__game.experience.levels.level, xp: window.__game.experience.levels.xp }));
  rec(10, '연속 레벨업 시 기회 누락 없음', t10a.pending === 4 && t10a.level === 5 && seen.join() === '2,3,4,5' && t10.hist === 4 && t10.pending === 0 && t10.st === 'playing' && t10.xp === 10,
    `240 XP 한 번에 획득 → Lv ${t10a.level}, 선택 기회 ${t10a.pending}회 ("${t10a.more.trim().replace(/.*\(/, '(')}") → 레벨 ${seen.join('→')} 순서로 카드 표시, 숫자 키로 ${t10.hist}번 선택 후 재개, 남은 경험치 ${t10.xp} 이월`);

  // ── 11. 재시작 시 모든 강화 초기화 (실제 게임 오버 → 버튼)
  const t11a = await E(() => {
    const g = window.__game; T.god(false);
    for (const id of ['power-rounds', 'rapid-fire', 'extended-mag', 'quick-reload', 'piercing', 'critical', 'swift', 'toughness', 'armor', 'magnet', 'xp-boost']) T.give(id, 2);
    g.orbs.spawn(20, 20, 50);
    g.player.health = 1; g.player.invulnerable = 0;
    g.zombies.spawnAt(0, 5.5); T.run(60 * 5, () => g.player.dead); T.run(100);
    return { dead: g.player.dead, text: document.getElementById('screen-gameover').innerText.replace(/\s+/g, ' ') };
  });
  await p.click('#btn-restart');
  const t11 = await E(() => {
    const g = window.__game; g.stop();
    const st = g.upgrades.stats;
    return { lv: g.experience.levels.level, xp: g.experience.levels.xp, owned: g.upgrades.ownedCount, orbs: g.orbs.count, hp: [g.player.health, g.player.maxHealth], spd: g.player.moveSpeed, red: g.player.damageReduction,
      weapon: [g.weapon.stats.damage, g.weapon.stats.fireRate, g.weapon.stats.magazineSize, g.weapon.stats.reloadTime, g.weapon.stats.pierce, g.weapon.ammo], crit: st.critChance, pick: st.pickupRadius, mult: g.experience.multiplier, icons: document.querySelectorAll('#upgrade-list li').length, xpText: document.getElementById('xp-text').textContent };
  });
  rec(11, '재시작 시 강화 · 경험치 초기화', t11a.dead && /최종 레벨\s*\d+/.test(t11a.text) && t11.lv === 1 && t11.xp === 0 && t11.owned === 0 && t11.orbs === 0 && t11.hp[0] === 100 && t11.hp[1] === 100 && t11.spd === 6.2 && t11.red === 0 && t11.weapon.join() === '25,8,30,1.8,0,30' && t11.crit === 0 && t11.pick === 2.5 && t11.mult === 1 && t11.icons === 0,
    `결과 화면 "${t11a.text.match(/최종 레벨[^다]*/)?.[0]?.trim()}" → 재시작: Lv ${t11.lv}, XP ${t11.xp}, 강화 ${t11.owned}종, 결정 ${t11.orbs}, 체력 ${t11.hp.join('/')}, 속도 ${t11.spd}, 피해 감소 ${t11.red}, 무기 [피해 ${t11.weapon[0]}, 연사 ${t11.weapon[1]}, 탄창 ${t11.weapon[2]}, 장전 ${t11.weapon[3]}, 관통 ${t11.weapon[4]}, 탄 ${t11.weapon[5]}], 치명 ${t11.crit}, 범위 ${t11.pick}, 배율 ${t11.mult}, HUD "${t11.xpText}"`);

  // ── 12. 기존 이동 · 사격 · 좀비 AI
  await E(() => { const g = window.__game; T.fresh(); T.god(true); });
  let maxErr = 0;
  for (const [key, ex, ey] of [['w', 0, -1], ['s', 0, 1], ['a', -1, 0], ['d', 1, 0]]) {
    await E(() => T.tp(0, 4));
    const a = await E(() => [window.__game.player.position.x, window.__game.player.position.z]);
    await p.keyboard.down(key); await E(() => T.run(30)); await p.keyboard.up(key);
    const r = await E((a) => { const g = window.__game; const pr = (x, z) => { const v = new T.V(x, 0, z).project(g.gameCamera.camera); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; }; const s0 = pr(a[0], a[1]), s1 = pr(g.player.position.x, g.player.position.z); return [s1[0] - s0[0], s1[1] - s0[1]]; }, a);
    const l = Math.hypot(r[0], r[1]); maxErr = Math.max(maxErr, Math.acos(Math.min(1, (r[0] * ex + r[1] * ey) / l)) * 180 / Math.PI);
    await E(() => T.run(20));
  }
  await p.mouse.move(950, 260); await E(() => T.run(10));
  const aim = await E(() => { const g = window.__game; const o = new T.V(), d = new T.V(); g.player.getMuzzle(o, d); const a = g.controller.command.aimPoint.clone().sub(o); return a.addScaledVector(d, -a.dot(d)).length(); });
  const f0 = await E(() => window.__game.weapon.shotsFired);
  await p.mouse.down(); await E(() => T.run(60)); await p.mouse.up();
  const f1 = await E(() => window.__game.weapon.shotsFired);
  const ai = await E(() => { const g = window.__game; T.tp(-38, -28.5); const z = g.zombies.spawnAt(-38, -48 + 1.8); const d0 = z.position.distanceTo(g.player.position); T.run(60 * 25, () => z.state === 'attack'); return { d0, d1: z.position.distanceTo(g.player.position), st: z.state }; });
  rec(12, '기존 이동 · 사격 · 좀비 AI', maxErr < 1 && aim < 0.01 && f1 - f0 >= 8 && f1 - f0 <= 9 && ai.st === 'attack',
    `WASD 화면 기준 오차 ${maxErr.toFixed(2)}°, 총구선-조준점 ${(aim * 100).toFixed(2)}cm, 1초 연사 ${f1 - f0}발, 건물 뒤 좀비 ${ai.d0.toFixed(1)}m → 우회해 도착 후 공격 (${ai.st})`);

  // ── 13. 결정 다수 성능 · 병합 시 경험치 보존
  const t13 = await E(() => {
    const g = window.__game; T.fresh(); T.god(true);
    // 흡수량만 측정 (레벨업 화면으로 멈추지 않게 레벨 시스템 대신 합계)
    const orig = g.experience.collect.bind(g.experience); let sum = 0; g.experience.collect = (v) => { sum += v; };
    let added = 0;
    for (let i = 0; i < 1500; i++) { const a = i * 2.399, r = 6 + (i % 40); g.orbs.spawn(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9, 10); added += 10; }
    const n = g.orbs.count, total = g.orbs.totalValue;
    const times = []; for (let i = 0; i < 300; i++) { const t0 = performance.now(); g.advance(1 / 60, false); times.push(performance.now() - t0); }
    times.sort((a, b) => a - b);
    g.advance(1 / 60, true);
    const calls = g.renderer.info.render.calls;
    // 전부 흡수시켜 총량 확인
    g.upgrades.levels.set('magnet', 5); g.upgrades.reset; g.upgrades['recompute']();

    for (let x = -44; x <= 44; x += 6) for (let z = -44; z <= 44; z += 6) { if (!g.orbs.count) break; T.tp(x, z); T.run(25); }
    g.experience.collect = orig;
    return { added, n, total, avg: times.reduce((a, b) => a + b) / times.length, p99: times[296], calls, sum, left: g.orbs.count, leftV: g.orbs.totalValue, merges: g.orbs.merges };
  });
  rec(13, '결정 다수 성능 · 병합 시 경험치 보존', t13.total === t13.added && t13.n <= 160 && t13.avg < 3 && t13.sum + t13.leftV === t13.added && t13.sum > t13.added * 0.8,
    `결정 1500개 생성 → 화면 결정 ${t13.n}개로 병합(병합 ${t13.merges}회), 남은 총 경험치 ${t13.total}/${t13.added} XP (손실 없음), 맵을 돌며 흡수 ${t13.sum} XP + 남은 결정 ${t13.leftV} XP (${t13.left}개, 건물 안 좌표 등) = ${t13.sum + t13.leftV} XP / 결정 ${t13.n}개 상태 프레임당 로직 평균 ${t13.avg.toFixed(2)}ms · 99% ${t13.p99.toFixed(2)}ms, 드로우콜 ${t13.calls}`);

  console.log('콘솔 오류:', errs.length ? errs.join('\n') : '없음');
  require('fs').writeFileSync('verify4.json', JSON.stringify(results, null, 2));
  await b.close();
})();
