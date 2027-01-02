/**
 * 재장전 시점표: 소리(AudioManager.reload)와 주인공 손 동작(PlayerModel)이 같은 표를 본다.
 * 모든 값은 재장전 진행도(0 = 시작, 1 = 탄이 채워지는 순간 = Weapon 의 reloadTimer 0)
 * ?rlsync=old 면 예전 (손 동작 고정 시점 0.32 · 0.74, 소리는 삽입음만 68%)
 */
export const RLSYNC_OLD = typeof location !== 'undefined' && /[?&]rlsync=old\b/.test(location.search);

/** 녹음 reload.mp3 안의 소리 위치 (초, 실측): 탄창 걸쇠 0 · 탄창 빠짐 0.20 · 닿음 0.62 · 삽입 0.92 */
export const RELOAD_SMP = { release: 0, out: 0.2, contact: 0.62, insert: 0.92, segB: 0.55 };

export interface MagEvents {
  /** 왼손이 탄창 걸쇠를 누름 (소리 1 시작) */
  release: number;
  /** 빈 탄창이 빠져 떨어짐 */
  out: number;
  /** 새 탄창이 주머니에서 손에 (이후 손에 보임) */
  pouch: number;
  /** 새 탄창 삽입 (총이 살짝 튐, 소리 2) */
  insert: number;
  /** 노리쇠 · 슬라이드 놓기 (딸깍) */
  bolt: number;
  /** 소리 재생 속도 (짧은 장전은 빠르게) */
  rate: number;
}

/** 탄창식 (권총 · 소총 · 기관총): 장전 시간 D 초 */
export function magEvents(D: number): MagEvents {
  const rate = D < 1.2 ? 1.3 : 1;
  const release = Math.min(0.15, Math.max(0.06, 0.15 / D));
  const out = release + RELOAD_SMP.out / rate / D;
  const insert = 0.68;
  const pouch = out + 0.45 * (insert - out);
  // 재장전 자세는 0.9 부터 풀리므로 (PlayerModel envelope) 노리쇠는 그 전에 끝냄
  const bolt = Math.min(0.82, insert + Math.max(0.09, 0.22 / D));
  return { release, out, pouch, insert, bolt, rate };
}

/** 샷건 (한 발씩): 탄 4발 넣고 펌프 */
export const SG_SHELLS = 4;
export const SG_T0 = RLSYNC_OLD ? 0.08 : 0.06, SG_CYCLE = RLSYNC_OLD ? 0.18 : 0.17;
/** k 번째 탄이 장전구에 들어가는 순간 */
export const sgInsert = (k: number): number => SG_T0 + SG_CYCLE * k + 0.11;
/** 펌프 당김 · 밀기 */
export const SG_PUMP = { back: 0.8, fwd: 0.86 };
