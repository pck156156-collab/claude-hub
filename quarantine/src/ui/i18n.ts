/**
 * 언어 선택 (한국어 · 영어).
 * - 코드의 문구: L('한국어', 'English') — 그 자리에서 두 언어를 같이 적는다
 * - 데이터 문구(무기 · 좀비 · 강화 · 맵 이름 등): tr('한국어') — 아래 사전(EN)에서 찾는다 (없으면 그대로)
 * - HTML 의 고정 문구: data-en="English" (안의 HTML 을 통째로 바꿈) · data-en-aria · data-en-title · data-en-content
 * 처음 실행하면 브라우저 언어로 정하고(한국어가 아니면 영어), 설정에서 바꾸면 저장한다.
 */
export type Lang = 'ko' | 'en';

const KEY = 'quarantine.lang';
let lang: Lang = detect();
const listeners = new Set<(l: Lang) => void>();

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'ko' || saved === 'en') return saved;
  } catch { /* 저장소 막힘 */ }
  const nav = typeof navigator !== 'undefined' ? navigator.language || '' : '';
  return nav.toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

export function getLang(): Lang { return lang; }

export function setLang(l: Lang): void {
  if (l === lang) return;
  lang = l;
  try { localStorage.setItem(KEY, l); } catch { /* 저장 생략 */ }
  applyStatic();
  for (const f of listeners) f(l);
}

export function onLangChange(f: (l: Lang) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** 그 자리에서 두 언어 */
export function L(ko: string, en: string): string { return lang === 'en' ? en : ko; }

const EN = new Map<string, string>();
/** 데이터 문구 사전 등록 (한국어 → 영어) */
export function addEnglish(entries: Record<string, string>): void {
  for (const [k, v] of Object.entries(entries)) EN.set(k, v);
}

/** 데이터 문구 번역 (영어일 때 사전에 있으면) */
export function tr(ko: string): string {
  if (lang !== 'en') return ko;
  return EN.get(ko) ?? ko;
}

/** HTML 고정 문구를 지금 언어로 */
export function applyStatic(root: ParentNode = document): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  const swap = (attr: string, get: (el: HTMLElement) => string, set: (el: HTMLElement, v: string) => void) => {
    for (const el of root.querySelectorAll<HTMLElement>(`[${attr}]`)) {
      const koAttr = `${attr}-ko`;
      if (!el.hasAttribute(koAttr)) el.setAttribute(koAttr, get(el));
      set(el, lang === 'en' ? el.getAttribute(attr)! : el.getAttribute(koAttr)!);
    }
  };
  swap('data-en', (el) => el.innerHTML, (el, v) => { el.innerHTML = v; });
  swap('data-en-aria', (el) => el.getAttribute('aria-label') ?? '', (el, v) => el.setAttribute('aria-label', v));
  swap('data-en-title', (el) => el.getAttribute('title') ?? '', (el, v) => el.setAttribute('title', v));
  swap('data-en-content', (el) => el.getAttribute('content') ?? '', (el, v) => el.setAttribute('content', v));
}
