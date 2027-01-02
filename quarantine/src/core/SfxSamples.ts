/**
 * 녹음형 효과음 (src/assets/sfx/*.mp3, Higgsfield 로 생성).
 * - 파일 이름 = 소리 이름 (gun_ar12, explosion …). 없거나 아직 못 읽은 소리는 play() 가 false → 합성음으로 대신
 * - unlock 때 한 번에 내려받아 AudioBuffer 로 풀어 둔다 (작은 파일 · 모노)
 */
const FILES = import.meta.glob('../assets/sfx/*.mp3', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export class SfxSamples {
  private readonly buffers = new Map<string, AudioBuffer>();
  /** 불러온 소리 이름 (테스트 · 디버그) */
  readonly loaded: string[] = [];
  /** 재생 횟수 (테스트) */
  readonly played: Record<string, number> = {};

  constructor(private readonly ctx: AudioContext) {
    for (const [path, url] of Object.entries(FILES)) {
      const name = path.split('/').pop()!.replace(/\.mp3$/, '');
      void this.load(name, url);
    }
  }

  static has(name: string): boolean {
    return Object.keys(FILES).some((k) => k.endsWith(`/${name}.mp3`));
  }

  private async load(name: string, url: string): Promise<void> {
    try {
      const data = await (await fetch(url)).arrayBuffer();
      // 예전 Safari 는 콜백형만 지원
      const buf = await new Promise<AudioBuffer>((res, rej) => {
        const p = this.ctx.decodeAudioData(data, res, rej) as Promise<AudioBuffer> | undefined;
        p?.then(res, rej);
      });
      this.buffers.set(name, buf);
      this.loaded.push(name);
    } catch (err) {
      console.warn(`효과음 ${name} 을(를) 불러오지 못해 합성음을 씁니다:`, err);
    }
  }

  /** 길이 (초, 재생 속도 1 기준). 없으면 0 */
  duration(name: string): number {
    return this.buffers.get(name)?.duration ?? 0;
  }

  /** 재생. 소리가 없으면 false */
  play(name: string, out: AudioNode, gain: number, rate = 1, when = 0, maxLen = 0, offset = 0): boolean {
    const buf = this.buffers.get(name);
    if (!buf) return false;
    const c = this.ctx;
    const t = Math.max(c.currentTime, when);
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    src.connect(g).connect(out);
    src.start(t, offset);
    if (maxLen > 0) {
      // 길이 제한: 끝을 짧게 줄여 끊김 없이 멈춤
      g.gain.setValueAtTime(gain, t + Math.max(0, maxLen - 0.06));
      g.gain.linearRampToValueAtTime(0, t + maxLen);
      src.stop(t + maxLen + 0.01);
    }
    this.played[name] = (this.played[name] ?? 0) + 1;
    return true;
  }
}
