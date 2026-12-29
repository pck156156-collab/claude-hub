/**
 * 데이터 문구 영어 사전 + 데이터 객체 현지화.
 * 무기 · 좀비 · 강화 · 맵 · 모드 · 난이도 등의 이름 · 설명 필드를 "읽을 때 지금 언어로" 돌려주는 getter 로 바꾼다.
 * main.ts 에서 가장 먼저 불러온다.
 */
import { addEnglish, tr } from './i18n';
import { RARITY_INFO, UPGRADES } from '../upgrades/UpgradeData';
import { GUNS, MELEE } from '../weapons/WeaponData';
import { MAPS } from '../world/maps/MapDefs';
import { ENEMY_TYPES } from '../enemies/EnemyData';
import { MODES } from '../core/GameModes';
import { DIFFICULTIES, QUALITY_PRESETS, ZOMBIE_TYPES } from '../config/GameConfig';
import { CONTROL_MODES } from '../core/Platform';

addEnglish({
  // 희귀도
  일반: 'Common', 희귀: 'Rare', 영웅: 'Epic',
  // 강화
  '강화 탄환': 'Hollow Points', '모든 총기의 공격력이 증가합니다.': 'Increases damage for all guns.',
  속사: 'Rapid Fire', '모든 총기의 발사 속도가 빨라집니다.': 'Increases fire rate for all guns.',
  '대용량 탄창': 'Extended Mags', '모든 총기의 탄창 용량이 늘어납니다.': 'Increases magazine size for all guns.',
  '신속 재장전': 'Quick Reload', '모든 총기의 재장전 시간이 줄어듭니다.': 'Reduces reload time for all guns.',
  '관통 탄환': 'Piercing Rounds', '총알이 좀비를 추가로 관통합니다. 관통할 때마다 피해 -30%.': 'Bullets pierce extra zombies. -30% damage per pierce.',
  '치명타 강화': 'Critical Edge', '총기 · 근접 공격의 치명타(피해 2배) 확률이 증가합니다.': 'Increases critical hit chance (2× damage) for guns and melee.',
  '근접 공격력 강화': 'Heavy Hands', '근접 무기 공격력이 증가합니다.': 'Increases melee weapon damage.',
  '광역 타격': 'Wide Swing', '근접 공격 범위(사거리)가 넓어집니다.': 'Increases melee reach.',
  '신속 타격': 'Swift Strikes', '근접 공격 간격이 줄어듭니다.': 'Reduces time between melee attacks.',
  '충격 강화': 'Impact', '근접 공격 넉백이 강해집니다.': 'Increases melee knockback.',
  '흡혈 타격': 'Bloodthirst', '근접 공격으로 좀비를 처치하면 체력을 회복합니다 (초당 최대 12).': 'Melee kills restore health (up to 12 per second).',
  신속: 'Fleet Foot', '이동 속도가 증가합니다.': 'Increases movement speed.',
  강인함: 'Toughness', '최대 체력 +20, 현재 체력도 20 회복합니다.': '+20 max health and heals 20.',
  '응급 치료': 'First Aid', '체력을 30 회복합니다. 반복 획득 가능.': 'Heals 30 health. Can be taken repeatedly.',
  '방탄 장비': 'Body Armor', '받는 피해가 줄어듭니다.': 'Reduces damage taken.',
  '시체 폭발': 'Corpse Blast', '처치한 좀비가 확률로 터져 주변 2.5m 안 적에게 45 피해 (폭발로 죽은 좀비는 다시 터지지 않음 · 보스 제외).': 'Killed infected may explode, dealing 45 damage within 2.5m (blast kills do not chain; not bosses).',
  '전격 탄': 'Shock Rounds', '총알이 맞힌 적 주변 4m 안 2마리에게 전기가 튀어 그 피해의 40%를 줍니다.': 'Bullet hits may arc to 2 enemies within 4m for 40% of the damage.',
  '방어 구체': 'Guardian Orbs', '몸 주위를 도는 빛 구체. 닿은 적에게 20 피해를 주고 밀쳐냅니다 (같은 적은 0.5초마다).': 'Glowing orbs circle you, dealing 20 damage and pushing back enemies they touch (each enemy every 0.5s).',
  '지원 포탑': 'Support Turret', '웨이브가 시작될 때마다 옆에 센트리건이 자동으로 설치됩니다 (25초, 구매 여부와 무관).': 'A sentry gun deploys next to you at the start of every wave (25s, no purchase needed).',
  '드론 과급': 'Drone Overclock', '전투 드론의 발사 속도가 빨라집니다 (드론을 들고 출격했을 때만 등장).': 'Increases combat drone fire rate (only offered when you brought the drone).',
  '연속 처치': 'Kill Streak', '3초 안에 이어서 처치할 때마다 총기 공격력이 쌓입니다 (최대 10번, 3초 동안 처치가 없으면 초기화).': 'Each kill within 3s of the last stacks gun damage (up to 10; resets after 3s without a kill).',
  '흡혈 탄': 'Leech Rounds', '총으로 좀비를 처치하면 체력을 회복합니다 (초당 최대 10).': 'Gun kills restore health (up to 10 per second).',
  자석: 'Magnet', '경험치 획득 범위가 넓어집니다.': 'Increases XP pickup range.',
  '경험치 증폭': 'Fast Learner', '획득 경험치가 증가합니다.': 'Increases XP gained.',
  // 무기
  'P9 권총': 'P9 Pistol', '정확한 보조 무기 · 누르고 있으면 연사 · 빠른 재장전': 'Accurate sidearm · hold to keep firing · fast reload',
  '근거리 고연사 · 이동 사격에 유리 · 멀수록 약함': 'High fire rate up close · good on the move · weak at range',
  'AR-12 돌격소총': 'AR-12 Assault Rifle', '균형 잡힌 화력 · 중거리 전투': 'Balanced firepower · mid-range fighting',
  'Bulldog 샷건': 'Bulldog Shotgun', '산탄 8발 · 2마리 관통 · 근거리 무리 처리': '8 pellets · pierces 2 · clears crowds up close',
  '탄창 100발 · 1마리 관통 · 무리 상대 지속 화력': '100-round mag · pierces 1 · sustained fire vs. hordes',
  중거리: 'Mid range', '근 · 중거리': 'Short–mid range', '중 · 원거리': 'Mid–long range', 근거리: 'Short range',
  '빠른 찌르기 · 좁은 범위 · 위기 대응': 'Quick stabs · narrow reach · emergency tool',
  '균형 잡힌 넓은 베기': 'Balanced wide slashes',
  '넓은 휘두르기 · 최대 4마리 · 강한 넉백': 'Wide swings · up to 4 targets · heavy knockback',
  '느리지만 강력한 내려치기': 'Slow but devastating chops',
  'Magnum 리볼버': 'Magnum Revolver', '한 발 95 · 1마리 관통 · 느리지만 강한 권총': '95 per shot · pierces 1 · slow but powerful handgun',
  'Hawk 지정사수 소총': 'Hawk Marksman Rifle', '한 발 120 · 2마리 관통 · 먼 거리 정밀 사격': '120 per shot · pierces 2 · precise long-range fire',
  'Havoc 자동 샷건': 'Havoc Auto Shotgun', '산탄 6발 연사 · 1마리 관통 · 근거리 제압': '6-pellet auto fire · pierces 1 · close-range suppression',
  원거리: 'Long range',
  '빠르고 넓은 베기 · 최대 3마리': 'Fast wide slashes · up to 3 targets',
  '아주 느린 강타 · 최대 4마리 · 날려 보냄': 'Very slow smashes · up to 4 targets · sends them flying',
  // 맵
  '폐허 도시': 'Ruined City', '넓은 도로와 교차로, 폐차와 무너진 건물. 모든 무기를 고르게 쓸 수 있는 기본 지역.': 'Wide roads and intersections, wrecked cars and collapsed buildings. A balanced area where every weapon works.',
  '넓은 개방 공간': 'Wide open spaces', '도로를 따라 긴 사선': 'Long sightlines down the roads', '폐차 · 바리케이드 엄폐': 'Cover: wrecks · barricades', '환경: 전기 스파크': 'Hazard: electric sparks', '전기 스파크': 'Electric sparks',
  폐공장: 'Abandoned Factory', '창고와 컨테이너 사이 좁은 통로, 우회로가 많은 중앙 작업장. 샷건과 근접 무기가 빛나는 지역.': 'Narrow lanes between warehouses and containers around a central yard full of detours. Shotguns and melee shine here.',
  '좁은 진입로 · 여러 우회로': 'Narrow entries · many detours', '근거리 전투가 잦음': 'Frequent close-quarters fights', '컨테이너 · 설비 엄폐': 'Cover: containers · machinery', '환경: 증기 분출': 'Hazard: steam vents', '증기 분출': 'Steam vents',
  폐병원: 'Abandoned Hospital', '응급실 앞 주차장과 의료 천막. 시야가 막히고 여러 방향에서 적이 다가온다. 스피터를 조심할 것.': 'The ER parking lot and medical tents. Blocked sightlines, enemies from every direction. Watch out for Spitters.',
  '복잡한 장애물 · 제한된 시야': 'Cluttered obstacles · limited vision', '여러 방향의 접근로': 'Approaches from many directions', '원거리 적의 위협 증가': 'More ranged threats', '환경: 감염 구역': 'Hazard: infected zones', '감염 구역': 'Infected zone',
  // 좀비
  워커: 'Walker', 러너: 'Runner', 탱커: 'Tank', 스피터: 'Spitter', '폭발 좀비': 'Exploder',
  '빠른 추적': 'Fast pursuit', '짧은 가속 (돌진 전 웅크림)': 'Short bursts (crouches before dashing)',
  '높은 체력': 'High health', '넉백 저항 80%': '80% knockback resistance', '강한 내려치기 (바닥 범위 표시)': 'Heavy slam (marked on the ground)',
  '원거리 독성 투사체': 'Ranged toxic spit', '거리 유지 · 후퇴': 'Keeps distance · retreats',
  '근접 시 1.2초 후 자폭 (반경 4)': 'Self-destructs 1.2 s after closing in (radius 4)', '먼저 처치하면 폭발 없음': 'No explosion if killed first',
  'A 근접 강타': 'A: melee smash', 'B 돌진': 'B: charge', 'C 지면 강타': 'C: ground slam', '체력 50% 이하 2페이즈': 'Phase 2 below 50% health',
  '엘리트: 체력 3배 · 피해 1.5배 · 경험치 5배': 'Elite: 3× health · 1.5× damage · 5× XP',
  // 모드
  '무한 생존': 'Endless Survival', '60초 웨이브 · 5웨이브마다 보스 · 최대한 오래 살아남기': '60-second waves · a boss every 5 waves · survive as long as you can',
  '승리 조건 없음': 'No win condition', '난이도 선택 가능': 'Choose your difficulty', '생존 시간 · 웨이브 · 처치 기록': 'Records survival time · wave · kills',
  '10웨이브 도전': '10-Wave Challenge', '웨이브 10 최종 보스를 처치하면 승리': 'Defeat the final boss on wave 10 to win',
  '웨이브 5 보스 · 웨이브 10 최종 보스': 'Boss on wave 5 · final boss on wave 10', '최종 보스를 실제로 처치해야 승리': 'You must actually kill the final boss', '클리어 여부 · 최단 클리어 시간 기록': 'Records clears · fastest clear time',
  하드코어: 'Hardcore', '무한 생존 + 시작 체력 70% · 적 피해 ×1.25 · 회복 감소 · 크레딧 ×3': 'Endless + 70% starting health · enemy damage ×1.25 · less healing · credits ×3',
  '난이도 "어려움" 고정 (생성 · 특수 비율)': 'Difficulty locked to "Hard" (spawns · specials)', '시작 체력 70% · 적 피해 ×1.25': '70% starting health · enemy damage ×1.25', '보스 회복 50% · 엘리트 회복 40%': 'Boss healing 50% · elite healing 40%', '크레딧 ×3 (어려움 ×1.8)': 'Credits ×3 (Hard ×1.8)',
  // 난이도 · 그래픽 · 조작
  쉬움: 'Easy', 보통: 'Normal', 어려움: 'Hard',
  '좀비 피해 -35% · 생성량 감소 · 특수 좀비 적음': 'Zombie damage -35% · fewer spawns · fewer specials',
  '기본 밸런스': 'Standard balance',
  '좀비 피해 +30% · 특수 좀비 증가 · 생성 간격 -12% · 크레딧 ×1.8': 'Zombie damage +30% · more specials · spawns 12% faster · credits ×1.8',
  높음: 'High', 낮음: 'Low',
  자동: 'Auto', 터치: 'Touch', '키보드·마우스': 'Keyboard & mouse',
});

/** 필드를 "읽을 때 번역" getter 로 (문자열 · 문자열 배열) */
function localize(obj: object, fields: string[]): void {
  for (const f of fields) {
    const d = Object.getOwnPropertyDescriptor(obj, f);
    if (!d || !('value' in d)) continue;
    const v = d.value as unknown;
    if (typeof v === 'string') Object.defineProperty(obj, f, { get: () => tr(v), enumerable: true, configurable: true });
    else if (Array.isArray(v)) Object.defineProperty(obj, f, { get: () => v.map((x) => (typeof x === 'string' ? tr(x) : x)), enumerable: true, configurable: true });
  }
}

for (const r of Object.values(RARITY_INFO)) localize(r, ['label']);
for (const u of UPGRADES) localize(u, ['name', 'description']);
for (const g of Object.values(GUNS)) localize(g, ['name', 'role', 'rangeLabel']);
for (const m of Object.values(MELEE)) localize(m, ['name', 'role']);
for (const m of Object.values(MAPS)) {
  localize(m, ['title', 'description', 'features']);
  localize(m.event, ['name']);
}
for (const e of Object.values(ENEMY_TYPES)) localize(e, ['name', 'abilities']);
for (const z of Object.values(ZOMBIE_TYPES)) localize(z, ['name', 'abilities']);
for (const m of Object.values(MODES)) localize(m, ['title', 'desc', 'rules']);
for (const d of Object.values(DIFFICULTIES)) localize(d, ['label', 'desc']);
for (const q of Object.values(QUALITY_PRESETS)) localize(q, ['label']);
for (const k of Object.keys(CONTROL_MODES) as (keyof typeof CONTROL_MODES)[]) {
  const v = CONTROL_MODES[k];
  Object.defineProperty(CONTROL_MODES, k, { get: () => tr(v), enumerable: true, configurable: true });
}
