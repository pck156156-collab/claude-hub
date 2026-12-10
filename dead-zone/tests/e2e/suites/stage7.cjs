// PROJECT DEAD ZONE 7단계 검증: 타격감 · 사운드 · 애니메이션 · 환경 · UI · 품질 옵션
const { chromium } = require('playwright');
const url = process.argv[2];
const results = [];
const rec = (id, name, pass, detail) => { results.push({ id, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`); };

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  const E = (fn, arg) => p.evaluate(fn, arg);

  // ── 0. 브라우저 오디오 정책: 시작 버튼 전에는 AudioContext 없음
  const pre = await E(() => ({ ctx: !!window.__game.audio.ctx }));
  await p.click('#btn-start');
  await p.waitForTimeout(300);
  const post = await E(() => ({ ctx: !!window.__game.audio.ctx, state: window.__game.audio.ctx?.state }));
  rec('A0', '오디오: 사용자 입력 전 자동 재생 없음 · 시작 버튼 후 활성화', !pre.ctx && post.ctx && post.state === 'running', `시작 전 AudioContext ${pre.ctx ? '있음' : '없음'} → 시작 버튼 후 ${post.state}`);

  await E(() => {
    const g = window.__game; g.stop();
    const V = g.player.position.constructor;
    window.T = {
      V,
      run(n, fn) { for (let i = 0; i < n; i++) { g.advance(1 / 60, false); if (fn && fn(i) === true) return i; } return n; },
      fresh() { g.restart(); g.stop(); g.damageNumbers.stats = { added: 0, merged: 0, recycled: 0 }; g.audio.lastPlay.clear(); g.audio.voices.length = 0; g.zombies.spawningEnabled = false; g.levelUp.feedbackMs = 0; g.levelUp.armDelayMs = 0; g.player.receiveAttack = () => false; g.combat.random = () => 0.99; },
      tp(x, z) { g.player.teleport(new V(x, 0, z), Math.PI); g.gameCamera.snap(g.player.position); g.advance(1 / 60, false); },
      aim(x, z) { g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.aimPoint.set(x, 1.32, z); c.hasAim = true; return c; }; },
      unaim() { delete g.controller.update; },
      dummy(k, x, z, hp = 1e5) { const zb = g.zombies.spawnKind(k, x, z); zb.state = 'chase'; zb.stateTime = 9; zb.stats = { ...zb.stats, moveSpeed: 0, attackRange: 0, attackType: 'none', steerRate: 0 }; zb.behavior = { chase: () => true }; zb.health = hp; zb.hitShape.x = x; zb.hitShape.z = z; return zb; },
      gun(id) { const w = g.weapons; if (!w.slots.includes(id)) w.equipGun(id, 0); w.active = w.slots.indexOf(id); w.switchTimer = 0; w.current.ammo = 999; },
      spy(obj, name, list) { const f = obj[name].bind(obj); obj[name] = (...a) => { list.push(a); return f(...a); }; return () => { obj[name] = f; }; },
    };
  });

  // ══ 1. 총기별 소리 · 반동 · 화염 · 화면 충격 구분
  const s1 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['p9', 'viper', 'ar12', 'bulldog', 'titan']) {
      T.fresh(); T.tp(0, 4); T.gun(id); T.aim(0, -10);
      const flashes = []; const un = T.spy(g.effects, 'muzzleFlash', flashes);
      const before = g.audio.stats.played[`gun:${id}`] ?? 0;
      g.input.leftButton = true; T.run(1); g.input.leftButton = false;
      const peak = g.model.recoil; const kick = g.gameCamera.kickOffset.length();
      T.run(6); const after6 = g.model.recoil;
      un();
      out[id] = { sound: (g.audio.stats.played[`gun:${id}`] ?? 0) - before, recoilPeak: +peak.toFixed(3), recover6: +(after6 / peak).toFixed(2), flashScale: flashes[0]?.[3], flashTime: flashes[0]?.[5], camKick: +kick.toFixed(3) };
    }
    return out;
  });
  const vals = (k) => Object.values(s1).map((v) => v[k]);
  const distinct = (k) => new Set(vals(k)).size;
  const ok1 = Object.values(s1).every((v) => v.sound === 1) && distinct('recoilPeak') >= 4 && distinct('flashTime') === 5 && distinct('camKick') >= 4
    && s1.bulldog.recoilPeak > s1.ar12.recoilPeak && s1.bulldog.recover6 > s1.viper.recover6 && Math.max(...vals('camKick')) <= 0.15;
  rec('A1', '총기 5종 사운드 · 반동 · 화염 · 화면 충격 구분', ok1, Object.entries(s1).map(([k, v]) => `${k}: 소리 ${v.sound} · 반동 ${v.recoilPeak}(6프레임 후 ${Math.round(v.recover6 * 100)}%) · 화염 ×${v.flashScale}/${v.flashTime}초 · 화면 ${v.camKick}`).join(' / '));

  // ══ 2. 총구 화염 = 실제 발사 시점, 화면 흔들림이 조준에 영향 없음
  const s2 = await E(() => {
    const g = window.__game; T.fresh(); T.tp(0, 4); T.gun('titan'); T.aim(0, -10);
    const flashes = []; const un = T.spy(g.effects, 'muzzleFlash', flashes);
    let mismatch = 0, frames = 0;
    g.input.leftButton = true;
    T.run(120, () => { frames++; const shots = g.weapons.current.shotsFired; if (flashes.length !== shots) mismatch++; });
    g.input.leftButton = false; un();
    const shots = g.weapons.current.shotsFired;
    // 흔들림 중에도 마우스 → 조준 지점이 그대로인지 (실제 마우스 좌표 경로)
    T.unaim();
    g.input.mouseNdc.x = 0.3; g.input.mouseNdc.y = -0.2; g.input.mouseInside = true;
    const a0 = g.controller.update(g.gameCamera.camera).aimPoint.clone();
    g.gameCamera.shake(0.5); g.gameCamera.kick(1, 0, 0.15);
    g.advance(1 / 60, true); // 그리기 포함 (흔들림 적용 → 복원)
    const a1 = g.controller.update(g.gameCamera.camera).aimPoint.clone();
    // 탄 방향과 조준 방향
    return { shots, flashes: flashes.length, mismatch, aimShift: +a0.distanceTo(a1).toFixed(4), playerMoved: 0 };
  });
  rec('A2', '총구 화염 · 발사 시점 일치 · 화면 흔들림이 조준을 바꾸지 않음', s2.shots > 10 && s2.flashes === s2.shots && s2.mismatch === 0 && s2.aimShift < 0.05,
    `LMG 2초: 발사 ${s2.shots}회 = 화염 ${s2.flashes}회, 어긋난 프레임 ${s2.mismatch} · 최대 흔들림 중 같은 마우스 위치의 조준 지점 변화 ${s2.aimShift}m (카메라 이동과 같은 프레임 비교)`);

  // ══ 3. 명중 효과 = 실제 피해 판정 (헛맞음 시 피격 효과 없음 · 장애물 효과)
  const s3 = await E(() => {
    const g = window.__game; const res = {};
    // a) 빈 곳 사격: 피격 효과 0, 장애물/바닥 효과만
    T.fresh(); T.tp(0, 4); T.gun('ar12'); T.aim(-30, 4);
    const flesh = []; const surf = []; const u1 = T.spy(g.effects, 'impactFlesh', flesh); const u2 = T.spy(g.effects, 'impactSurface', surf);
    g.input.leftButton = true; T.run(60); g.input.leftButton = false; T.run(60);
    res.miss = { flesh: flesh.length, surface: surf.length, numbers: g.damageNumbers.stats.added };
    u1(); u2();
    // b) 표적 사격: 피격 효과 수 = 피해 판정 수, 숫자 표시
    for (const id of ['ar12', 'bulldog']) {
      T.fresh(); T.tp(0, 4); T.gun(id);
      const zb = T.dummy(id === 'bulldog' ? 'tank' : 'walker', 0, id === 'bulldog' ? 2.3 : -1); T.aim(0, -1);
      const fl = []; const hits = []; const u3 = T.spy(g.effects, 'impactFlesh', fl);
      const oh = g.combat.onHit; g.combat.onHit = (r) => { hits.push(r.dealt); oh(r); };
      g.input.leftButton = true; T.run(id === 'bulldog' ? 2 : 40); g.input.leftButton = false; T.run(30);
      g.combat.onHit = oh; u3();
      res[id] = { hits: hits.length, flesh: fl.length, added: g.damageNumbers.stats.added, merged: g.damageNumbers.stats.merged, dealt: Math.round(hits.reduce((a, b) => a + b, 0)) };
    }
    // c) 치명타: 노란 숫자 · 치명타 효과
    T.fresh(); T.tp(0, 4); T.gun('p9'); const zc = T.dummy('walker', 0, -1); T.aim(0, -1); g.combat.random = () => 0;
    g.weapons.mods.critChance = 1;
    const crits = []; const u4 = T.spy(g.effects, 'critSpark', crits);
    g.input.leftButton = true; T.run(2); g.input.leftButton = false; T.run(10); u4();
    res.crit = { crits: crits.length, cls: [...document.querySelectorAll('.dmg.crit')].filter((e) => e.style.display !== 'none').length };
    // d) 관통: 같은 탄이 두 마리 연속 명중 → 효과 2회
    T.fresh(); T.tp(0, 4); T.gun('ar12'); { const st = { ...g.weapons.current.stats, pierce: 2 }; g.weapons.current.stats = st; g.weapons.current.shot.stats = st; }
    T.dummy('walker', 0, 0); T.dummy('walker', 0, -3); T.aim(0, -6);
    const pf = []; const u5 = T.spy(g.effects, 'impactFlesh', pf);
    g.input.leftButton = true; T.run(1); g.input.leftButton = false; T.run(30); u5();
    res.pierce = pf.length;
    return res;
  });
  const ok3 = s3.miss.flesh === 0 && s3.miss.surface > 0 && s3.miss.numbers === 0 && s3.ar12.hits > 3 && s3.ar12.flesh === s3.ar12.hits && s3.ar12.added === s3.ar12.hits
    && s3.bulldog.hits === 8 && s3.bulldog.flesh === 8 && s3.bulldog.added === 1 && s3.bulldog.merged === 7 && s3.crit.crits >= 1 && s3.crit.cls >= 1 && s3.pierce === 2;
  rec('A3', '명중 효과 · 데미지 숫자 = 실제 피해 판정', ok3,
    `빈 곳 1초 사격: 피격 효과 ${s3.miss.flesh} · 장애물 효과 ${s3.miss.surface} · 숫자 ${s3.miss.numbers} / AR 명중 ${s3.ar12.hits}회 = 효과 ${s3.ar12.flesh} = 숫자 ${s3.ar12.added} / 샷건 산탄 ${s3.bulldog.hits}발 명중 = 효과 ${s3.bulldog.flesh}, 숫자 ${s3.bulldog.added}개(합침 ${s3.bulldog.merged}, 합계 ${s3.bulldog.dealt}) / 치명타 효과 ${s3.crit.crits} · 노란 숫자 ${s3.crit.cls} / 관통 2마리 효과 ${s3.pierce}`);

  // ══ 4. 근접: 애니메이션 타격 순간 = 판정 순간, 수치 유지
  const s4 = await E(() => {
    const g = window.__game; const out = {};
    for (const id of ['knife', 'machete', 'bat', 'axe']) {
      T.fresh(); T.tp(0, 4); g.weapons.equipMelee(id);
      const zb = T.dummy('walker', 0, 3); T.aim(0, 0); T.run(2);
      const h0 = zb.health; let hitStep = -1, step = 0, after = 0;
      const sounds0 = g.audio.stats.played.meleeHit ?? 0;
      g.melee.tryAttack();
      T.run(80, () => { step++; if (hitStep < 0 && zb.health < h0) hitStep = step; else if (hitStep > 0 && zb.health < h0 && step > hitStep && g.melee.progress < 0) after++; });
      const st = g.weapons.meleeStats;
      out[id] = { hitStep, expect: Math.ceil(st.hitTime * 60), frac: +(st.hitTime / st.duration).toFixed(2), late: after, dmg: Math.round(h0 - zb.health), interval: st.interval, range: st.range, arc: st.arcDeg, sound: (g.audio.stats.played.meleeHit ?? 0) - sounds0, kick: +zb.hitKick.toFixed(2) };
    }
    return out;
  });
  const ok4 = Object.values(s4).every((v) => Math.abs(v.hitStep - v.expect) <= 1 && v.sound === 1)
    && s4.knife.dmg === 28 && s4.machete.dmg === 45 && s4.bat.dmg === 35 && s4.axe.dmg === 85
    && s4.knife.interval === 0.35 && s4.axe.interval === 1.1 && s4.bat.range === 2.4 && s4.machete.arc === 110;
  rec('A4', '근접 4종: 타격 순간(애니메이션 비율) = 피해 판정 프레임 · 능력치 유지', ok4,
    Object.entries(s4).map(([k, v]) => `${k}: 피해 프레임 ${v.hitStep} (예상 ${v.expect}, 동작의 ${Math.round(v.frac * 100)}% 지점) · 피해 ${v.dmg} · 간격 ${v.interval} · 사거리 ${v.range} · ${v.arc}° · 타격음 ${v.sound}`).join(' / '));

  // ══ 5. 좀비 종류별 이동 애니메이션 구분 (다리 흔들림 폭 · 주기)
  const s5 = await E(() => {
    const g = window.__game; const out = {};
    for (const k of ['walker', 'runner', 'tank', 'exploder', 'spitter', 'boss']) {
      T.fresh(); T.tp(0, 4);
      const zb = g.zombies.spawnKind(k, 0, -4); zb.state = 'chase'; zb.stateTime = 9;
      const r = g.zombieRenderer.rig; let mn = 9, mx = -9, crossings = 0, prev = 0, lean = 0;
      for (let i = 0; i < 120; i++) {
        zb.position.set(0, 0, -4); zb.prevPosition.set(0, 0, -4); zb.moveSpeed = zb.stats.moveSpeed; zb.state = 'chase';
        g.zombieRenderer.update(1 / 60, g.zombies.zombies, 1, g.gameCamera.camera);
        const v = r.thighL.rotation.x; mn = Math.min(mn, v); mx = Math.max(mx, v);
        if (i > 30 && Math.sign(v + 0.05) !== Math.sign(prev + 0.05)) crossings++;
        prev = v; lean = r.spine.rotation.x;
      }
      out[k] = { swing: +(mx - mn).toFixed(2), steps: crossings, lean: +lean.toFixed(2) };
    }
    return out;
  });
  const ok5 = new Set(Object.values(s5).map((v) => v.swing)).size >= 4 && s5.runner.steps > s5.walker.steps && s5.tank.steps < s5.walker.steps && s5.runner.swing > s5.tank.swing;
  rec('A5', '좀비 종류별 이동 애니메이션 구분 (같은 시간 · 실제 이동 속도)', ok5, Object.entries(s5).map(([k, v]) => `${k}: 다리 흔들림 ${v.swing}rad · 1.5초 걸음 전환 ${v.steps}회 · 상체 숙임 ${v.lean}`).join(' / '));

  // ══ 6. 보스: 준비 동작(예고) 끝 = 피해 순간 + 소리
  const s6 = await E(() => {
    const g = window.__game; const res = {};
    const findOpen = (r) => { for (let d = 0; d < 50; d += 2) for (let a = 0; a < 16; a++) { const x = Math.sin(a / 16 * 6.283) * d, z = 4 + Math.cos(a / 16 * 6.283) * d; if (!g.world.collision.overlapsCircle(x, z, r)) return [x, z]; } };
    for (const pat of ['melee', 'slam']) {
      T.fresh(); const o = findOpen(9); T.tp(o[0], o[1]);
      const log = []; g.player.receiveAttack = (h) => { log.push(g.time); return true; };
      g.audio.lastPlay.clear(); g.audio.voices.length = 0;
      const bz = g.zombies.spawnKind('boss', o[0] + (pat === 'melee' ? 2.6 : 3.5), o[1]); bz.state = 'chase'; bz.stateTime = 9;
      bz.cdA = pat === 'melee' ? 0 : 99; bz.cdB = 99; bz.cdC = pat === 'slam' ? 0 : 99;
      const startSounds = { ...g.audio.stats.played };
      let lastWarn = -1, prog = 0;
      T.run(60 * 3, () => { const d = g.telegraphs.drawn[0]; if (d && d.mode === 'warn') { lastWarn = g.time; prog = d.progress; } return log.length > 0; });
      res[pat] = { hitAt: +(log[0] ?? -1).toFixed(3), lastWarn: +lastWarn.toFixed(3), prog: +prog.toFixed(2), gap: +((log[0] ?? 0) - lastWarn).toFixed(3), sound: Object.keys(g.audio.stats.played).filter((k) => (g.audio.stats.played[k] ?? 0) > (startSounds[k] ?? 0)) };
    }
    return res;
  });
  const ok6 = ['melee', 'slam'].every((k) => s6[k].hitAt > 0 && s6[k].gap >= 0 && s6[k].gap <= 0.02 && s6[k].prog >= 0.97) && s6.slam.sound.includes('thud');
  rec('A6', '보스 공격: 예고 표시가 가득 찬 직후 피해 · 강타음', ok6, `근접: 마지막 예고 진행 ${s6.melee.prog} → 피해까지 ${s6.melee.gap}초 (소리 ${s6.melee.sound.join(',')}) / 지면 강타: 진행 ${s6.slam.prog} → ${s6.slam.gap}초 (소리 ${s6.slam.sound.join(',')})`);

  // ══ 7. 모든 효과음 재생 (오류 없이 재생 기록) · 배경음 층
  const s7 = await E(() => {
    const g = window.__game; const a = g.audio; const fails = [];
    const calls = [
      ['gunshot', 'p9'], ['gunshot', 'viper'], ['gunshot', 'ar12'], ['gunshot', 'bulldog'], ['gunshot', 'titan'], ['click'], ['reload', 1.2],
      ['swing', 'knife'], ['swing', 'axe'], ['meleeHit', 'bat'], ['weaponSwitch'], ['hit', true], ['ricochet'], ['bodyFall'], ['hurt'], ['pickup'], ['levelUp'],
      ['zombieGroan', 1, 1], ['runnerScreech'], ['tankStep', 1], ['spitterCharge'], ['spit'], ['primeWarning', 1.2], ['eliteStinger'], ['explosion'], ['thud', 1], ['roar', false],
      ['bossAppear'], ['bossChargePrep', 1.2], ['bossDeath'],
    ];
    const keys = new Set();
    for (const [fn, ...args] of calls) {
      const before = JSON.stringify(a.stats.played);
      try { a[fn](...args); } catch (e) { fails.push(`${fn}: ${e.message}`); }
      a.lastPlay.clear(); a.voices.length = 0; // 다음 소리를 위해 제한 초기화 (테스트)
      if (JSON.stringify(a.stats.played) === before) fails.push(`${fn} 재생 안 됨`);
      keys.add(fn);
    }
    a.setMood('boss'); const t0 = a.ctx.currentTime; a.update(0.1, 0.5); const beats = a.beatIndex;
    a.setMood('calm');
    return { n: calls.length, fails, music: !!a.windGain && !!a.padGain && !!a.bossGain, beats, state: a.ctx.state, buses: [a.sfxBus.gain.value, a.musicBus.gain.value].map((v) => +v.toFixed(2)) };
  });
  rec('A7', '효과음 30종 재생 · 배경음(바람 · 화음 · 보스 박동) · 버스 분리', s7.fails.length === 0 && s7.music && s7.beats > 0,
    `${s7.n}개 호출 중 실패 ${s7.fails.length}${s7.fails.length ? ` (${s7.fails.join(', ')})` : ''} · 배경음 층 ${s7.music} · 보스 박동 예약 ${s7.beats} · 효과음/배경음 버스 볼륨 ${s7.buses.join(' / ')} (출력은 귀로 확인하지 못함)`);

  // ══ 8. 좀비가 많아도 소리 중첩 제한
  await E(() => {
    const g = window.__game; T.fresh(); T.tp(0, 4); g.player.receiveAttack = () => false;
    for (let i = 0; i < 40; i++) { const zb = g.zombies.spawnKind(i % 8 === 0 ? 'tank' : 'walker', Math.sin(i) * 9, 4 + Math.cos(i) * 9); zb.state = 'chase'; zb.stateTime = 9; zb.health = 300; }
    T.gun('titan'); T.aim(0, -10); g.input.leftButton = true;
    window.__a8 = { p0: { ...g.audio.stats.played }, b0: { ...g.audio.stats.blocked }, maxVoices: 0, maxGroan: 0, frames: 0 };
    window.__a8timer = setInterval(() => {
      g.weapons.current.ammo = 100;
      const a = g.audio; window.__a8.frames++;
      for (let k = 0; k < 6; k++) { a.hit(); a.bodyFall(); a.ricochet(); } // 같은 순간 여러 마리가 맞고 쓰러짐
      window.__a8.maxVoices = Math.max(window.__a8.maxVoices, a.activeVoices);
      window.__a8.maxGroan = Math.max(window.__a8.maxGroan, a.voices.filter((v) => v.key === 'groan').length);
    }, 50);
    g.start(); // 실제 시간으로 진행 (오디오 시계가 흐름)
  });
  await p.waitForTimeout(10000);
  const s8 = await E(() => {
    const g = window.__game; clearInterval(window.__a8timer); g.stop(); g.input.leftButton = false;
    const a = g.audio; const w = window.__a8;
    const d = (o, o0, k) => (o[k] ?? 0) - (o0[k] ?? 0);
    return { maxVoices: w.maxVoices, maxGroan: w.maxGroan, frames: w.frames, groan: d(a.stats.played, w.p0, 'groan'), hitPlayed: d(a.stats.played, w.p0, 'hit'), hitBlocked: d(a.stats.blocked, w.b0, 'hit'), fallPlayed: d(a.stats.played, w.p0, 'bodyFall'), fallBlocked: d(a.stats.blocked, w.b0, 'bodyFall'), gun: d(a.stats.played, w.p0, 'gun:titan'), tank: d(a.stats.played, w.p0, 'tankStep'), kills: g.zombies.kills };
  });
  rec('A8', '좀비 40마리 + LMG, 실제 시간 10초: 동시 효과음 제한', s8.maxVoices <= 24 && s8.maxGroan <= 2 && s8.groan <= 7 && s8.hitBlocked > s8.hitPlayed && s8.gun > 0,
    `동시 효과음 최대 ${s8.maxVoices} (상한 24) · 좀비 울음 ${s8.groan}회(동시 최대 ${s8.maxGroan}) · 명중음 요청 재생 ${s8.hitPlayed}/차단 ${s8.hitBlocked} · 쓰러짐 재생 ${s8.fallPlayed}/차단 ${s8.fallBlocked} · 총성 ${s8.gun} · 탱커 발소리 ${s8.tank} · 처치 ${s8.kills}`);

  // ══ 9. 카메라 가림: 건물 뒤 플레이어 → 건물 반투명, 카메라 방향 유지
  const s9 = await E(() => {
    const g = window.__game; T.fresh();
    const occ = g.world.occluders; const o = occ.find((x) => x.box.max.y > 6);
    const c = o.box.getCenter(new T.V()); const size = o.box.getSize(new T.V());
    // 카메라는 +x · +z 쪽 → 건물의 -x · -z 쪽 뒤에 선다
    const tryPos = [[c.x - size.x / 2 - 1.2, c.z], [c.x, c.z - size.z / 2 - 1.2], [c.x - size.x / 2 - 1.2, c.z - size.z / 2 - 1.2]];
    let best = null;
    for (const [x, z] of tryPos) { if (g.world.collision.overlapsCircle(x, z, 0.5)) continue; best = [x, z]; break; }
    T.tp(best[0], best[1]);
    const camDir0 = g.gameCamera.camera.getWorldDirection(new T.V()).clone();
    for (let i = 0; i < 60; i++) g.advance(1 / 60, true);
    const camDir1 = g.gameCamera.camera.getWorldDirection(new T.V());
    const faded = occ.filter((x) => x.opacity < 0.95).length;
    return { opacity: +o.opacity.toFixed(2), faded, dirChange: +camDir0.angleTo(camDir1).toFixed(4) };
  });
  rec('A9', '카메라 가림: 플레이어를 가리는 건물만 반투명 · 카메라 방향 유지', s9.opacity <= 0.35 && s9.dirChange < 0.001, `건물 뒤로 이동 1초 후 가린 건물 불투명도 ${s9.opacity} · 반투명 건물 ${s9.faded}개 · 카메라 방향 변화 ${s9.dirChange}rad`);

  // ══ 10. 레벨업 · 무기 획득 화면 동작
  const s10 = await E(async () => {
    const g = window.__game; T.fresh(); T.tp(0, 4);
    const wait = () => new Promise((r) => setTimeout(r, 30));
    const seen = []; let cards = 0;
    g.experience.collect(30 + 45); T.run(2); // 레벨 3: 강화 2 · 근접 보상 · 총기 보상
    for (let i = 0; i < 10 && g.state === 'levelup'; i++) {
      const k = g.rewards.current?.kind; seen.push(k);
      cards = Math.max(cards, document.querySelectorAll('#lv-cards .card').length);
      if (k === 'upgrade') g.levelUp.select(0); else document.getElementById('lv-decline').click();
      await wait(); T.run(1);
    }
    return { seen, cards, end: g.state, level: g.experience.levels.level, weapons: g.weapons.slots.join(',') };
  });
  rec('A10', '레벨업 카드 · 무기 획득 화면 동작', s10.seen.join() === 'upgrade,melee,upgrade,gun' && s10.cards === 3 && s10.end === 'playing' && s10.level === 3,
    `레벨 1→${s10.level}: 보상 순서 ${s10.seen.join(' → ')} (카드 최대 ${s10.cards}장, 강화는 선택 · 무기는 거절) → ${s10.end}`);

  // ══ 11. 그래픽 품질 변경: 정상 동작 · 판정 동일
  const s11 = await E(() => {
    const g = window.__game; const res = {};
    for (const q of ['high', 'medium', 'low', 'high']) {
      g.setQuality(q);
      T.fresh(); T.tp(0, 4); T.gun('ar12');
      const zb = T.dummy('tank', 0, 1); T.aim(0, 1);
      g.input.leftButton = true; T.run(60); g.input.leftButton = false;
      for (let i = 0; i < 30; i++) g.advance(1 / 60, i % 5 === 0);
      const app = document.getElementById('app');
      res[q + (res[q] ? '2' : '')] = { dealt: Math.round(1e5 - zb.health), particles: g.effects.particleCount, decor: g.world.visibleDecorCells, shadow: g.renderer.shadowMap.enabled, post: app.classList.contains('post'), limit: g.damageNumbers.limit, ratio: g.pixelRatio };
    }
    return res;
  });
  const dl = new Set(Object.values(s11).map((v) => v.dealt));
  const ok11 = dl.size === 1 && s11.low.decor === 0 && s11.high.decor > s11.low.decor && !s11.low.shadow && s11.high.shadow && !s11.low.post && s11.medium.post && s11.low.particles < s11.high.particles;
  rec('A11', '그래픽 품질 (높음 · 보통 · 낮음) 전환 · 판정 동일', ok11, Object.entries(s11).map(([k, v]) => `${k}: AR 1초 피해 ${v.dealt} · 파티클 ${v.particles} · 장식 구역 ${v.decor} · 그림자 ${v.shadow} · 후처리 ${v.post} · 숫자 상한 ${v.limit}`).join(' / '));

  // ══ 12. 재시작 정리
  const s12 = await E(() => {
    const g = window.__game; T.fresh(); T.tp(0, 4); T.gun('ar12');
    const zb = T.dummy('walker', 0, -1); T.aim(0, -1);
    g.zombies.spawnKind('boss', 12, 4).state = 'chase';
    g.input.leftButton = true; T.run(40); g.input.leftButton = false;
    g.advance(1 / 60, true);
    const before = { particles: g.effects.particleCount, numbers: g.damageNumbers.activeCount, mood: g.audio.mood };
    g.restart(); g.stop(); g.advance(1 / 60, true);
    return { before, after: { particles: g.effects.particleCount, numbers: g.damageNumbers.activeCount, mood: g.audio.mood, voices: g.audio.activeVoices, zones: g.telegraphs.drawn.length, ctx: g.audio.ctx.state } };
  });
  rec('A12', '재시작 시 파티클 · 데미지 숫자 · 배경음 분위기 정리', s12.before.particles > 0 && s12.before.numbers > 0 && s12.before.mood === 'boss' && s12.after.particles === 0 && s12.after.numbers === 0 && s12.after.mood === 'calm' && s12.after.ctx === 'running',
    `재시작 전 ${JSON.stringify(s12.before)} → 후 ${JSON.stringify(s12.after)}`);

  // ══ 13. 무기 · 적 능력치 유지 (6단계 값)
  const s13 = await E(() => {
    const g = window.__game; const w = g.weapons; const bad = [];
    const exp = { p9: [35, 1, 3, 15, 1], viper: [17, 1, 12, 40, 1.6], ar12: [25, 1, 8, 30, 1.8], bulldog: [16, 8, 1.5, 8, 2.2], titan: [15, 1, 10, 100, 4] }; // 8단계 밸런스 값
    T.fresh();
    for (const [id, e] of Object.entries(exp)) { if (!w.slots.includes(id)) w.equipGun(id, 0); const st = w.gun(id).stats; const v = [st.damage, st.pellets, st.fireRate, st.magazineSize, st.reloadTime]; if (v.join() !== e.join()) bad.push(`${id} ${v.join()}≠${e.join()}`); }
    const mexp = { knife: [28, 0.35, 1.6, 85, 2, 1.5], machete: [45, 0.65, 2.1, 110, 3, 3], bat: [35, 0.9, 2.4, 125, 4, 6.5], axe: [85, 1.1, 1.9, 95, 2, 4.5] };
    for (const [id, e] of Object.entries(mexp)) { w.equipMelee(id); const st = w.meleeStats; const v = [st.damage, st.interval, st.range, st.arcDeg, st.maxTargets, st.knockback]; if (v.join() !== e.join()) bad.push(`${id} ${v.join()}≠${e.join()}`); }
    const zs = g.zombies.statsFor('walker'); if ([zs.maxHealth, zs.moveSpeed, zs.attackDamage, zs.radius].join() !== '100,2.2,10,0.4') bad.push('walker');
    const pl = [g.player.maxHealth, g.player.moveSpeed]; if (pl.join() !== '100,6.2') bad.push('player ' + pl.join());
    return bad;
  });
  rec('A13', '총기 · 근접 · 좀비 · 플레이어 기본 능력치 유지', s13.length === 0, s13.length ? s13.join(' / ') : '총기 5종(피해 · 산탄 · 연사 · 탄창 · 장전) · 근접 4종(피해 · 간격 · 사거리 · 각도 · 대상 · 넉백) · 워커 · 플레이어(체력 100 · 속도 6.2) 모두 이전 값');

  // ══ 성능: 좀비 45 + 보스 + LMG + 데미지 숫자
  const s14 = await E(() => {
    const g = window.__game; T.fresh(); T.tp(0, 4); g.setQuality('high');
    const ks = ['walker', 'runner', 'spitter', 'tank', 'exploder'];
    for (let i = 0; i < 44; i++) { const a = i / 44 * 6.283, d = 10 + (i % 4) * 4; const x = Math.sin(a) * d, z = 4 + Math.cos(a) * d; if (g.world.collision.overlapsCircle(x, z, 0.8)) continue; const zz = g.zombies.spawnKind(ks[i % 5], x, z); zz.state = 'chase'; zz.stateTime = 9; zz.health *= 4; }
    const bz = g.zombies.spawnKind('boss', 0, 20); bz.health = 1e5;
    T.gun('titan'); T.aim(8, 4); g.input.leftButton = true;
    const times = [];
    for (let i = 0; i < 1200; i++) { g.weapons.current.ammo = 100; const t0 = performance.now(); g.advance(1 / 60, i % 6 === 0); times.push(performance.now() - t0); }
    g.input.leftButton = false; times.sort((a, b) => a - b);
    return { p50: +times[600].toFixed(2), p95: +times[1140].toFixed(2), ai: +g.zombies.aiMs.toFixed(3), particles: g.effects.particleCount, numbers: g.damageNumbers.stats.added, voicesMax: g.audio.activeVoices, calls: g.renderer.info.render.calls };
  });
  rec('A14', '성능 (적 45 + 보스 + LMG 20초, 높음)', s14.p50 < 16, `로직+UI 스텝 중앙값 ${s14.p50}ms / 95% ${s14.p95}ms (6프레임마다 실제 렌더 포함, 소프트웨어 GPU) · AI ${s14.ai}ms · 파티클 ${s14.particles} · 데미지 숫자 ${s14.numbers}개 표시 · 드로우콜 ${s14.calls}`);

  console.log(`콘솔 오류: ${errs.length ? errs.join(' | ') : '없음'}`);
  console.log(`합계: ${results.filter((r) => r.pass).length}/${results.length} 통과`);
  await b.close();
})();
