import { DifficultyId } from '../config/GameConfig';
import type { MapId } from '../world/maps/MapDefs';
import type { ModeId } from './GameModes';
import type { ControlMode } from './Platform';

/** 게임 설정 (소리 · 그래픽 품질은 각자 저장, 여기는 그 밖의 설정) */
export interface GameSettings {
  difficulty: DifficultyId;
  /** 마지막으로 고른 맵 · 게임 모드 (9단계) */
  map: MapId;
  mode: ModeId;
  /** 화면 흔들림 세기 0~1 (0 = 끔) */
  shake: number;
  /** 데미지 숫자 표시 */
  damageNumbers: boolean;
  /** 조작 방식 (9.5단계): 자동 판별 · 터치 · 키보드마우스 */
  controls: ControlMode;
  /** 모바일 근접 버튼 자동 타겟팅 (가장 가까운 공격 가능한 좀비를 바라보고 공격) */
  meleeAutoTarget: boolean;
  /** 진동 (휴대폰 · Android 앱): 피격 · 폭발 · 레벨 업 · 보스 · 사망 */
  vibration: boolean;
  /** 3D 캐릭터 모델 (끄면 이전의 직접 만든 모델로 되돌림) */
  models3d: boolean;
}

// 저장 키는 이전 이름(PROJECT DEAD ZONE) 그대로 둔다 → 이름을 바꿔도 기존 설정 · 기록 유지
const KEY = 'project-dead-zone.settings';
const DEFAULTS: GameSettings = { difficulty: 'normal', map: 'city', mode: 'endless', shake: 1, damageNumbers: true, controls: 'auto', meleeAutoTarget: true, vibration: true, models3d: true };

/** 저장된 설정 읽기. 저장소를 못 쓰거나 값이 이상하면 기본값 (게임은 그대로 실행) */
export function loadSettings(): GameSettings {
  const s: GameSettings = { ...DEFAULTS };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw);
      if (v.difficulty === 'easy' || v.difficulty === 'normal' || v.difficulty === 'hard') s.difficulty = v.difficulty;
      if (v.map === 'city' || v.map === 'factory' || v.map === 'hospital') s.map = v.map;
      if (v.mode === 'endless' || v.mode === 'challenge' || v.mode === 'hardcore') s.mode = v.mode;
      if (typeof v.shake === 'number' && Number.isFinite(v.shake)) s.shake = Math.max(0, Math.min(1, v.shake));
      if (typeof v.damageNumbers === 'boolean') s.damageNumbers = v.damageNumbers;
      if (typeof v.meleeAutoTarget === 'boolean') s.meleeAutoTarget = v.meleeAutoTarget;
      if (typeof v.vibration === 'boolean') s.vibration = v.vibration;
      if (typeof v.models3d === 'boolean') s.models3d = v.models3d;
      if (v.controls === 'auto' || v.controls === 'touch' || v.controls === 'mouse') s.controls = v.controls;
    }
  } catch { /* 저장소 접근 불가 · 손상된 값 → 기본값 */ }
  return s;
}

/** 저장 (실패해도 무시) */
export function saveSettings(s: GameSettings): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}
