import { describe, expect, it } from 'vitest';
import { WAVE_CONFIG } from '../../src/config/GameConfig';
import { MODES, isFinalBossSpawn, isVictoryKill, resolveRules } from '../../src/core/GameModes';
import { BossDirector } from '../../src/enemies/BossDirector';
import { BOSS_CONFIG } from '../../src/enemies/EnemyData';
import type { ZombieManager } from '../../src/enemies/ZombieManager';
import { WaveSystem, formatTime } from '../../src/waves/WaveSystem';
import { run } from './helpers';

describe('웨이브 진행', () => {
  it('웨이브마다 시작 이벤트 1회, 시간은 스텝 합계', () => {
    const w = new WaveSystem();
    const started: number[] = [];
    w.onWaveStart = (p) => started.push(p.wave);
    w.reset();
    run(WAVE_CONFIG.duration * 3 + 1, (dt) => w.step(dt));
    expect(started).toEqual([1, 2, 3, 4]);
    expect(w.wave).toBe(4);
    expect(w.time).toBeCloseTo(WAVE_CONFIG.duration * 3 + 1, 3);
  });

  it('재시작하면 웨이브 1 · 시간 0', () => {
    const w = new WaveSystem();
    run(130, (dt) => w.step(dt));
    w.reset();
    expect([w.wave, w.time]).toEqual([1, 0]);
  });

  it('시간 표시', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(605.9)).toBe('10:05');
  });
});

/** 보스 생성을 흉내 내는 ZombieManager 대역 */
function fakeZombies() {
  let id = 0;
  const z = {
    boss: null as null | { id: number },
    spawned: [] as number[],
    spawnBoss(index: number) {
      z.boss = { id: ++id };
      z.spawned.push(index);
      return z.boss;
    },
  };
  return z;
}

describe('보스 등장 조건', () => {
  it('5 · 10 · 15 웨이브가 보스 웨이브, n 번째 보스 번호', () => {
    const waves = Array.from({ length: 20 }, (_, i) => i + 1).filter(BossDirector.isBossWave);
    expect(waves).toEqual([5, 10, 15, 20]);
    expect(BossDirector.bossIndex(10)).toBe(2);
  });

  it('보스 웨이브 시작 후 지연 뒤 1회만 등장 (같은 웨이브 중복 호출 무시)', () => {
    const d = new BossDirector();
    const zm = fakeZombies();
    const Z = zm as unknown as ZombieManager;
    const cam = null as never;
    d.onWave(4, Z);
    d.onWave(5, Z);
    d.onWave(5, Z);
    run(BOSS_CONFIG.spawnDelay - 0.1, (dt) => d.step(dt, Z, cam, true));
    expect(zm.spawned).toEqual([]);
    run(0.2, (dt) => d.step(dt, Z, cam, true));
    expect(zm.spawned).toEqual([1]);
    zm.boss = null;
    run(30, (dt) => d.step(dt, Z, cam, true));
    expect(zm.spawned).toEqual([1]);
  });

  it('이전 보스가 살아 있으면 대기, 죽은 뒤 등장 · 플레이어 사망 중에는 등장하지 않음', () => {
    const d = new BossDirector();
    const zm = fakeZombies();
    const Z = zm as unknown as ZombieManager;
    zm.boss = { id: 99 };
    d.onWave(10, Z);
    run(20, (dt) => d.step(dt, Z, null as never, true));
    expect(zm.spawned).toEqual([]);
    zm.boss = null;
    run(BOSS_CONFIG.queuedDelay + 1, (dt) => d.step(dt, Z, null as never, false));
    expect(zm.spawned).toEqual([]);
    run(0.1, (dt) => d.step(dt, Z, null as never, true));
    expect(zm.spawned).toEqual([2]);
  });
});

describe('게임 모드 · 10웨이브 승리 조건', () => {
  it('도전 모드만 최종 웨이브 10', () => {
    expect(resolveRules('challenge', 'normal').finalWave).toBe(10);
    expect(resolveRules('endless', 'normal').finalWave).toBeNull();
    expect(resolveRules('hardcore', 'easy').finalWave).toBeNull();
  });

  it('최종 보스: 웨이브 10 이상에서 처음 등장한 보스 하나만', () => {
    expect(isFinalBossSpawn(10, 5, -1)).toBe(false);
    expect(isFinalBossSpawn(10, 10, -1)).toBe(true);
    expect(isFinalBossSpawn(10, 10, 7)).toBe(false);
    expect(isFinalBossSpawn(null, 10, -1)).toBe(false);
  });

  it('승리는 최종 보스를 처치했고 살아 있을 때만', () => {
    expect(isVictoryKill(7, 7, false)).toBe(true);
    expect(isVictoryKill(3, 7, false)).toBe(false); // 웨이브 5 보스
    expect(isVictoryKill(7, 7, true)).toBe(false); // 동시에 사망
    expect(isVictoryKill(7, -1, false)).toBe(false); // 최종 보스 미정 (무한 생존 등)
  });

  it('하드코어: 난이도 어려움 고정 · 적 피해 배율은 대체 (곱하지 않음)', () => {
    const r = resolveRules('hardcore', 'easy');
    expect(r.difficultyId).toBe('hard');
    expect(r.enemy.enemyDamage).toBe(MODES.hardcore.enemyDamageOverride);
    expect(r.startHealth).toBe(0.7);
  });
});
