// 실시간 FPS 측정 (requestAnimationFrame 기준, 실제 렌더 포함). 결과는 이 컴퓨터 · 브라우저 · GPU 에서의 값일 뿐이다.
// 사용: node tests/e2e/perf.cjs <URL> [--gpu]   (--gpu: 하드웨어 GPU 사용 시도, 기본은 SwiftShader 소프트웨어 렌더링)
const { chromium, devices } = require('playwright');
const url = process.argv[2];
const gpu = process.argv.includes('--gpu');
const ARGS = gpu ? ['--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

const SCENARIOS = {
  idle: 'g.zombies.spawningEnabled = false;',
  horde60: 'spawnRing(60, false);',
  hordeBossLmg: 'spawnRing(50, true); fire("titan");',
  shotgun40: 'spawnRing(40, false); fire("bulldog");',
  // 4차: 보스전 (PLAGUE + 독 장판 4 · 화염 지대 1 · 경고 표시) — 이전 빌드에서는 같은 자리에 기존 보스만
  bossHazards: 'spawnRing(30, false); { const bz = g.zombies.spawnKind("boss", 0, 14, { bossType: "plague" }); bz.health = 1e7; if (g.hazards) { for (let i = 0; i < 4; i++) g.hazards.spawnToxic(bz.id, Math.sin(i * 1.6) * 7, 4 + Math.cos(i * 1.6) * 7, 3, 0, 60, 1, 6); g.hazards.spawnFire(3, 8, 3.2, 60, 1); } }',
  orbsEvent: 'g.zombies.spawningEnabled = false; for (let i = 0; i < 220; i++) g.orbs.spawn(Math.sin(i) * (6 + i % 14), 4 + Math.cos(i) * (6 + i % 14), 3); g.env.trigger(0); g.env.trigger(1);',
};

async function measure(ctxOpts, label, quality) {
  const b = await chromium.launch({ args: ARGS });
  const ctx = await b.newContext(ctxOpts);
  const p = await ctx.newPage();
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
  // 타이틀 · 메인 메뉴를 거치지 않고 바로 판 시작 (메뉴 화면 구성과 무관하게 측정)
  await p.waitForFunction(() => window.__game.model?.skinned !== false, null, { timeout: 120000 }).catch(() => {});
  await p.evaluate(() => window.__game.startRun());
  const gpuName = await p.evaluate(() => window.__game.gpuName);
  const out = [];
  for (const [name, setup] of Object.entries(SCENARIOS)) {
    const r = await p.evaluate(async ({ setup, quality }) => {
      const g = window.__game;
      g.restart();
      if (quality) g.setQuality(quality);
      g.player.receiveAttack = () => false;
      const spawnRing = (n, boss) => {
        const ks = ['walker', 'runner', 'spitter', 'tank', 'exploder'];
        let k = 0;
        for (let i = 0; i < n * 3 && k < n; i++) {
          const a = (i / (n * 3)) * 6.283, d = 10 + (i % 6) * 3;
          const x = Math.sin(a) * d, z = 4 + Math.cos(a) * d;
          if (g.world.collision.overlapsCircle(x, z, 0.9)) continue;
          const zz = g.zombies.spawnKind(ks[k % 5], x, z, { elite: k % 13 === 0 }); zz.state = 'chase'; zz.stateTime = 9; zz.health *= 20; k++;
        }
        if (boss) { const bz = g.zombies.spawnKind('boss', 0, 26); bz.health = 1e7; }
        g.zombies.spawningEnabled = false;
      };
      const fire = (id) => {
        const w = g.weapons; if (!w.slots.includes(id)) w.equipGun(id, 0); w.selectSlot(w.slots.indexOf(id), false);
        g.controller.update = function (cam) { const c = Object.getPrototypeOf(this).update.call(this, cam); c.aimPoint.set(Math.sin(g.time) * 8, 1.3, 4 + Math.cos(g.time) * 8); c.hasAim = true; return c; };
        window.__fire = () => { g.input.leftButton = true; w.current.ammo = Math.max(w.current.ammo, 2); };
      };
      window.__fire = null;
      delete g.controller.update;
      // eslint-disable-next-line no-eval
      eval(setup);
      const runFor = (ms) => new Promise((res) => {
        const t0 = performance.now(); let frames = 0; let worst = 0; let last = t0; const cpu = [];
        const tick = (now) => {
          window.__fire?.();
          if (g.state === 'levelup') { const r = g.rewards.current; if (r?.kind === 'upgrade') g.chooseUpgrade(g.levelUp.choices[0].def.id); else g.decideWeaponReward(null, null); }
          frames++; worst = Math.max(worst, now - last); last = now; cpu.push(g.cpuMs);
          if (now - t0 < ms) requestAnimationFrame(tick); else res({ fps: frames / ((now - t0) / 1000), worst, cpu: cpu.reduce((a, c) => a + c, 0) / cpu.length });
        };
        requestAnimationFrame(tick);
      });
      await runFor(1500); // 워밍업 (셰이더 컴파일 · 동적 해상도)
      const r = await runFor(6000);
      g.input.leftButton = false; window.__fire = null; delete g.controller.update;
      const info = g.renderer.info.render;
      return { fps: +r.fps.toFixed(1), worstMs: Math.round(r.worst), cpuMs: +r.cpu.toFixed(2), calls: info.calls, tris: info.triangles, alive: g.zombies.aliveCount, particles: g.effects.particleCount, ratio: +g.pixelRatio.toFixed(2), buf: `${g.renderer.domElement.width}x${g.renderer.domElement.height}`, quality: g.quality };
    }, { setup, quality });
    out.push({ name, ...r });
    console.log(label, name, JSON.stringify(r));
  }
  await b.close();
  return { label, gpuName, out };
}

(async () => {
  const pc = await measure({ viewport: { width: 1280, height: 720 } }, 'PC 1280x720', null);
  const mobile = await measure({ ...devices['Pixel 7'] }, 'Mobile Pixel7 portrait', null);
  console.log(JSON.stringify({ gpu: pc.gpuName, pc: pc.out, mobile: mobile.out }));
})();
