/**
 * 배경음악 파일 재생 (src/assets/audio/<칸>.m4a).
 * - 칸: menu(메인 메뉴) · battle(판 진행 · 평상시와 전투 공통) · boss(보스전) · gameover(없으면 합성 배경음)
 * - 파일이 있는 칸만 음악 파일을 틀고, 없는 칸은 기존 합성 배경음(AudioManager)을 그대로 쓴다.
 * - 곡 전환: 1.5초 동안 서서히 바꿈. 반복: 끝나기 XF초 전부터 같은 곡 처음과 겹쳐서 이어 붙임 (끝과 처음 크기가 달라도 튀지 않음).
 * - 메모리: 디코딩한 PCM 대신 <audio> 요소로 스트리밍 (8분 곡도 가볍게) → Web Audio 그래프로 연결해 음악 볼륨 설정을 따른다.
 * - iOS: 첫 사용자 입력(unlock) 때 모든 요소를 한 번 재생 → 바로 멈춰서 이후 자동 재생을 허용받는다.
 */
const FILES = import.meta.glob('../assets/audio/*.m4a', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export type TrackId = 'menu' | 'battle' | 'boss' | 'gameover';
export const TRACK_URLS: Partial<Record<TrackId, string>> = {};
for (const [k, v] of Object.entries(FILES)) TRACK_URLS[k.split('/').pop()!.replace(/\.m4a$/, '') as TrackId] = v;

/** 반복 이음 겹침 (초) */
const XF = 4;
/** 곡 전환 (초) */
const FADE = 1.5;
/** 음악 파일 크기 (합성 배경음보다 꽉 찬 소리라 조금 낮춤) */
const TRACK_GAIN = 0.75;

interface Deck { el: HTMLAudioElement; gain: GainNode }
interface Track { id: TrackId; gain: GainNode; decks: [Deck, Deck]; on: number; xfUntil: number; playing: boolean }

export class MusicTracks {
  private readonly bus: GainNode;
  private readonly tracks = new Map<TrackId, Track>();
  private timer = 0;
  private primed = false;
  current: TrackId | null = null;

  constructor(private readonly ctx: AudioContext, out: AudioNode) {
    this.bus = ctx.createGain();
    this.bus.gain.value = TRACK_GAIN;
    this.bus.connect(out);
  }

  static has(id: TrackId): boolean { return !!TRACK_URLS[id]; }

  private get(id: TrackId): Track | null {
    let t = this.tracks.get(id);
    if (t) return t;
    const url = TRACK_URLS[id];
    if (!url) return null;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.bus);
    const deck = (): Deck => {
      const el = new Audio();
      el.preload = 'auto';
      el.src = url;
      const g = this.ctx.createGain();
      g.gain.value = 0;
      try { this.ctx.createMediaElementSource(el).connect(g); } catch { /* 연결 실패: 소리 없음 (게임 진행에는 영향 없음) */ }
      g.connect(gain);
      return { el, gain: g };
    };
    t = { id, gain, decks: [deck(), deck()], on: 0, xfUntil: 0, playing: false };
    // 탭이 숨겨져 타이머가 늦어 겹침 없이 끝났을 때: 다른 쪽으로 바로 이어서
    for (const [i, d] of t.decks.entries()) d.el.addEventListener('ended', () => { const tr = this.tracks.get(id); if (tr && tr.playing && tr.on === i) this.loopNow(tr, 0.05); });
    this.tracks.set(id, t);
    return t;
  }

  /** 사용자 입력 안에서 한 번: 요소 재생 허용 받기 (iOS) */
  prime(): void {
    if (this.primed) return;
    this.primed = true;
    for (const id of Object.keys(TRACK_URLS) as TrackId[]) {
      const t = this.get(id);
      if (!t) continue;
      for (const d of t.decks) {
        const active = () => { const tr = this.tracks.get(id); return !!tr && tr.playing && tr.decks[tr.on] === d; };
        if (active()) continue;
        const p = d.el.play();
        if (p) p.then(() => { if (!active()) { d.el.pause(); d.el.currentTime = 0; } }).catch(() => { /* 다음 입력에서 */ this.primed = false; });
      }
    }
  }

  /** 곡 바꾸기 (null = 음악 파일 끄기) */
  play(id: TrackId | null): void {
    if (id === this.current) return;
    const now = this.ctx.currentTime;
    const old = this.current ? this.tracks.get(this.current) : undefined;
    if (old) {
      old.playing = false;
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, now);
      old.gain.gain.linearRampToValueAtTime(0, now + FADE);
      window.setTimeout(() => { if (!old.playing) for (const d of old.decks) d.el.pause(); }, FADE * 1000 + 150);
    }
    this.current = id;
    const t = id ? this.get(id) : null;
    if (t) {
      t.playing = true;
      t.gain.gain.cancelScheduledValues(now);
      t.gain.gain.setValueAtTime(t.gain.gain.value, now);
      t.gain.gain.linearRampToValueAtTime(1, now + FADE);
      const d = t.decks[t.on];
      // 다시 돌아온 곡은 처음부터 (짧게 다른 곡이 끼었다가 돌아온 경우는 이어서)
      if (d.el.paused) { d.el.currentTime = d.el.currentTime > 0 && !d.el.ended ? d.el.currentTime : 0; }
      d.gain.gain.cancelScheduledValues(now);
      d.gain.gain.setValueAtTime(1, now);
      void d.el.play().catch(() => { /* 재생 허용 전: 다음 입력(unlock)에서 resume */ });
    }
    if (!this.timer && t) this.timer = window.setInterval(() => this.tick(), 250);
  }

  /** 끝나기 XF초 전: 다른 요소로 처음부터 겹쳐 이어 붙임 */
  private tick(): void {
    const t = this.current ? this.tracks.get(this.current) : undefined;
    if (!t || !t.playing || this.ctx.state !== 'running') return;
    const el = t.decks[t.on].el;
    const dur = el.duration;
    if (!Number.isFinite(dur) || dur < XF * 3) return;
    if (performance.now() > t.xfUntil && el.currentTime >= dur - XF) this.loopNow(t, XF);
  }

  private loopNow(t: Track, xf: number): void {
    const now = this.ctx.currentTime;
    const a = t.decks[t.on], b = t.decks[1 - t.on];
    t.on = 1 - t.on;
    t.xfUntil = performance.now() + xf * 1000 + 300;
    b.el.currentTime = 0;
    b.gain.gain.cancelScheduledValues(now);
    b.gain.gain.setValueAtTime(0, now);
    b.gain.gain.linearRampToValueAtTime(1, now + xf);
    a.gain.gain.cancelScheduledValues(now);
    a.gain.gain.setValueAtTime(a.gain.gain.value, now);
    a.gain.gain.linearRampToValueAtTime(0, now + xf);
    void b.el.play().catch(() => { /* 무시 */ });
    window.setTimeout(() => { if (t.decks[t.on] !== a) a.el.pause(); }, xf * 1000 + 200);
  }

  /** 일시정지 (오디오 장치 멈출 때 같이) */
  pause(): void {
    for (const t of this.tracks.values()) for (const d of t.decks) if (!d.el.paused) d.el.pause();
  }

  /** 다시 켤 때: 지금 곡의 현재 요소만 이어서 */
  resume(): void {
    const t = this.current ? this.tracks.get(this.current) : undefined;
    if (t && t.playing) void t.decks[t.on].el.play().catch(() => { /* 무시 */ });
  }

  /** 테스트용 상태 */
  get state(): { current: TrackId | null; playing: boolean; time: number; available: TrackId[] } {
    const t = this.current ? this.tracks.get(this.current) : undefined;
    return { current: this.current, playing: !!t && !t.decks[t.on].el.paused, time: t ? t.decks[t.on].el.currentTime : 0, available: Object.keys(TRACK_URLS) as TrackId[] };
  }
}
