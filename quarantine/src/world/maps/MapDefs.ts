/**
 * 맵 정의 (9단계 멀티 맵). 맵마다 별도 엔진을 만들지 않고, 공통 World 가 이 데이터로 맵을 만든다.
 * - 레이아웃(장애물 · 소품 · 충돌 · 카메라 가림 대상)은 build 함수가 World 의 공통 도구로 만든다
 * - 조명 · 안개 · 하늘 · 바닥 색은 데이터
 * - 좀비 생성: 맵 공통 규칙 (플레이어 주변 고리에서, 경로 격자상 이동 가능 · 장애물과 겹치지 않음 ·
 *   플레이어까지 경로 있음 · 화면 밖). 맵마다 이동 가능 칸이 다르므로 자동으로 그 맵의 유효 위치만 쓴다
 * - 환경 이벤트: 종류 · 발생 지점(build 가 World.eventSites 에 등록) · 수치
 */

export type MapId = 'city' | 'factory' | 'hospital';

export interface MapLighting {
  /** 하늘 그라데이션 (위 → 아래) */
  sky: [string, string, string, string];
  fog: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sun: number;
  sunIntensity: number;
  /** 해 방향 (지면 → 해) */
  sunDir: [number, number, number];
  /** 공중에 떠도는 입자 색 (재 · 먼지 · 포자) */
  particles: number;
  /** 가로등 · 작업등 색 */
  lamp: number;
}

export type EnvEventKind = 'spark' | 'steam' | 'gas';

export interface EnvEventDef {
  kind: EnvEventKind;
  name: string;
  /** 원: radius / 직선(증기): length · halfWidth */
  shape: 'circle' | 'lane';
  radius: number;
  length: number;
  halfWidth: number;
  /** 경고 시간 (초): 바닥 표시 · 소리 */
  warn: number;
  /** 지속 시간 (0 = 순간 방출) */
  active: number;
  /** 순간 방출 피해 (spark) */
  burstDamage: number;
  /** 지속 피해 (초당, steam · gas) — 0.5초 간격으로 나눠 줌 */
  dps: number;
  /** 좀비 피해 배율 (플레이어 피해 기준) */
  zombieDamageMul: number;
  /** 다음 이벤트까지 대기 (초) 범위 */
  interval: [number, number];
  /** 보스 생존 중 대기 배율 (보스전에서 덜 자주) */
  bossIntervalMul: number;
  /** 표시 색 */
  color: number;
}

export interface MapDef {
  id: MapId;
  name: string;
  /** 한글 이름 */
  title: string;
  description: string;
  /** 전투 환경 특징 (메뉴 카드) */
  features: string[];
  /** 맵 크기 (가로 · 세로, 원점 중심) */
  size: number;
  /** 플레이어 시작 위치 */
  spawn: [number, number];
  lighting: MapLighting;
  /** 바닥 기본 색 */
  groundColor: number;
  event: EnvEventDef;
  /** 메뉴 미리보기 색 (바닥 · 장애물 · 강조) */
  preview: { ground: string; block: string; accent: string };
}

export const MAPS: Record<MapId, MapDef> = {
  city: {
    id: 'city', name: 'Ruined City', title: '폐허 도시',
    description: '넓은 도로와 교차로, 폐차와 무너진 건물. 모든 무기를 고르게 쓸 수 있는 기본 지역.',
    features: ['넓은 개방 공간', '도로를 따라 긴 사선', '폐차 · 바리케이드 엄폐', '환경: 전기 스파크'],
    size: 100, spawn: [0, 4],
    lighting: {
      // 그래픽 개편: 저녁 노을 → 흐린 낮 (중성 회색 하늘 · 거의 흰 햇빛 · 조금 낮은 해 = 긴 그림자)
      sky: ['#6f7c88', '#8d969c', '#a6a59e', '#b3aea4'], fog: 0x8e9496, fogNear: 38, fogFar: 105,
      hemiSky: 0xc4d0dc, hemiGround: 0x6a645c, hemiIntensity: 1.55, sun: 0xfff0dc, sunIntensity: 3.6, sunDir: [-0.75, 0.62, 0.45],
      particles: 0xd8c8b8, lamp: 0xffc27a,
    },
    groundColor: 0xaaa9a5,
    event: {
      kind: 'spark', name: '전기 스파크', shape: 'circle', radius: 3, length: 0, halfWidth: 0,
      warn: 1.1, active: 0, burstDamage: 18, dps: 0, zombieDamageMul: 3, interval: [11, 18], bossIntervalMul: 1.8, color: 0x6fd8ff,
    },
    preview: { ground: '#4a4744', block: '#8a8278', accent: '#6fd8ff' },
  },
  factory: {
    id: 'factory', name: 'Abandoned Factory', title: '폐공장',
    description: '창고와 컨테이너 사이 좁은 통로, 우회로가 많은 중앙 작업장. 샷건과 근접 무기가 빛나는 지역.',
    features: ['좁은 진입로 · 여러 우회로', '근거리 전투가 잦음', '컨테이너 · 설비 엄폐', '환경: 증기 분출'],
    size: 100, spawn: [0, 2],
    lighting: {
      sky: ['#3a4048', '#5a5e64', '#7a6c58', '#8d785a'], fog: 0x5e6066, fogNear: 40, fogFar: 100,
      hemiSky: 0xb4c0cc, hemiGround: 0x6a5e52, hemiIntensity: 2.3, sun: 0xffe4c8, sunIntensity: 3.3, sunDir: [0.5, 0.85, -0.6],
      particles: 0xb8b0a0, lamp: 0xffa040,
    },
    groundColor: 0x8a9094,
    event: {
      kind: 'steam', name: '증기 분출', shape: 'lane', radius: 0, length: 7, halfWidth: 1.25,
      warn: 1.3, active: 3.2, burstDamage: 0, dps: 14, zombieDamageMul: 3, interval: [9, 15], bossIntervalMul: 1.8, color: 0xff8a40,
    },
    preview: { ground: '#3e4144', block: '#7a6a58', accent: '#ffa040' },
  },
  hospital: {
    id: 'hospital', name: 'Abandoned Hospital', title: '폐병원',
    description: '응급실 앞 주차장과 의료 천막. 시야가 막히고 여러 방향에서 적이 다가온다. 스피터를 조심할 것.',
    features: ['복잡한 장애물 · 제한된 시야', '여러 방향의 접근로', '원거리 적의 위협 증가', '환경: 감염 구역'],
    size: 100, spawn: [0, -6],
    lighting: {
      sky: ['#32424a', '#4c5e64', '#66746c', '#72806e'], fog: 0x5a6868, fogNear: 34, fogFar: 92,
      hemiSky: 0xb8dade, hemiGround: 0x5a6660, hemiIntensity: 2.4, sun: 0xe0eeff, sunIntensity: 3.2, sunDir: [-0.4, 0.9, -0.55],
      particles: 0xa8d8a0, lamp: 0xd8f4ff,
    },
    groundColor: 0x9ea4a2,
    event: {
      kind: 'gas', name: '감염 구역', shape: 'circle', radius: 3.6, length: 0, halfWidth: 0,
      warn: 1.6, active: 5, burstDamage: 0, dps: 9, zombieDamageMul: 2.5, interval: [10, 16], bossIntervalMul: 1.8, color: 0x8aff4a,
    },
    preview: { ground: '#3c4644', block: '#c8ccc4', accent: '#8aff4a' },
  },
};

export const MAP_IDS: MapId[] = ['city', 'factory', 'hospital'];

/** 이벤트 사이 최소 간격 (어떤 맵이든) */
export const ENV_EVENT_RULES = {
  /** 게임 시작 후 첫 이벤트까지 최소 시간 */
  firstDelay: 25,
  /** 보스가 공격 동작(특수 행동) 중이면 이벤트 시작을 미룸 */
  deferWhileBossAttacks: true,
  /** 보스 생존 중에는 플레이어가 이미 들어가 있는 지점은 고르지 않음 (보스 패턴과 겹쳐 피할 수 없는 상황 방지) */
  avoidPlayerSiteDuringBoss: true,
};
