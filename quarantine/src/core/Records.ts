/**
 * 개인 최고 기록 (브라우저 localStorage). 저장 · 읽기에 실패해도 게임은 계속된다.
 * 9단계: 맵 · 모드 · 난이도 조합마다 따로 저장 (서로 덮어쓰지 않음).
 * 이전 단계 기록(난이도별 키)은 "폐허 도시 · 무한 생존 · 같은 난이도" 기록으로 옮긴다.
 */
export interface RecordSet {
  time: number;
  wave: number;
  kills: number;
  /** 최종 레벨 (9단계) */
  level?: number;
}

export interface RecordEntry extends Required<RecordSet> {
  /** 10웨이브 도전 클리어 여부 · 최단 클리어 시간 (0 = 없음) */
  cleared: boolean;
  bestClear: number;
}

export interface RecordResult {
  best: RecordEntry;
  newTime: boolean;
  newWave: boolean;
  newKills: boolean;
  newLevel: boolean;
  newClear: boolean;
}

const OLD_KEY = 'project-dead-zone.records';
const KEY = 'project-dead-zone.records.v2';

const empty = (): RecordEntry => ({ time: 0, wave: 0, kills: 0, level: 0, cleared: false, bestClear: 0 });

export class Records {
  /** 지금 조합의 최고 기록 */
  best: RecordEntry = empty();
  /** 저장소를 쓸 수 없는 환경이면 false (이번 세션 동안만 기억) */
  persistent = true;
  /** 조합 키 → 기록 */
  private all: Record<string, RecordEntry> = {};
  private combo = 'city|endless|normal';

  constructor() {
    this.load();
    this.setCombo('city', 'endless', 'normal');
  }

  static comboKey(map: string, mode: string, difficulty: string): string {
    return `${map}|${mode}|${difficulty}`;
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const v = JSON.parse(raw) as Record<string, Partial<RecordEntry>>;
        for (const [k, e] of Object.entries(v)) this.all[k] = sanitize(e);
      }
      // 이전 기록 옮기기 (조합 기록이 아직 없을 때만)
      for (const d of ['normal', 'easy', 'hard']) {
        const old = localStorage.getItem(d === 'normal' ? OLD_KEY : `${OLD_KEY}.${d}`);
        const key = Records.comboKey('city', 'endless', d);
        if (old && !this.all[key]) {
          const o = JSON.parse(old) as Partial<RecordEntry>;
          this.all[key] = sanitize(o);
        }
      }
    } catch {
      this.persistent = false;
    }
  }

  /** 맵 · 모드 · 난이도 조합 선택 → best 를 그 조합 기록으로 */
  setCombo(map: string, mode: string, difficulty: string): void {
    this.combo = Records.comboKey(map, mode, difficulty);
    this.best = { ...(this.all[this.combo] ?? empty()) };
  }

  /** 다른 조합 기록 읽기 (메뉴 표시용) */
  /** 모든 조합 중 가장 높은 웨이브 (장비 프로필 처음 만들 때 옮겨 옴) */
  maxWave(): number {
    let w = 0;
    for (const e of Object.values(this.all)) w = Math.max(w, e.wave || 0);
    return w;
  }

  get(map: string, mode: string, difficulty: string): RecordEntry {
    return { ...(this.all[Records.comboKey(map, mode, difficulty)] ?? empty()) };
  }

  /** 이번 판 결과 반영. 항목별로 더 좋으면 갱신. 승리(cleared)면 최단 클리어 시간 갱신 */
  submit(run: RecordSet, cleared = false): RecordResult {
    const b = this.best;
    const level = run.level ?? 0;
    const r: RecordResult = {
      best: b,
      newTime: run.time > b.time,
      newWave: run.wave > b.wave,
      newKills: run.kills > b.kills,
      newLevel: level > b.level,
      newClear: cleared && (b.bestClear === 0 || run.time < b.bestClear),
    };
    this.best = {
      time: Math.max(b.time, run.time),
      wave: Math.max(b.wave, run.wave),
      kills: Math.max(b.kills, run.kills),
      level: Math.max(b.level, level),
      cleared: b.cleared || cleared,
      bestClear: r.newClear ? run.time : b.bestClear,
    };
    r.best = this.best;
    this.all[this.combo] = { ...this.best };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.all));
    } catch {
      this.persistent = false;
    }
    return r;
  }
}

function sanitize(v: Partial<RecordEntry>): RecordEntry {
  return { time: num(v.time), wave: num(v.wave), kills: num(v.kills), level: num(v.level), cleared: v.cleared === true, bestClear: num(v.bestClear) };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}
