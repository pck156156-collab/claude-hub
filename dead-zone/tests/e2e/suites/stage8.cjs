// PROJECT DEAD ZONE 8단계 검증: 밸런스 · 보상 · 난이도 · 설정 · 상태 관리 · 최적화
const { chromium } = require('playwright');
const url = process.argv[2];
const results = [];
const rec = (id, name, pass, detail) => { results.push({ id, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`); };

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await p.click('#btn-start');
  const E = (fn, arg) => p.evaluate(fn, arg);
  const setup = () => E(() => {
    const g = window.__game; g.stop();
    const V = g.player.position.constructor;
    window.T = {
      V,
      run(n, fn) { for (let i = 0; i < n; i++) { g.advance(1 / 60, false); if (fn && fn(i) === true) return i; } return n; },
      fresh() { g.restart(); g.stop(); g.zombies.spawningEnabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; g.player.receiveAttack = () => false; g.combat.random = () => 0.99; },
      open(r, cx = 0, cz = 4) { for (let d = 0; d < 60; d += 1) for (let a = 0; a < 24; a++) { const x = cx + Math.sin(a / 24 * 6.283) * d, z = cz + Math.cos(a / 24 * 6.283) * d; if (Math.abs(x) < 44 && Math.abs(z) < 44 && !g.world.collision.overlapsCircle(x, z, r)) return [x, z]; } },
      tp(x, z) { g.player.teleport(new V(x, 0, z), Math.PI); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
      aim(x, z) { g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.aimPoint.set(x, 1.32, z); c.hasAim = true; if (T.move) { c.moveX = T.move[0]; c.moveZ = T.move[1]; } return c; }; },
      unaim() { delete g.controller.update; T.move = null; },
      move: null,
      // 동쪽으로 16m 가 비어 있고 양옆 2m 여유가 있는 사격장 위치
      lane() { const ray = { t: 0, x: 0, z: 0, nx: 0, nz: 0, collider: null }; const col = g.world.collision; for (let x = -40; x < 20; x += 2) for (let z = -30; z < 30; z += 2) { if (col.overlapsCircle(x, z, 2.2)) continue; let ok = true; for (const dz of [-2, 0, 2]) if (col.raycast(x, z + dz, x + 17, z + dz, 1.2, ray) || col.overlapsCircle(x + 16, z + dz, 1)) ok = false; if (ok) return [x, z]; } },
      dummy(k, x, z, hp = 1e6) { const zb = g.zombies.spawnKind(k, x, z); zb.state = 'chase'; zb.stateTime = 9; zb.stats = { ...zb.stats, moveSpeed: 0, attackRange: 0, attackType: 'none', steerRate: 0, knockbackResistance: 1 }; zb.behavior = { chase: () => true }; zb.health = hp; zb.hitShape.x = x; zb.hitShape.z = z; return zb; },
      gun(id) { const w = g.weapons; if (!w.slots.includes(id)) w.equipGun(id, w.active); w.active = w.slots.indexOf(id); w.switchTimer = 0; w.current.ammo = w.current.stats.magazineSize; },
    };
  });
  await setup();

  // ══ B1. 총기 5종 역할 (실제 사격 · 재장전 포함)
  const b1 = await E(() => {
    const g = window.__game; const out = {};
    const sc = (id, setupFn, secs, moving) => {
      T.fresh(); const o = T.lane(); T.tp(o[0], o[1]); T.gun(id);
      const targets = setupFn(o);
      const cx = targets.reduce((q, t) => q + t.position.x, 0) / targets.length, cz = targets.reduce((q, t) => q + t.position.z, 0) / targets.length;
      T.aim(cx, cz); T.move = moving ? [0, 1] : null;
      let dealt = 0; const oh = g.combat.onHit; g.combat.onHit = (r) => { dealt += r.dealt; oh(r); };
      g.input.leftButton = true;
      for (let i = 0; i < secs * 60; i++) {
        g.input.leftButton = (i % 2 === 0) || g.weapons.current.stats.auto; // 반자동은 연타
        if (moving && i % 90 === 0) T.move = [0, T.move[1] > 0 ? -1 : 1];
        g.advance(1 / 60, false);
        if (moving) T.aim(targets[0].position.x, targets[0].position.z), T.move = T.move;
      }
      g.input.leftButton = false; g.combat.onHit = oh; T.unaim();
      return Math.round(dealt / secs);
    };
    for (const id of ['p9', 'viper', 'ar12', 'bulldog', 'titan']) {
      out[id] = {
        close: sc(id, (o) => [T.dummy('tank', o[0] + 5, o[1])], 3),
        mid: sc(id, (o) => [T.dummy('walker', o[0] + 14, o[1])], 6),
        moving: sc(id, (o) => [T.dummy('walker', o[0] + 11, o[1])], 6, true),
        crowd: sc(id, (o) => [0, 1, 2, 3, 4, 5].map((i) => T.dummy('walker', o[0] + 3.5 + (i % 2) * 0.9, o[1] - 1.6 + i * 0.65)), 3),
        horde: sc(id, (o) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => T.dummy('walker', o[0] + 6 + i * 1.0, o[1] + (i % 2 ? 0.25 : -0.25))), 15),
      };
      // 정확도: 16m 표적 명중률 (6초)
      T.fresh(); const o = T.lane(); T.tp(o[0], o[1]); T.gun(id); const tg = T.dummy('walker', o[0] + 16, o[1]); T.aim(tg.position.x, tg.position.z);
      const b0 = g.shooter.bullets; let hitN = 0; const oh = g.combat.onHit; g.combat.onHit = (r) => { hitN++; oh(r); };
      for (let i = 0; i < 360; i++) { g.input.leftButton = (i % 2 === 0) || g.weapons.current.stats.auto; g.advance(1 / 60, false); }
      g.input.leftButton = false; g.combat.onHit = oh; T.unaim();
      out[id].acc = Math.round(100 * hitN / Math.max(1, g.shooter.bullets - b0));
    }
    return out;
  });
  const top = (k) => Object.entries(b1).sort((a, b) => b[1][k] - a[1][k])[0][0];
  const ok1 = top('close') === 'viper' && top('mid') === 'ar12' && top('crowd') === 'bulldog' && top('horde') === 'titan' && top('acc') === 'p9' && b1.viper.mid < b1.viper.close * 0.75 && b1.bulldog.mid < b1.bulldog.close * 0.3;
  rec('B1', '총기 5종 역할 (실측 초당 피해 · 명중률)', ok1,
    Object.entries(b1).map(([k, v]) => `${k}: 근거리 ${v.close} · 14m ${v.mid} · 이동 ${v.moving} · 근접 무리 3초 ${v.crowd} · 일렬 8마리 15초 ${v.horde} · 16m 명중률 ${v.acc}%`).join(' / ') + ` → 1위: 근거리 ${top('close')} · 14m ${top('mid')} · 근접 무리 ${top('crowd')} · 대규모 지속 ${top('horde')} · 정확도 ${top('acc')}`);

  // ══ B2. 근접 4종 역할 · 총기보다 약함
  const b2 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['knife', 'machete', 'bat', 'axe']) {
      T.fresh(); const o = T.open(6); T.tp(o[0], o[1]); g.weapons.equipMelee(id);
      const zs = [0, 1, 2, 3, 4].map((i) => T.dummy('walker', o[0] + 1.2 + (i % 2) * 0.5, o[1] - 0.9 + i * 0.45));
      T.aim(o[0] + 3, o[1]);
      let dealt = 0, hits = 0, maxHit = 0; const oh = g.combat.onHit; g.combat.onHit = (r) => { dealt += r.dealt; hits++; maxHit = Math.max(maxHit, r.dealt); oh(r); };
      let swings = 0;
      for (let i = 0; i < 600; i++) { if (g.melee.tryAttack()) swings++; g.advance(1 / 60, false); for (const z of zs) { z.position.x = z.hitShape.x; z.position.z = z.hitShape.z; } }
      g.combat.onHit = oh; T.unaim();
      const st = g.weapons.meleeStats;
      out[id] = { dps: Math.round(dealt / 10), perSec: +(swings / 10).toFixed(2), targets: +(hits / swings).toFixed(1), hit: Math.round(maxHit), kb: st.knockback, recover: +(st.duration - st.hitTime).toFixed(2) };
    }
    return out;
  });
  const ok2 = b2.knife.perSec > b2.machete.perSec && b2.knife.perSec > b2.axe.perSec && b2.bat.targets >= 3.5 && b2.bat.kb > b2.machete.kb && b2.axe.hit > b2.machete.hit && b2.axe.hit > b2.bat.hit
    && Math.max(...Object.values(b2).map((v) => v.dps / v.targets)) < b1.ar12.close;
  rec('B2', '근접 4종 역할 (5마리 앞 10초) · 단일 대상 기준 총기(AR)보다 약함', ok2,
    Object.entries(b2).map(([k, v]) => `${k}: 초당 ${v.perSec}회 · 평균 ${v.targets}마리 · 1타 ${v.hit} · 넉백 ${v.kb} · 회복 ${v.recover}초 · 무리 피해 ${v.dps}/초`).join(' / ') + ` (AR 단일 근거리 ${b1.ar12.close}/초)`);

  // ══ B3. 강화 조합 상한
  const b3 = await E(() => {
    const g = window.__game; T.fresh();
    const U = g.upgrades; const max = (id, n) => { for (let i = 0; i < n; i++) U.apply(id); };
    const before = { titan: g.weapons.gun('ar12') && null };
    max('power-rounds', 5); max('rapid-fire', 5); max('critical', 5); max('quick-reload', 5); max('extended-mag', 5); max('swift', 5); max('armor', 5); max('piercing', 3); max('melee-speed', 5); max('melee-leech', 3);
    const w = g.weapons; const res = {};
    for (const id of ['p9', 'viper', 'ar12', 'bulldog', 'titan']) {
      if (!w.slots.includes(id)) w.equipGun(id, 0);
      const st = w.gun(id).stats;
      const sus = st.damage * st.pellets * st.fireRate * (1 + w.mods.critChance) * (st.magazineSize / st.fireRate) / (st.magazineSize / st.fireRate + st.reloadTime);
      res[id] = { rate: +st.fireRate.toFixed(1), dps: Math.round(st.damage * st.pellets * st.fireRate * (1 + w.mods.critChance)), sustained: Math.round(sus) };
    }
    const m = w.mods;
    // 관통 피해 감소: 같은 탄이 두 번째 대상에게 70%
    T.tp(0, 4); w.equipGun('ar12', 0); w.active = 0; w.switchTimer = 0; w.current.ammo = 50;
    const a = T.dummy('walker', 0, 1); const b2 = T.dummy('walker', 0, -2); T.aim(0, -6); g.combat.random = () => 0.99;
    const hits = []; const oh = g.combat.onHit; g.combat.onHit = (r) => { hits.push(+r.dealt.toFixed(2)); oh(r); };
    g.input.leftButton = true; T.run(1); g.input.leftButton = false; T.run(20); g.combat.onHit = oh;
    // 흡혈 상한: 1초에 근접 처치 다수
    g.player.receiveAttack = () => false; g.player.health = 20; T.unaim();
    w.equipMelee('knife'); const hp0 = g.player.health;
    for (let i = 0; i < 60; i++) { if (i % 10 === 0) for (let k = 0; k < 3; k++) { const z = g.zombies.spawnKind('walker', g.player.position.x + 0.9, g.player.position.z - 0.4 + k * 0.4); z.state = 'chase'; z.stateTime = 9; z.health = 1; } T.aim(g.player.position.x + 3, g.player.position.z); g.melee.tryAttack(); g.advance(1 / 60, false); }
    T.unaim();
    return { guns: res, armor: +m.damageReduction.toFixed(3), speed: +(m.moveSpeed / 6.2).toFixed(2), crit: m.critChance, meleeInterval: +w.meleeStats.interval.toFixed(3), pierce: hits, healed1s: Math.round(g.player.health - hp0), lifesteal: w.meleeStats.lifesteal };
  });
  const ok3 = b3.guns.titan.rate <= 13.01 && b3.guns.viper.rate <= +(12 * 1.48).toFixed(1) && b3.armor < 0.35 && b3.speed <= 1.45 && b3.meleeInterval >= 0.35 * 0.6 - 1e-6
    && b3.pierce.length === 2 && Math.abs(b3.pierce[1] / b3.pierce[0] - 0.7) < 0.01 && b3.healed1s <= 12 + b3.lifesteal + 0.5
    && Math.max(...Object.values(b3.guns).map((v) => v.sustained)) / Math.min(...Object.values(b3.guns).map((v) => v.sustained)) < 3;
  rec('B3', '강화 최대 중첩 시 상한 (속사 · 관통 · 흡혈 · 방어 · 이동)', ok3,
    `최대 강화 후 초당 피해(치명 평균) / 재장전 포함: ${Object.entries(b3.guns).map(([k, v]) => `${k} 연사 ${v.rate} → ${v.dps}/${v.sustained}`).join(' · ')} · 관통 피해 ${b3.pierce.join(' → ')} · 방어 ${Math.round(b3.armor * 100)}% · 이동 ×${b3.speed} · 치명 ${b3.crit * 100}% · 나이프 간격 ${b3.meleeInterval}초 · 1초 근접 처치 회복 ${b3.healed1s} (상한 12/초 + 1회분)`);

  // ══ B4 · B5 · B6. 웨이브 곡선 · 특수 좀비 구성 · 생성 거리
  const b4 = await E(() => {
    const g = window.__game; T.fresh();
    const curve = []; for (const w of [1, 2, 3, 5, 8, 10, 12, 15]) { g.waves.time = (w - 1) * 60 + 1; g.waves.step(0); const d = g.zombies.difficulty; curve.push([w, d.spawnInterval, d.maxAlive, d.healthMultiplier, d.speedMultiplier]); }
    let seed = 3; g.zombies.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const mix = {};
    for (const w of [1, 3, 6, 10, 15]) { g.waves.time = (w - 1) * 60 + 1; g.waves.step(0); const c = {}; for (let i = 0; i < 2000; i++) { const s = g.zombies.pickSpawn(); const k = s.elite ? 'elite' : s.kind; c[k] = (c[k] || 0) + 1; } mix[w] = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Math.round(v / 20)])); }
    g.zombies.random = Math.random;
    // 실제 생성 루프: 웨이브 9, 40초 · 종류별 생성 거리 · 동시 상한
    const o = T.open(3); T.tp(o[0], o[1]);
    g.waves.time = 8 * 60 + 1; g.waves.step(0); g.zombies.spawningEnabled = true;
    const minDist = {}; const maxAlive = {};
    const on = g.zombies.onSpawned; g.zombies.onSpawned = (z) => { const d = Math.hypot(z.position.x - g.player.position.x, z.position.z - g.player.position.z); minDist[z.stats.kind] = Math.min(minDist[z.stats.kind] ?? 99, +d.toFixed(1)); on && on(z); };
    T.run(60 * 40, () => { for (const k of ['runner', 'spitter', 'tank', 'exploder']) maxAlive[k] = Math.max(maxAlive[k] ?? 0, g.zombies.aliveOf(k)); });
    g.zombies.onSpawned = on;
    return { curve, mix, minDist, maxAlive };
  });
  const c = Object.fromEntries(b4.curve.map((r) => [r[0], r]));
  const ok4 = c[1][2] <= 12 && c[1][1] >= 2.2 && c[3][2] > c[1][2] * 1.6 && c[10][3] <= 1.6 && c[15][2] > c[5][2] * 1.4 && c[15][1] < c[5][1] * 0.7;
  rec('B4', '웨이브 곡선 (체력보다 수 · 간격 위주)', ok4, b4.curve.map((r) => `W${r[0]} 간격 ${r[1]}s · 상한 ${r[2]} · 체력 ×${r[3]} · 속도 ×${r[4]}`).join(' / '));
  const ok6 = b4.mix[1].walker === 100 && (b4.mix[15].runner ?? 0) <= 25 && (b4.mix[10].elite ?? 0) > 0 && (b4.minDist.exploder ?? 99) >= 22.9 && (b4.maxAlive.runner ?? 0) <= 5 && (b4.maxAlive.tank ?? 0) <= 2 && (b4.maxAlive.spitter ?? 0) <= 4;
  rec('B5', '특수 좀비 구성 · 동시 상한 · 폭발 좀비 최소 생성 거리', ok6,
    `구성(%): ${Object.entries(b4.mix).map(([w, m]) => `W${w} ${Object.entries(m).map(([k, v]) => `${k}${v}`).join(' ')}`).join(' | ')} / 웨이브 9 실제 40초 최대 동시 ${JSON.stringify(b4.maxAlive)} · 종류별 최소 생성 거리 ${JSON.stringify(b4.minDist)}`);

  // ══ B6. 엘리트 보상 · 보스 보상 선택 (통합 대기열)
  const b6 = await E(async () => {
    const g = window.__game; const res = {};
    const wait = () => new Promise((r) => setTimeout(r, 30));
    // 엘리트: 체력 · 탄창 보충, 15초 안 두 번째는 경험치만
    T.fresh(); const o = T.open(8); T.tp(o[0], o[1]); g.player.health = 50; g.weapons.current.ammo = 3;
    const kill = (z) => g.combat.apply(z, { attackId: g.combat.nextAttackId(), sourceId: 'ar12', kind: 'gun', damage: 1e7, critChance: 0, critMultiplier: 2, knockback: 0, point: z.position.clone(), direction: new T.V(1, 0, 0) });
    const e1 = T.dummy('walker', o[0] + 3, o[1]); e1.stats = { ...g.zombies.statsFor('walker', true), moveSpeed: 0 };
    kill(e1); const after1 = { hp: g.player.health, ammo: g.weapons.current.ammo, n: g.eliteRewards };
    T.run(60); g.player.health = 50; g.weapons.current.ammo = 3;
    const e2 = T.dummy('walker', o[0] + 3, o[1]); e2.stats = { ...g.zombies.statsFor('walker', true), moveSpeed: 0 }; kill(e2);
    res.elite = { first: after1, second: { hp: g.player.health, ammo: g.weapons.current.ammo, n: g.eliteRewards } };
    // 보스: 기존 보상(경험치 결정 · 체력 30) + 선택 화면 1회, 레벨업과 같은 대기열
    for (const choice of ['heal', 'mastery', 'upgrade']) {
      T.fresh(); const q = T.open(10); T.tp(q[0], q[1]); g.player.health = 40;
      const bz = T.dummy('boss', q[0] + 6, q[1]); bz.stats = { ...bz.stats, kind: 'boss' };
      g.experience.collect(29); // 레벨업 직전
      const m0 = g.weapons.gunMastery.xp?.[g.weapons.slots[0]] ?? null;
      kill(bz); T.run(2);
      const first = { state: g.state, kind: g.rewards.current?.kind, title: document.querySelector('.lv-title')?.textContent, cards: document.querySelectorAll('#lv-cards .card').length, decline: !document.getElementById('lv-decline').hidden };
      const hpBefore = g.player.health;
      const queue0 = g.rewards.items.map((r) => r.kind).join(',');
      g.decideWeaponReward(choice, 'pick'); await wait();
      g.decideWeaponReward(choice, 'pick'); // 두 번 눌러도 한 번만
      const queue1 = g.rewards.items.map((r) => r.kind).join(',');
      // 남은 보상 처리
      for (let i = 0; i < 6 && g.state === 'levelup'; i++) { const k = g.rewards.current?.kind; if (k === 'upgrade') g.levelUp.select(0); else document.getElementById('lv-decline').click(); await wait(); T.run(1); }
      res[choice] = { first, queue0, queue1, hpGain: Math.round(hpBefore - 0) && Math.round(g.player.health - hpBefore), choices: g.bossChoices.join(','), end: g.state, masteryLv: g.weapons.gunMastery.level(g.weapons.slots[0]), reward: g.lastBossReward?.heal };
    }
    return res;
  });
  const ok6b = b6.elite.first.hp === 60 && b6.elite.first.ammo === 30 && b6.elite.first.n === 1 && b6.elite.second.hp === 50 && b6.elite.second.n === 1
    && ['heal', 'mastery', 'upgrade'].every((k) => b6[k].first.state === 'levelup' && b6[k].first.kind === 'boss' && b6[k].first.cards === 3 && !b6[k].first.decline && b6[k].choices === k && b6[k].end === 'playing')
    && b6.upgrade.queue1.split(',').filter((x) => x === 'upgrade').length === b6.upgrade.queue0.split(',').filter((x) => x === 'upgrade').length + 1
    && b6.mastery.masteryLv >= 2;
  rec('B6', '엘리트 추가 보상(쿨다운) · 보스 선택 보상 3종 (통합 대기열 · 중복 지급 없음)', ok6b,
    `엘리트 1: 체력 50→${b6.elite.first.hp}, 탄창 3→${b6.elite.first.ammo} / 15초 안 엘리트 2: 체력 ${b6.elite.second.hp}, 보상 횟수 ${b6.elite.second.n} / 보스: 대기열 ${b6.heal.queue0} → 첫 화면 ${b6.heal.first.kind} (카드 ${b6.heal.first.cards}, 거절 버튼 ${b6.heal.first.decline}) · 회복 선택 +${b6.heal.hpGain} · 숙련도 선택 후 Lv ${b6.mastery.masteryLv} · 추가 강화 선택 시 대기열 ${b6.upgrade.queue0} → ${b6.upgrade.queue1} · 두 번 눌러도 기록 ${b6.heal.choices}/${b6.mastery.choices}/${b6.upgrade.choices}`);

  // ══ B7. 상태 충돌: 보상 화면 중 ESC · 포커스 잃음 · 사망 시 남은 보상 없음
  const b7 = await E(async () => {
    const g = window.__game; T.fresh(); const o = T.open(6); T.tp(o[0], o[1]);
    g.experience.collect(30 + 45 + 65); T.run(2); // 레벨 4: 보상 여러 개
    const q = g.rewards.items.map((r) => r.kind).join(',');
    const screens = [...document.querySelectorAll('.screen')].filter((s) => !s.hidden).map((s) => s.id);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    window.dispatchEvent(new Event('blur'));
    const afterEsc = g.state;
    // 보상 대기 중 사망 → 남은 보상 화면 없이 게임 오버
    g.player.receiveAttack = g.player.constructor.prototype.receiveAttack.bind(g.player);
    g.rewards.clear(); g.levelUp.hide(); g.state = 'playing';
    g.experience.collect(1000); g.rewards.addBoss(5);
    g.player.health = 1; g.player.invulnerable = 0;
    g.player.receiveAttack({ damage: 50, point: g.player.position.clone(), direction: new T.V(1, 0, 0), sourceId: 'test' });
    for (let i = 0; i < 120; i++) g.advance(1 / 60, false);
    await new Promise((r) => setTimeout(r, 50));
    return { queue: q, screens, afterEsc, deadState: g.state, levelupVisible: !document.getElementById('screen-levelup').hidden, rewardsLeft: g.rewards.length };
  });
  const ok7 = b7.screens.length === 1 && b7.screens[0] === 'screen-levelup' && b7.afterEsc === 'levelup' && b7.deadState === 'gameover' && !b7.levelupVisible;
  rec('B7', '상태 충돌 없음 (보상 화면 1개 · ESC/포커스 · 사망 시 보상 화면 없음)', ok7,
    `레벨 4 동시 보상 대기열 [${b7.queue}] → 보이는 화면 ${b7.screens.join(',')} · 보상 중 ESC/포커스 잃음 → ${b7.afterEsc} · 보상 대기 중 사망 → ${b7.deadState}, 보상 화면 표시 ${b7.levelupVisible}`);

  // ══ B8. 난이도 적용 (적 · 생성만, 무기 동일)
  await setup();
  const b8 = await E(() => {
    const g = window.__game; const res = {};
    for (const d of ['easy', 'normal', 'hard']) {
      g.settings.difficulty = d; T.fresh();
      g.waves.time = 5 * 60 + 1; g.waves.step(0);
      const z = g.zombies;
      let seed = 5; z.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      let special = 0; for (let i = 0; i < 2000; i++) if (z.pickSpawn().kind !== 'walker') special++;
      z.random = Math.random;
      const g1 = g.weapons.gun('ar12').stats;
      res[d] = { walkerDmg: z.statsFor('walker').attackDamage, exploder: z.statsFor('exploder').explode.damage, interval: +z.effectiveInterval.toFixed(3), maxAlive: z.effectiveMaxAlive, special: Math.round(special / 20), hp: z.statsFor('walker').maxHealth, ar: [g1.damage, g1.fireRate, g1.magazineSize].join('/'), playerSpeed: g.player.moveSpeed, records: g.records.combo };
    }
    g.settings.difficulty = 'normal'; T.fresh();
    return res;
  });
  const ok8 = b8.easy.walkerDmg < b8.normal.walkerDmg && b8.hard.walkerDmg > b8.normal.walkerDmg && b8.easy.interval > b8.normal.interval && b8.hard.interval < b8.normal.interval
    && b8.easy.maxAlive < b8.normal.maxAlive && b8.hard.special > b8.normal.special && b8.easy.special < b8.normal.special
    && b8.easy.ar === b8.normal.ar && b8.hard.ar === b8.normal.ar && b8.easy.hp === b8.hard.hp && b8.easy.playerSpeed === b8.hard.playerSpeed && b8.easy.records !== b8.normal.records;
  rec('B8', '난이도 쉬움 · 보통 · 어려움 (적 피해 · 생성 · 특수 비율만 변경)', ok8,
    Object.entries(b8).map(([k, v]) => `${k}: 워커 피해 ${v.walkerDmg} · 폭발 ${v.exploder} · W6 간격 ${v.interval}s · 상한 ${v.maxAlive} · 특수 ${v.special}% · 워커 체력 ${v.hp} · AR ${v.ar} · 이동 ${v.playerSpeed}`).join(' / '));

  // ══ B9. 설정 저장 (UI 조작 → localStorage → 새로고침 후 복원) · 저장 실패 시 정상 실행
  await E(() => { const g = window.__game; g.restart(); g.stop(); g.goToMenu(); g.stop(); });
  await p.evaluate(() => {
    document.querySelector('#screen-start [data-difficulty="hard"]').click();
    const sh = document.querySelector('[data-shake]'); sh.value = '25'; sh.dispatchEvent(new Event('input'));
    const dn = document.querySelector('[data-dmgnum]'); dn.checked = false; dn.dispatchEvent(new Event('change'));
    const mv = document.querySelector('[data-vol="music"]'); mv.value = '30'; mv.dispatchEvent(new Event('input'));
    document.querySelector('.quality-group [data-quality="low"]').click();
  });
  const saved = await E(() => ({ s: localStorage.getItem('project-dead-zone.settings'), a: localStorage.getItem('project-dead-zone.audio'), q: localStorage.getItem('project-dead-zone.quality') }));
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__game);
  const restored = await E(() => { const g = window.__game; return { d: g.settings.difficulty, shake: g.settings.shake, cam: g.gameCamera.shakeScale, dn: g.settings.damageNumbers, music: g.audio.settings.music, q: g.quality, btn: document.querySelector('#screen-start [data-difficulty="hard"]').getAttribute('aria-pressed'), slider: document.querySelector('[data-shake]').value }; });
  // 저장소 오류 환경
  await p.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('quota'); }; Storage.prototype.getItem = () => { throw new Error('denied'); }; });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await p.click('#btn-start');
  const broken = await E(() => { const g = window.__game; g.stop(); for (let i = 0; i < 60; i++) g.advance(1 / 60, false); document.querySelector('[data-shake]').dispatchEvent(new Event('input')); g.setQuality('high'); g.restart(); g.stop(); g.advance(1 / 60, false); return { state: g.state, d: g.settings.difficulty, time: +g.waves.time.toFixed(2) }; });
  const ok9 = saved.s && JSON.parse(saved.s).difficulty === 'hard' && JSON.parse(saved.s).shake === 0.25 && JSON.parse(saved.s).damageNumbers === false && JSON.parse(saved.a).music === 0.3 && saved.q === 'low'
    && restored.d === 'hard' && restored.shake === 0.25 && restored.cam === 0.25 && restored.dn === false && restored.music === 0.3 && restored.q === 'low' && restored.btn === 'true' && restored.slider === '25'
    && broken.state === 'playing' && broken.d === 'normal';
  rec('B9', '설정 저장 · 새로고침 후 복원 · 저장소 오류 시에도 실행', ok9, `저장 ${saved.s} · 소리 ${saved.a} · 품질 ${saved.q} → 새로고침 후 ${JSON.stringify(restored)} / 저장소 읽기·쓰기 오류 환경: 상태 ${broken.state}, 난이도 기본값 ${broken.d}`);
  // 이후 테스트는 정상 저장소로
  const p2 = await ctx.newPage();
  p2.on('pageerror', (e) => errs.push('pageerror2: ' + e.message));
  await p2.goto(url, { waitUntil: 'domcontentloaded' });
  await p2.waitForFunction(() => window.__game);
  await p2.evaluate(() => localStorage.clear());
  await p2.click('#btn-start');
  const E2 = (fn, arg) => p2.evaluate(fn, arg);
  await E2(() => {
    const g = window.__game; g.stop(); const V = g.player.position.constructor;
    window.T = {
      V, run(n) { for (let i = 0; i < n; i++) g.advance(1 / 60, false); },
      fresh() { g.restart(); g.stop(); g.zombies.spawningEnabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; g.player.receiveAttack = () => false; },
      tp(x, z) { g.player.teleport(new V(x, 0, z), Math.PI); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
    };
  });

  // ══ B10. 위험 표시 (화면 밖 보스 · 엘리트 화살표 · 독 투사체 접근 · 목표 패널)
  const b10 = await E2(() => {
    const g = window.__game; T.fresh(); T.tp(0, 4);
    const bz = g.zombies.spawnKind('boss', 0, 34); bz.state = 'chase'; bz.stateTime = 9;
    const el = g.zombies.spawnKind('walker', -30, 4, { elite: true }); el.state = 'chase'; el.stateTime = 9;
    g.advance(1 / 60, true);
    const arrows = [...document.querySelectorAll('.threat')].filter((e) => e.style.display !== 'none').map((e) => e.className.replace('threat ', ''));
    g.enemyShots.fire(6, 1.2, 4, -1, 0, 11, 0.28, 12, 14, 't'); g.advance(1 / 60, true); const incoming = g.enemyShots.incoming;
    g.enemyShots.clear(); g.enemyShots.fire(6, 1.2, 4, 0, 1, 11, 0.28, 12, 14, 't'); g.advance(1 / 60, true); const away = g.enemyShots.incoming;
    const obj = { next: document.getElementById('obj-next').textContent, boss: document.getElementById('obj-boss').textContent, best: document.getElementById('obj-best').textContent, goal: document.getElementById('obj-goal').textContent };
    return { arrows, incoming, away, obj };
  });
  const ok10 = b10.arrows.includes('boss') && b10.arrows.includes('elite') && b10.incoming === 1 && b10.away === 0 && b10.obj.boss.includes('보스') && /\d\d:\d\d/.test(b10.obj.next);
  rec('B10', '위험 · 목표 표시 (화면 밖 화살표 · 독 투사체 접근 경고 · 생존 목표 패널)', ok10, `화면 밖 화살표 [${b10.arrows.join(',')}] · 플레이어를 향한 독 투사체 경고 ${b10.incoming} / 빗나가는 투사체 ${b10.away} · 목표 패널: 다음 웨이브 ${b10.obj.next} · 보스 "${b10.obj.boss}" · 최고 ${b10.obj.best} · "${b10.obj.goal}"`);

  // ══ B11. 성능: 좀비 55 + 보스 + 샷건 · LMG 번갈아 연사
  const b11 = await E2(() => {
    const g = window.__game; T.fresh(); T.tp(0, 4); g.setQuality('high');
    const ks = ['walker', 'runner', 'spitter', 'tank', 'exploder'];
    let n = 0;
    for (let i = 0; i < 70 && n < 55; i++) { const a = i / 70 * 6.283, d = 9 + (i % 5) * 3.5; const x = Math.sin(a) * d, z = 4 + Math.cos(a) * d; if (g.world.collision.overlapsCircle(x, z, 0.9)) continue; const zz = g.zombies.spawnKind(ks[i % 5], x, z, { elite: i % 13 === 0 }); zz.state = 'chase'; zz.stateTime = 9; zz.health *= 6; n++; }
    const bz = g.zombies.spawnKind('boss', 0, 22); bz.health = 1e6;
    const w = g.weapons; w.equipGun('bulldog', 0); w.equipGun('titan', 1);
    g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.aimPoint.set(Math.sin(g.time) * 8, 1.3, 4 + Math.cos(g.time) * 8); c.hasAim = true; return c; };
    const times = []; let pairsMax = 0;
    for (let i = 0; i < 1800; i++) {
      if (i % 240 === 0) w.selectSlot((i / 240) % 2, false);
      w.current.ammo = Math.max(w.current.ammo, 2); g.input.leftButton = true;
      const t0 = performance.now(); g.advance(1 / 60, i % 6 === 0); times.push(performance.now() - t0);
      pairsMax = Math.max(pairsMax, g.zombies.separationPairs);
    }
    g.input.leftButton = false; delete g.controller.update;
    times.sort((a, b) => a - b);
    const alive = g.zombies.aliveCount;
    return { n: n + 1, alive, p50: +times[900].toFixed(2), p95: +times[1710].toFixed(2), ai: +g.zombies.aiMs.toFixed(3), pairs: pairsMax, allPairs: (n + 1) * n, particles: g.effects.particleCount, proj: g.projectiles.capacity, shots: g.projectiles.stats.spawned };
  });
  rec('B11', '성능: 좀비 55 + 보스 + 샷건 · LMG 번갈아 30초 (높음)', b11.p50 < 16 && b11.pairs < b11.allPairs, `적 ${b11.n} · 로직+UI 스텝 중앙값 ${b11.p50}ms / 95% ${b11.p95}ms (6프레임마다 실제 렌더, 소프트웨어 GPU) · AI ${b11.ai}ms/스텝 · 분리 검사 최대 ${b11.pairs}쌍 (전체 쌍 방식이면 ${b11.allPairs}쌍, 2회 반복 기준) · 탄 ${b11.shots}발 (풀 ${b11.proj}) · 파티클 ${b11.particles}`);

  // ══ B12. 재시작 초기화
  const b12 = await E2(() => {
    const g = window.__game; T.fresh(); T.tp(0, 4);
    g.bossChoices.push('heal'); g.eliteRewards = 3; g.rewards.addBoss(3); g.experience.collect(200);
    g.zombies.spawnKind('boss', 0, 20); T.run(30); g.advance(1 / 60, true);
    g.restart(); g.stop(); g.advance(1 / 60, true);
    return { rewards: g.rewards.length, boss: g.bossChoices.length, elite: g.eliteRewards, lv: g.experience.levels.level, z: g.zombies.zombies.length, threats: g.threats.shown, state: g.state, wave: g.waves.wave, mode: g.zombies.mode.label, hud: document.getElementById('boss-hud').hidden };
  });
  rec('B12', '재시작 시 보상 대기열 · 보상 기록 · 적 · 표시 초기화', b12.rewards === 0 && b12.boss === 0 && b12.elite === 0 && b12.lv === 1 && b12.z === 0 && b12.threats === 0 && b12.state === 'playing' && b12.wave === 1 && b12.hud, JSON.stringify(b12));

  // ══ B13. 이동 · 조준 · 사격 · 근접 · 교체 기본 동작
  const b13 = await E2(() => {
    const g = window.__game; T.fresh(); T.tp(0, 4);
    const k = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
    const p0 = g.player.position.clone(); k('KeyD', true); T.run(60); k('KeyD', false); T.run(10);
    const moved = +g.player.position.distanceTo(p0).toFixed(2);
    const sp = g.player.speed;
    g.input.mouseNdc.x = 0.4; g.input.mouseNdc.y = 0.1; g.input.mouseInside = true; T.run(3);
    const aim = g.controller.update(g.gameCamera.camera).aimPoint.clone();
    const yawWant = Math.atan2(aim.x - g.player.position.x, aim.z - g.player.position.z);
    const yawErr = Math.abs(Math.atan2(Math.sin(yawWant - g.player.aimYaw), Math.cos(yawWant - g.player.aimYaw)));
    const s0 = g.weapons.current.shotsFired; g.input.leftButton = true; T.run(1);
    const pr = g.projectiles.pool.find((q) => q.active); const want = Math.atan2(aim.x - pr.pos.x, aim.z - pr.pos.z); const got = Math.atan2(pr.dir.x, pr.dir.z);
    const bulletErr = Math.abs(Math.atan2(Math.sin(want - got), Math.cos(want - got))) * 180 / Math.PI; T.run(29); g.input.leftButton = false;
    const shots = g.weapons.current.shotsFired - s0;
    k('Digit2', true); k('Digit2', false); T.run(30); const slot = g.weapons.active;
    k('KeyF', true); k('KeyF', false); const swing = g.melee.busy; T.run(60);
    k('KeyR', true); k('KeyR', false); k('Digit1', true); k('Digit1', false); T.run(40); g.weapons.current.ammo = 3; k('KeyR', true); k('KeyR', false); T.run(2); const reloading = g.weapons.current.reloading;
    return { moved, yawErr: +(yawErr * 180 / Math.PI).toFixed(2), bulletErr: +bulletErr.toFixed(2), spread: g.weapons.gun('ar12').stats.spreadDeg + g.weapons.gun('ar12').stats.moveSpreadDeg, shots, slot, swing, reloading };
  });
  rec('B13', '이동 · 조준 · 사격 · 교체 · 근접 · 재장전 기본 조작', b13.moved > 5 && b13.moved < 7 && b13.bulletErr <= b13.spread + 0.05 && b13.shots >= 3 && b13.slot === 1 && b13.swing && b13.reloading,
    `D 1초 이동 ${b13.moved}m (속도 6.2) · 첫 탄 방향과 (총구→마우스 지점) 차이 ${b13.bulletErr}° (무기 퍼짐 ±${b13.spread}° 이내, 캐릭터 몸 방향은 총구 위치 보정으로 ${b13.yawErr}° 다름) · 0.5초 사격 ${b13.shots}발 · 2 키 → 슬롯 ${b13.slot + 1} · F 근접 ${b13.swing} · R 재장전 ${b13.reloading}`);

  console.log(`콘솔 오류: ${errs.filter((e) => !e.includes('quota') && !e.includes('denied')).length ? errs.join(' | ') : '없음'}`);
  console.log(`합계: ${results.filter((r) => r.pass).length}/${results.length} 통과`);
  await b.close();
})();
