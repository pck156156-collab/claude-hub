// PROJECT DEAD ZONE 5단계 검증: 총기 5종 · 근접 4종 · 교체 · 획득 · 숙련도 · 강화 연동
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
      fresh() { g.restart(); g.stop(); g.zombies.spawningEnabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; T.tp(0, 4); T.god(true); },
      tp(x, z, yaw = Math.PI) { g.player.teleport(new V(x, 0, z), yaw); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
      god(on) { if (on) { g.player._ra = g.player._ra || g.player.receiveAttack; g.player.receiveAttack = () => false; } else if (g.player._ra) g.player.receiveAttack = g.player._ra; },
      // 조준을 고정 (월드 지점)
      aim(x, z) { g.controller.update = function (cam) { Object.getPrototypeOf(this).update.call(this, cam); this.command.aimPoint.set(x, 1.32, z); this.command.hasAim = true; return this.command; }; },
      unaim() { delete g.controller.update; },
      // 움직이지 않는 표적 좀비 (체력 크게)
      dummy(x, z, hp = 100000) { const zb = g.zombies.spawnAt(x, z); T.run(1); zb.state = 'chase'; zb.stateTime = 5; zb.stats = { ...zb.stats, moveSpeed: 0, attackRange: 0 }; zb.health = hp; zb.hitShape.x = x; zb.hitShape.z = z; return zb; },
      hold(btn, frames) { g.input.leftButton = btn; T.run(frames); },
    };
  });

  // ══ 총기 ══
  // G1 · G2: 총기 5종 발사 · 연사 속도 · 산탄 수
  const g12 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['ar12', 'p9', 'viper', 'bulldog', 'titan']) {
      T.fresh(); const w = g.weapons;
      if (!w.slots.includes(id)) w.equipGun(id, 0);
      w.active = w.slots.indexOf(id); w.switchTimer = 0;
      const gun = w.current; gun.ammo = 9999; gun.stats = { ...gun.stats, magazineSize: 99999 };
      T.aim(0, -10);
      const s0 = gun.shotsFired, b0 = g.shooter.bullets;
      g.input.leftButton = true; T.run(120); g.input.leftButton = false; T.run(2);
      out[id] = { shots: gun.shotsFired - s0, bullets: g.shooter.bullets - b0, rate: gun.stats.fireRate, auto: gun.stats.auto };
      T.unaim();
    }
    return out;
  });
  const ok12 = g12.ar12.shots >= 16 && g12.ar12.shots <= 17 && g12.viper.shots >= 24 && g12.viper.shots <= 25 && g12.titan.shots >= 20 && g12.titan.shots <= 21
    && g12.bulldog.shots >= 3 && g12.bulldog.shots <= 4 && g12.bulldog.bullets === g12.bulldog.shots * 8 && g12.p9.shots === 1;
  rec('G1', '총기 5종 발사 · 서로 다른 연사 속도', ok12,
    Object.entries(g12).map(([k, v]) => `${k} 2초 누름 ${v.shots}회 발사(탄 ${v.bullets}발, ${v.rate}/초, ${v.auto ? '자동' : '반자동'})`).join(' / '));

  // G3: 권총 반자동 — 클릭마다 1발, 발사 속도 제한
  const g3 = await E(() => {
    const g = window.__game; T.fresh(); const w = g.weapons; w.active = 1; w.switchTimer = 0; T.aim(0, -10);
    const gun = w.current; const s0 = gun.shotsFired;
    // 0.1초 간격 클릭 20번 (2초) → 3발/초 제한이면 약 6~7발
    for (let i = 0; i < 20; i++) { g.input.leftButton = true; T.run(2); g.input.leftButton = false; T.run(4); }
    const fast = gun.shotsFired - s0;
    // 0.5초 간격 클릭 4번 → 4발
    const s1 = gun.shotsFired;
    for (let i = 0; i < 4; i++) { g.input.leftButton = true; T.run(2); g.input.leftButton = false; T.run(28); }
    T.unaim();
    return { fast, slow: gun.shotsFired - s1, id: gun.id };
  });
  rec('G3', 'P9 반자동 (클릭당 1발)', g3.id === 'p9' && g3.fast >= 6 && g3.fast <= 7 && g3.slow === 4,
    `누르고 있기 → 1발 (G1) / 0.1초 간격 클릭 20번 → ${g3.fast}발 (3발/초 제한) / 0.5초 간격 클릭 4번 → ${g3.slow}발`);

  // G4: 교체 — 0.35초 동안 사격 불가, 탄약 유지, 실제 키 입력
  await E(() => { const g = window.__game; T.fresh(); T.aim(0, -10); g.weapons.current.ammo = 17; g.weapons.gun('p9').ammo = 9; });
  await p.keyboard.press('2');
  const g4a = await E(() => {
    const g = window.__game; const w = g.weapons;
    const r = { active: w.active, switching: w.switching, cur: w.currentId };
    const s0 = w.current.shotsFired; g.input.leftButton = true; T.run(18); // 0.3초: 교체 중 클릭
    r.firedDuring = w.current.shotsFired - s0;
    g.input.leftButton = false; T.run(10); // 교체 끝 (반자동은 다시 클릭해야 발사)
    g.input.leftButton = true; T.run(2); g.input.leftButton = false; T.run(2);
    r.firedAfter = w.current.shotsFired - s0;
    r.ammoAr = w.gun('ar12').ammo;
    return r;
  });
  await E(() => T.run(30));
  await p.mouse.move(640, 300);
  await p.mouse.wheel(0, 120);
  const g4b = await E(() => { const g = window.__game; T.run(25); return { cur: g.weapons.currentId, ammoAr: g.weapons.gun('ar12').ammo, ammoP9: g.weapons.gun('p9').ammo }; });
  await E(() => T.unaim());
  rec('G4', '총기 교체 (숫자 · 휠) · 탄약 유지', g4a.active === 1 && g4a.cur === 'p9' && g4a.switching && g4a.firedDuring === 0 && g4a.firedAfter === 1 && g4a.ammoAr === 17 && g4b.cur === 'ar12' && g4b.ammoAr === 17 && g4b.ammoP9 === 8,
    `2 키 → P9 (교체 0.35초 중 발사 ${g4a.firedDuring}발, 끝난 뒤 클릭 → ${g4a.firedAfter}발) / 휠 → ${g4b.cur} / 탄약 AR-12 ${g4b.ammoAr} (교체 전 17) · P9 ${g4b.ammoP9} (9에서 1발 사용)`);

  // G5: 재장전 중 교체 → 취소 · 탄약 그대로, 교체로 재장전 · 발사 간격 우회 불가
  const g5 = await E(() => {
    const g = window.__game; T.fresh(); const w = g.weapons;
    const ar = w.current; ar.ammo = 5; ar.requestReload(); T.run(30); // 재장전 0.5초 진행
    const during = ar.reloading;
    w.selectSlot(1, false); T.run(30); w.selectSlot(0, false); T.run(30);
    const r = { during, after: ar.reloading, ammo: ar.ammo };
    // 샷건: 한 발 쏘고 바로 교체 → 되돌아와서 다시 쏘는 시점
    w.equipGun('bulldog', 1); w.active = 1; w.switchTimer = 0; T.aim(0, -10);
    const sg = w.current; sg.ammo = 8;
    g.input.leftButton = true; T.run(1); g.input.leftButton = false;
    const firstAt = g.time; const n0 = sg.shotsFired;
    w.selectSlot(0, false); T.run(22); w.selectSlot(1, false);
    let second = -1; g.input.leftButton = true; T.run(120, () => { if (sg.shotsFired > n0) { second = g.time - firstAt; return true; } }); g.input.leftButton = false;
    r.gap = second; r.interval = 1 / sg.stats.fireRate;
    T.unaim();
    return r;
  });
  rec('G5', '재장전 중 교체 → 취소 · 우회 불가', g5.during && !g5.after && g5.ammo === 5 && g5.gap >= g5.interval - 0.01,
    `재장전 중 교체 → 재장전 ${g5.after ? '유지' : '취소'}, 탄약 ${g5.ammo} 그대로 (자동 완료 없음) / 샷건 발사 후 교체 → 복귀 → 다음 발사까지 ${g5.gap.toFixed(2)}초 (발사 간격 ${g5.interval.toFixed(2)}초 이상, 교체 0.35×2 로 우회 불가)`);

  // G6: 샷건 산탄 개별 판정 · 거리 감소
  const g6 = await E(() => {
    const g = window.__game; T.fresh(); const w = g.weapons; w.equipGun('bulldog', 1); w.active = 1; w.switchTimer = 0;
    const near = T.dummy(0, 1.5);   // 2.5m
    const far = T.dummy(8, -9);     // 다른 방향 먼 곳
    const ids = new Set(); const orig = g.projectiles.spawn.bind(g.projectiles); let n = 0;
    g.projectiles.spawn = (s) => { ids.add(s.attackId); n++; orig(s); };
    T.aim(0, 1.5); g.input.leftButton = true; T.run(1); g.input.leftButton = false; T.run(40);
    const nearDmg = 100000 - near.health; const nearHits = Math.round(nearDmg / 12);
    // 먼 대상 (거리 약 15)
    T.aim(8, -9); w.current.ammo = 8; T.run(60); g.input.leftButton = true; T.run(1); g.input.leftButton = false; T.run(60);
    const farDmg = 100000 - far.health;
    g.projectiles.spawn = orig; T.unaim();
    const d = Math.hypot(8, -13);
    return { pellets: n, unique: ids.size, nearDmg, nearHits, farDmg, d };
  });
  rec('G6', '샷건 산탄 8발 개별 판정 · 거리 감소', g6.pellets === 16 && g6.unique === 16 && g6.nearDmg >= 72 && g6.farDmg < g6.nearDmg * 0.6,
    `발사 2회 산탄 ${g6.pellets}발, 공격 ID ${g6.unique}개 (모두 다름) / 2.5m 좀비 피해 ${g6.nearDmg.toFixed(0)} (산탄 12×여러 발) / ${g6.d.toFixed(1)}m 좀비 피해 ${g6.farDmg.toFixed(1)} (퍼짐 + 거리 감소)`);

  // G7: 총기 숙련도
  const g7 = await E(() => {
    const g = window.__game; T.fresh(); const w = g.weapons; const r = {};
    const z = T.dummy(0, -2, 1e9);
    const shot = () => { const h0 = z.health; g.projectiles.spawn({ origin: new T.V(0, 1.32, 3), direction: new T.V(0, 0, -1), speed: 60, range: 45, damage: w.current.stats.damage, pierce: 0, sourceId: w.currentId, attackId: g.combat.nextAttackId(), knockback: 0, falloffStart: 999, falloffEnd: 999, minFalloff: 1, tracerColor: 0xffffff, tracerWidth: 0.05, elapsed: 0 }); T.run(10); z.position.set(0, 0, -2); z.hitShape.x = 0; z.hitShape.z = -2; return +(h0 - z.health).toFixed(3); };
    r.lv1 = [w.gunMastery.level('ar12'), shot()];
    w.addMastery('gun', 'ar12', 600 - w.gunMastery.points('ar12'));
    r.lv2 = [w.gunMastery.level('ar12'), shot()];
    w.addMastery('gun', 'ar12', 8000);
    r.lv5 = [w.gunMastery.level('ar12'), shot()];
    r.p9 = w.gun('p9').stats.damage;
    // 실제 명중으로 숙련도 쌓이는지
    T.fresh(); const z2 = T.dummy(0, -2, 1e9); const pts0 = g.weapons.gunMastery.points('ar12');
    T.aim(0, -2); g.input.leftButton = true; T.run(60); g.input.leftButton = false; T.run(20); T.unaim();
    r.gained = g.weapons.gunMastery.points('ar12') - pts0; r.dealt = 1e9 - z2.health;
    // 교체해도 유지
    g.weapons.addMastery('gun', 'ar12', 2000); const lvBefore = g.weapons.gunMastery.level('ar12');
    g.weapons.equipGun('viper', 0); g.weapons.equipGun('ar12', 0);
    r.kept = [lvBefore, g.weapons.gunMastery.level('ar12')];
    // 숙련도는 남은 체력까지만 (과잉 피해 제외)
    T.fresh(); const z3 = T.dummy(0, -2, 10); const pt = g.weapons.gunMastery.points('ar12');
    T.aim(0, -2); g.input.leftButton = true; T.run(2); g.input.leftButton = false; T.run(20); T.unaim();
    r.overkill = g.weapons.gunMastery.points('ar12') - pt;
    return r;
  });
  rec('G7', '총기 숙련도 (실제 피해 기준, 교체 후 유지)', g7.lv1[1] === 25 && g7.lv2[0] === 2 && g7.lv2[1] === 26.25 && g7.lv5[0] === 5 && g7.lv5[1] === 30 && g7.p9 === 35 && Math.abs(g7.gained - g7.dealt) < 1e-6 && g7.gained > 0 && g7.kept[0] === g7.kept[1] && g7.overkill === 10,
    `AR-12 Lv${g7.lv1[0]} 피해 ${g7.lv1[1]} → Lv${g7.lv2[0]} ${g7.lv2[1]} (+5%) → Lv${g7.lv5[0]} ${g7.lv5[1]} (+20%), P9 은 ${g7.p9} 그대로 / 실제 명중 피해 ${g7.dealt.toFixed(0)} = 숙련도 +${g7.gained.toFixed(0)} / 다른 총으로 바꿨다 다시 장착해도 Lv${g7.kept[1]} 유지 / 체력 10 좀비에 25 피해 → 숙련도 +${g7.overkill}`);

  // ══ 근접 ══
  // M1: F 키 · 누르고 있어도 반복 없음 · 쿨다운
  await E(() => { const g = window.__game; T.fresh(); });
  await p.keyboard.down('f');
  const m1a = await E(() => { const g = window.__game; T.run(120); return g.melee.swings; });
  await p.keyboard.up('f');
  await p.keyboard.press('f');
  const m1b = await E(() => { const g = window.__game; const n = g.melee.swings; return n; });
  await E(() => T.run(30));
  await p.keyboard.press('f'); await p.keyboard.press('f');
  const m1c = await E(() => { const g = window.__game; const n = g.melee.swings; T.run(5); return n; });
  rec('M1', 'F 키 근접 공격 · 반복 없음 · 쿨다운', m1a === 1 && m1b === 2 && m1c === 3,
    `F 를 2초 누르고 있기 → ${m1a}회 / 다시 누름 → 누적 ${m1b}회 / 0.5초 뒤 연타 2번 (나이프 간격 0.35초) → 누적 ${m1c}회`);

  // M2 · M3: 무기별 판정 차이 (거리 · 각도 · 최대 대상). 좀비끼리 밀리지 않도록 0.9m 이상 떨어뜨려 배치
  const m2 = await E(() => {
    const g = window.__game; const out = {};
    // 플레이어 (0,4) 정면 -z. [각도(도, + = 화면 기준 한쪽), 거리]
    const layout = [[0, 1.1], [0, 2.2], [-25, 2.65], [50, 1.4], [-65, 1.4], [180, 1.2]];
    for (const id of ['knife', 'machete', 'bat', 'axe']) {
      T.fresh(); if (g.weapons.meleeId !== id) g.weapons.equipMelee(id);
      g.player.aimYaw = g.player.prevAimYaw = Math.PI; // 정면 -z
      const zs = layout.map(([deg, d]) => { const a = Math.PI + (deg * Math.PI) / 180; return T.dummy(Math.sin(a) * d, 4 + Math.cos(a) * d); });
      T.aim(0, -20);
      g.melee.tryAttack(); T.run(60);
      out[id] = zs.map((z) => (z.health < 100000 ? 1 : 0)).join('');
      T.unaim();
    }
    return out;
  });
  const cnt = (s) => s.split('').filter((c) => c === '1').length;
  rec('M2', '근접 4종 판정 차이 (사거리 · 각도 · 최대 대상)', m2.knife === '100100' && m2.machete === '110100' && m2.bat === '110110' && m2.axe === '100100',
    `배치 [정면1.1 · 정면2.2 · 25°2.65 · 50°1.4 · 65°1.4 · 뒤1.2] 명중 = 나이프 ${m2.knife} (사거리 1.6 · ±42.5° · 최대 2) · 마체테 ${m2.machete} (2.1 · ±55° · 3) · 방망이 ${m2.bat} (2.4 · ±62.5° · 4: 후보 5마리 중 가깝고 중심에 가까운 4마리) · 도끼 ${m2.axe} (1.9 · ±47.5° · 2: 후보 3마리 중 2) — 거리는 좀비 몸 표면 기준, 각도는 몸 폭만큼 여유`);

  // M4: 벽 뒤 좀비는 맞지 않음
  const m4 = await E(() => {
    const g = window.__game; T.fresh(); g.weapons.equipMelee('bat');
    // 건물 (-38,-38) 16×14 의 북동쪽 모서리 (-30,-31). 플레이어는 동쪽, 좀비는 북쪽 → 사이를 건물 모서리가 막음
    T.tp(-29.4, -32.2); const yaw = Math.atan2(-1.8, 1.8); g.player.aimYaw = g.player.prevAimYaw = yaw;
    const inside = T.dummy(-31.2, -30.4); const open = T.dummy(-29.3, -30.4);
    T.aim(-29.4 + Math.sin(yaw) * 10, -32.2 + Math.cos(yaw) * 10); g.melee.tryAttack(); T.run(60); T.unaim();
    return { wall: inside.health < 100000, open: open.health < 100000 };
  });
  rec('M4', '벽 뒤 좀비는 공격 불가', !m4.wall && m4.open, `건물 모서리 너머 좀비(거리 2.5, 방망이 사거리 안) 피격 ${m4.wall} / 같은 휘두르기 범위의 열린 쪽 좀비 피격 ${m4.open}`);

  // M5: 넉백 차이
  const m5 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['knife', 'machete', 'bat', 'axe']) {
      T.fresh(); if (g.weapons.meleeId !== id) g.weapons.equipMelee(id); g.player.aimYaw = g.player.prevAimYaw = Math.PI; T.aim(0, -20);
      const z = T.dummy(0, 3); const z0 = z.position.z; g.melee.tryAttack(); T.run(60); out[id] = +(z0 - z.position.z).toFixed(2); out[id + 'St'] = z.state; T.unaim();
    }
    return out;
  });
  rec('M5', '무기별 넉백', m5.bat > m5.machete && m5.machete > m5.knife && m5.axe > m5.machete,
    `밀려난 거리: 나이프 ${m5.knife}m · 마체테 ${m5.machete}m · 방망이 ${m5.bat}m · 도끼 ${m5.axe}m (설정 1.5 / 3 / 6.5 / 4.5)`);

  // M6: 재장전 중 근접 → 재장전 취소 · 탄약 유지 / 근접 중 사격 · 교체 불가 / 끝나면 사격 가능 / 탄약 0 에서도 근접
  const m6 = await E(() => {
    const g = window.__game; T.fresh(); g.weapons.equipMelee('axe'); const w = g.weapons; const ar = w.current; T.aim(0, -10);
    ar.ammo = 12; ar.requestReload(); T.run(20);
    const r = { reloadingBefore: ar.reloading };
    g.melee.tryAttack(); r.reloadingAfter = ar.reloading; r.ammo = ar.ammo;
    const s0 = ar.shotsFired; g.input.leftButton = true; T.run(20); r.firedDuring = ar.shotsFired - s0;
    r.switched = w.selectSlot(1, g.melee.busy);
    T.run(30); r.busyEnd = g.melee.busy; T.run(10); r.firedAfter = ar.shotsFired - s0; g.input.leftButton = false; T.run(2);
    ar.ammo = 0; ar.reloading = false; T.run(70); r.empty = g.melee.tryAttack();
    T.unaim(); return r;
  });
  rec('M6', '재장전 · 탄약 0 · 근접 후 사격 연계', m6.reloadingBefore && !m6.reloadingAfter && m6.ammo === 12 && m6.firedDuring === 0 && m6.switched === false && !m6.busyEnd && m6.firedAfter > 0 && m6.empty,
    `재장전 중 F → 재장전 취소, 탄약 ${m6.ammo} 유지 / 휘두르는 중 좌클릭 ${m6.firedDuring}발 · 교체 ${m6.switched ? '됨' : '막힘'} / 끝난 뒤 사격 ${m6.firedAfter}발 / 탄약 0 에서 근접 ${m6.empty ? '가능' : '불가'}`);

  // ══ 성장 · 보상 ══
  // R1: 보상 대기열 순서 (한 번에 Lv1 → Lv6)
  const r1 = await E(() => {
    const g = window.__game; T.fresh();
    g.experience.collect(30 + 45 + 65 + 90 + 120); T.run(1);
    return { st: g.state, q: g.rewards.items.map((x) => `${x.kind[0]}${x.level}`).join(' ') };
  });
  rec('R1', '보상 대기열 (강화 → 총기 → 근접)', r1.st === 'levelup' && r1.q === 'u2 m2 u3 g3 u4 u5 m5 u6 g6',
    `Lv1→6 한 번에: 대기열 ${r1.q} (u 강화 · g 총기 · m 근접)`);

  // R2: 실제 클릭으로 순서대로 처리 — 강화 카드 · 근접 장착 · 총기 슬롯 교체 · 거절 · 중복 클릭
  // 실제 게임과 같은 입력 대기(0.45초) · 선택 피드백(0.26초)으로 진행
  await E(() => { const g = window.__game; g.levelUp.armDelayMs = 450; g.levelUp.feedbackMs = 260; });
  const settle = () => p.waitForTimeout(520);
  const clickFirst = async (sel) => { await settle(); const bb = await p.locator(sel).first().boundingBox(); await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.waitForTimeout(320); };
  const screens = [];
  const snap = async () => E(() => ({ title: document.querySelector('#screen-levelup .lv-title').textContent, cards: [...document.querySelectorAll('#lv-cards .card')].map((c) => c.dataset.id), hidden: document.getElementById('screen-levelup').hidden, q: window.__game.rewards.length }));
  // u2: 강화 카드 클릭
  screens.push(await snap()); await clickFirst('#lv-cards .card');
  // m2: 근접 장착 (첫 카드), 버튼 두 번 클릭 (중복 방지)
  screens.push(await snap());
  const meleePick = (await snap()).cards[0];
  await settle();
  { const bb = await p.locator('#lv-cards .card .act').first().boundingBox(); await p.mouse.click(bb.x + 10, bb.y + 10); await p.mouse.click(bb.x + 10, bb.y + 10); await p.waitForTimeout(320); await p.mouse.click(bb.x + 10, bb.y + 10); await p.waitForTimeout(20); }
  // 두 번째 · 세 번째 클릭은 (같은 화면: 잠김, 다음 화면: 입력 대기) 로 무시되어야 함
  const afterMeleeQ = await E(() => ({ q: window.__game.rewards.length, ups: window.__game.upgrades.history.length }));
  const afterMelee = await E(() => ({ melee: window.__game.weapons.meleeId, q: window.__game.rewards.length }));
  // u3
  screens.push(await snap()); await clickFirst('#lv-cards .card');
  // g3: 첫 카드의 "슬롯 2 교체"
  screens.push(await snap());
  const gunPick = (await snap()).cards[0];
  await settle();
  { const bb = await p.locator('#lv-cards .card').first().locator('.act').nth(1).boundingBox(); await p.mouse.click(bb.x + 10, bb.y + 10); await p.waitForTimeout(320); }
  const afterGun = await E(() => ({ slots: window.__game.weapons.slots.slice(), ammo: window.__game.weapons.gun(window.__game.weapons.slots[1]).ammo, mag: window.__game.weapons.gun(window.__game.weapons.slots[1]).stats.magazineSize }));
  // u4, u5
  screens.push(await snap()); await clickFirst('#lv-cards .card');
  screens.push(await snap()); await clickFirst('#lv-cards .card');
  // m5: 거절
  screens.push(await snap());
  const m5cards = (await snap()).cards;
  await settle(); await p.click('#lv-decline');
  await p.waitForTimeout(320);
  const afterDecline = await E(() => window.__game.weapons.meleeId);
  // u6
  screens.push(await snap()); await clickFirst('#lv-cards .card');
  // g6: 이미 장착한 총은 제외되어야 함
  screens.push(await snap());
  const g6cards = (await snap()).cards;
  await settle(); await p.click('#lv-decline'); await p.waitForTimeout(320);
  // 해금 · 장착 구분: 마체테를 방망이로 바꾸면 마체테가 다시 보상 후보에 나타남
  const reoffer = await E((pick) => { const w = window.__game.weapons; const other = ['machete', 'bat', 'axe'].find((x) => x !== pick); w.equipMelee(other); const o = w.meleeOffers(); w.equipMelee(pick); return o; }, meleePick);
  const end = await E(() => ({ st: window.__game.state, slots: window.__game.weapons.slots.slice(), ups: window.__game.upgrades.history.length, unlocked: [...window.__game.weapons.unlockedMelee] }));
  const titles = screens.map((s) => s.title.replace(/ .*/, '') + (s.cards.length ? `(${s.cards.length})` : '')).join(' → ');
  rec('R2', '강화 · 근접 · 총기 보상 처리 (클릭 · 거절 · 중복 방지)',
    afterMelee.melee === meleePick && afterMeleeQ.q === 7 && afterMeleeQ.ups === 1 && afterGun.slots[1] === gunPick && afterGun.ammo === afterGun.mag && afterDecline === meleePick && !m5cards.includes(meleePick) && reoffer.includes(meleePick) && reoffer.length === 2 && !g6cards.includes(gunPick) && !g6cards.includes('ar12') && end.st === 'playing' && end.ups === 5 && end.slots[1] === gunPick,
    `화면 순서 ${titles} / 근접 장착 → ${afterMelee.melee} (버튼 두 번 클릭해도 1회 적용) / 총기 슬롯 2 → ${afterGun.slots.join(', ')} (새 총 탄창 가득 ${afterGun.ammo}/${afterGun.mag}) / Lv5 근접 보상 후보 ${m5cards.join(',')} (장착 중인 ${meleePick} 제외; 다른 무기로 바꾸면 후보 ${reoffer.join(',')} 로 ${meleePick} 다시 등장) → 거절 후 ${afterDecline} 유지 / Lv6 총기 후보 ${g6cards.join(',')} (장착 중인 ${gunPick} 제외) → 거절 / 강화 ${end.ups}개 적용, 상태 ${end.st}`);

  // R3: 강화 연동 — 총기 강화는 모든 총에, 근접 강화는 근접에만
  const r3 = await E(() => {
    const g = window.__game; T.fresh(); const w = g.weapons; const r = {};
    const gunDmg = () => ['ar12', 'p9', 'viper', 'bulldog', 'titan'].map((id) => +w.gun(id).stats.damage.toFixed(3));
    r.base = gunDmg(); r.meleeBase = w.meleeStats.damage;
    g.upgrades.apply('power-rounds'); r.pr = gunDmg(); r.meleeAfterPR = w.meleeStats.damage;
    g.upgrades.apply('melee-power'); r.mp = gunDmg(); r.meleeAfterMP = w.meleeStats.damage;
    g.upgrades.apply('rapid-fire'); g.upgrades.apply('rapid-fire'); r.rate = ['ar12', 'p9', 'bulldog'].map((id) => +w.gun(id).stats.fireRate.toFixed(3));
    g.upgrades.apply('extended-mag'); r.mag = ['ar12', 'p9', 'titan'].map((id) => w.gun(id).stats.magazineSize);
    g.upgrades.apply('melee-speed'); g.upgrades.apply('melee-area'); g.upgrades.apply('melee-impact');
    r.melee = [w.meleeStats.interval, w.meleeStats.range, w.meleeStats.knockback].map((v) => +v.toFixed(3));
    // 교체 후에도 중복 · 소실 없음
    w.equipGun('viper', 0); w.equipGun('ar12', 0); w.selectSlot(1, false); T.run(30); w.selectSlot(0, false); T.run(30);
    r.afterSwap = +w.gun('ar12').stats.damage.toFixed(3);
    // 숙련도 + 강화: 기본 × (1 + 0.15 + 0.05)
    w.addMastery('gun', 'ar12', 600); r.withMastery = +w.gun('ar12').stats.damage.toFixed(3);
    for (let i = 0; i < 4; i++) g.upgrades.apply('power-rounds'); r.pr5 = +w.gun('ar12').stats.damage.toFixed(3);
    g.upgrades.apply('power-rounds'); r.pr6 = g.upgrades.level('power-rounds');
    return r;
  });
  rec('R3', '강화 연동 (총기 강화 → 모든 총기, 근접 강화 → 근접만, 중복 계산 없음)',
    r3.pr.join() === r3.base.map((d) => +(d * 1.15).toFixed(3)).join() && r3.meleeAfterPR === r3.meleeBase && Math.abs(r3.meleeAfterMP - r3.meleeBase * 1.15) < 1e-9 && r3.mp.join() === r3.pr.join()
    && r3.rate.join() === '9.92,3.72,1.86' && r3.mag.join() === '36,18,120' && r3.melee.join() === '0.315,1.76,1.8' && r3.afterSwap === 28.75 && r3.withMastery === 30 && r3.pr5 === 45 && r3.pr6 === 5,
    `피해 [AR,P9,SMG,샷건,LMG] ${r3.base.join('/')} → 강화 탄환 ${r3.pr.join('/')} (나이프 ${r3.meleeBase} 그대로) / 근접 공격력 → 나이프 ${r3.meleeAfterMP.toFixed(2)}, 총기 변화 없음 / 속사 2: 연사 ${r3.rate.join('/')} / 탄창 +20%: ${r3.mag.join('/')} / 근접 간격 · 범위 · 넉백 ${r3.melee.join(' · ')} / 교체 후 AR ${r3.afterSwap} / 숙련 Lv2 + 강화 1 = 25×1.20 = ${r3.withMastery} / 강화 5 + 숙련 Lv2 = 25×(1+0.75+0.05) = ${r3.pr5} (곱셈 누적 없음)`);

  // R4: 흡혈 타격 — 근접 처치에만, 최대 체력 초과 없음
  const r4 = await E(() => {
    const g = window.__game; T.fresh(); const r = {};
    g.upgrades.apply('melee-leech'); g.upgrades.apply('melee-leech');
    g.player.health = 50; g.player.aimYaw = g.player.prevAimYaw = Math.PI; T.aim(0, -20);
    const z = T.dummy(0, 3, 10); g.melee.tryAttack(); T.run(40); r.melee = [z.alive, g.player.health];
    g.player.health = 50; const z2 = T.dummy(0, -2, 10); T.aim(0, -2); g.input.leftButton = true; T.run(2); g.input.leftButton = false; T.run(20); r.gun = [z2.alive, g.player.health];
    g.player.health = 95; g.melee.cooldown = 0; T.aim(0, -20); const z3 = T.dummy(0, 3, 10); g.melee.tryAttack(); T.run(40); r.cap = g.player.health;
    T.unaim(); return r;
  });
  rec('R4', '흡혈 타격 (근접 처치만, 최대 체력 이하)', !r4.melee[0] && r4.melee[1] === 60 && !r4.gun[0] && r4.gun[1] === 50 && r4.cap === 100,
    `흡혈 Lv2: 근접 처치 → 체력 50→${r4.melee[1]} / 총으로 처치 → ${r4.gun[1]} (회복 없음) / 체력 95 에서 근접 처치 → ${r4.cap} (최대 100)`);

  // R5: 재시작 시 초기화 (실제 게임 오버 → 버튼)
  await E(() => {
    const g = window.__game; T.fresh(); T.god(false);
    g.weapons.equipGun('titan', 0); g.weapons.equipGun('bulldog', 1); g.weapons.equipMelee('axe');
    g.weapons.addMastery('gun', 'titan', 9000); g.weapons.addMastery('melee', 'axe', 9000);
    g.upgrades.apply('power-rounds'); g.upgrades.apply('melee-power');
    g.player.health = 1; g.player.invulnerable = 0; g.zombies.spawnAt(0, 5.5); T.run(60 * 6, () => g.player.dead); T.run(100);
  });
  const goText = await E(() => document.getElementById('screen-gameover').innerText.replace(/\s+/g, ' '));
  await p.click('#btn-restart');
  const r5 = await E(() => {
    const g = window.__game; g.stop(); const w = g.weapons;
    return { slots: w.slots.join(), melee: w.meleeId, active: w.active, mast: ['titan', 'ar12'].map((id) => w.gunMastery.level(id)).concat(w.meleeMastery.level('axe')),
      ammo: [w.gun('ar12').ammo, w.gun('p9').ammo], dmg: [w.gun('ar12').stats.damage, w.gun('titan').stats.damage, w.meleeStats.damage], q: g.rewards.length,
      hud: [...document.querySelectorAll('.loadout .s-name')].map((e) => e.textContent).join(',') };
  });
  rec('R5', '재시작 시 무기 · 숙련도 · 강화 초기화', r5.slots === 'ar12,p9' && r5.melee === 'knife' && r5.active === 0 && r5.mast.join() === '1,1,1' && r5.ammo.join() === '30,15' && r5.dmg.join() === '25,15,28' && r5.q === 0 && /장착/.test(goText),
    `결과 화면 "${goText.match(/주무기[^최]*/)?.[0]?.trim()}" → 재시작: 슬롯 ${r5.slots}, 근접 ${r5.melee}, 숙련 ${r5.mast.join('/')}, 탄약 ${r5.ammo.join('/')}, 피해 AR ${r5.dmg[0]} · LMG ${r5.dmg[1]} · 나이프 ${r5.dmg[2]}, HUD [${r5.hud}]`);

  // ══ 성능 ══
  const perf = await E(() => {
    const g = window.__game; T.fresh(); g.weapons.equipGun('titan', 0); g.weapons.current.ammo = 1e6; g.weapons.current.stats = { ...g.weapons.current.stats, magazineSize: 1e6 };
    g.zombies.setDifficulty({ wave: 6, spawnInterval: 0.6, maxAlive: 40, healthMultiplier: 1.6, speedMultiplier: 1.1 }); g.zombies.spawningEnabled = true;
    T.aim(10, -10); g.input.leftButton = true;
    // 준비: 좀비 · 결정 · 근접 궤적이 한 번씩 그려져 GPU 업로드가 끝난 뒤를 기준으로
    for (let i = 0; i < 60 * 14; i++) { g.advance(1 / 60, i % 30 === 0); if (i % 50 === 0) g.melee.tryAttack(); if (i % 200 === 0) g.weapons.cycle(false); }
    g.advance(1 / 60, true);
    const mem0 = { ...g.renderer.info.memory }; let maxProj = 0; const times = [];
    for (let i = 0; i < 60 * 40; i++) { const t0 = performance.now(); g.advance(1 / 60, false); times.push(performance.now() - t0); maxProj = Math.max(maxProj, g.projectiles.activeCount); if (i % 50 === 0) g.melee.tryAttack(); if (i % 200 === 0) g.weapons.cycle(false); }
    g.input.leftButton = false; T.unaim(); T.run(60);
    g.advance(1 / 60, true); g.advance(1 / 60, true);
    times.sort((a, b) => a - b);
    return { avg: times.reduce((a, b) => a + b) / times.length, p99: times[Math.floor(times.length * 0.99)], maxProj, cap: g.projectiles.capacity, recycled: g.projectiles.stats.recycled, alive: g.zombies.aliveCount, mem0, mem1: { ...g.renderer.info.memory }, calls: g.renderer.info.render.calls, guns: g.weapons.guns.size };
  });
  rec('P', '성능 (LMG 연사 + 근접 + 교체 + 좀비 40마리 40초)', perf.avg < 4 && perf.maxProj < perf.cap && perf.mem1.geometries <= perf.mem0.geometries + 1 && perf.guns <= 5,
    `프레임당 로직 평균 ${perf.avg.toFixed(2)}ms · 99% ${perf.p99.toFixed(2)}ms (그리기 제외), 동시 투사체 최대 ${perf.maxProj} / 풀 ${perf.cap}, 좀비 ${perf.alive}, 지오메트리 ${perf.mem0.geometries}→${perf.mem1.geometries}, 총기 인스턴스 ${perf.guns}개 (교체 시 새로 만들지 않음), 드로우콜 ${perf.calls}`);

  console.log('콘솔 오류:', errs.length ? errs.join('\n') : '없음');
  require('fs').writeFileSync('verify5.json', JSON.stringify(results, null, 2));
  await b.close();
})();
