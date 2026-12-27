# 4차 BOSS EVOLUTION — 에셋 요구 목록 · 애니메이션 교체 설계

현재 보스 3종(BRUTE · REAPER · PLAGUE)과 전술 보급품 5종은 **새 에셋 없이** 동작합니다.
아래 표에서 "보유 = 임시"인 항목은 기존 에셋을 재사용하거나 코드로 만든 **임시 구현**이며, 최종 에셋이 아닙니다.
이번 작업에서 새로 받은 에셋은 없습니다. 라이선스가 확인된 에셋(CC0 · 직접 제공 · Mixamo 처럼 게임 사용이 허락된 것)만 넣습니다.
Mixamo 원본 FBX 는 저장소에 넣지 않고, 변환한 동작 데이터(GLB)만 넣습니다.

## 1. 에셋 요구 표

| 에셋 이름 | 용도 | 보유 여부 | 추가 필요 여부 | 형식 | 우선순위 |
|---|---|---|---|---|---|
| BRUTE 모델 | 돌진형 보스 | 보유 (기존 `boss.glb` 그대로) | 선택 (체형 구분을 더 원하면) | GLB (스킨 · 텍스처 1~2장) | 낮음 |
| REAPER 모델 | 근접 연속 공격형 보스 | **적용** — Higgsfield 생성 (낫 팔 · 보랏빛, `boss4/reaper.glb`) | **필요** | GLB, 같은 Mixamo 뼈대(23 관절)면 동작 그대로 사용 | 높음 |
| PLAGUE 모델 | 독성 원거리형 보스 | **적용** — Higgsfield 생성 (녹색 독주머니, `boss4/plague.glb`) | **필요** | GLB, 같은 뼈대 권장 | 높음 |
| 돌진 준비 동작 | BRUTE 돌진 전 몸을 숙이고 방향 잡기 | **적용** — Crouch_Charge_and_Throw | 필요 | Mixamo FBX → GLB (제자리) | 중간 |
| 돌진 동작 | BRUTE 직선 돌진 | 보유 — `BossRun` (배속 조정) | 선택 | — | 낮음 |
| 지면 강타 동작 | BRUTE 양팔 들어 내려치기 | **적용** — Higgsfield 동작 Charged_Ground_Slam (`BossSlam`) | **필요** | Mixamo FBX → GLB, 타격 프레임 표시 | 높음 |
| 연속 베기 1 · 2 · 3 | REAPER 좌 · 우 · 정면 강타 | **적용** — Left_Slash · Reaping_Swing · Sword_Judgment | **필요** (3동작 또는 3타 콤보 1개) | Mixamo FBX → GLB | 높음 |
| 도약 준비 동작 | REAPER 웅크림 | **적용** — Jump_and_Slam_Back_Down 앞 구간 | 필요 | Mixamo FBX → GLB | 중간 |
| 도약 · 공중 동작 | REAPER 점프 | **적용** — Jump_and_Slam_Back_Down 공중 구간 + 코드 포물선 | 필요 | Mixamo FBX → GLB (루트 높이는 게임이 정함) | 중간 |
| 착지 동작 | REAPER 착지 충격 · 빈틈 | **적용** — Jump_and_Slam_Back_Down 뒤 구간 | 필요 | Mixamo FBX → GLB | 중간 |
| 독성 공격 동작 | PLAGUE 독 뱉기 | **적용** — Charged_Spell_Cast (`PlagueSpit`) | 필요 | Mixamo FBX → GLB | 중간 |
| 독 장판 생성 동작 | PLAGUE 몸 부풀리기 | **적용** — mage_soell_cast (`PlaguePool`) | 선택 | Mixamo FBX → GLB | 낮음 |
| 2페이즈 분노 동작 | 페이즈 전환 포효 | 보유 — `BossScream` 재사용 | 선택 | — | 낮음 |
| 피격 동작 | 보스 피격 반응 | 없음 — 코드 반동 · 섬광으로 대체 | 선택 | Mixamo FBX → GLB | 낮음 |
| 사망 동작 | 보스 사망 | 없음 — 래그돌로 대체 (기존) | 선택 | Mixamo FBX → GLB | 낮음 |
| EMP 수류탄 모델 | 투척 표시 | 보유 — 직접 만든 저폴리 모델 (몸통 · 파란 띠 · 안전핀, 텍스처 없음) | 선택 | — | 낮음 |
| 메디킷 모델 | (즉시 사용, 화면에 안 보임) | 없음 | 선택 | GLB | 낮음 |
| 보호막 생성기 모델 | (즉시 사용) | 없음 — 파란 충격파만 | 선택 | GLB | 낮음 |
| 유인 장치 모델 | 투척 · 바닥 설치 표시 | 보유 — 직접 만든 저폴리 모델 (받침 · 기둥 · 장치 · 안테나 · 깜빡이는 등) | 선택 | — | 낮음 |
| 소이탄 모델 | 투척 표시 | 보유 — 직접 만든 저폴리 모델 (붉은 통 · 목 · 불붙은 끝) | 선택 | — | 낮음 |
| 전술 보급품 아이콘 5종 | HUD · 터치 버튼 · 선택 화면 | 보유 — 직접 그린 SVG (`src/ui/Icons.ts`) | 아니요 | SVG (코드 안) | — |
| 업적 훈장 아이콘 6종 + 잠금 | 업적 탭 | 보유 — 직접 그린 SVG 훈장 (`src/ui/Icons.ts`) | 아니요 | SVG (코드 안) | — |
| 바닥 경고 표시 | 원 · 직선 · 부채꼴 · 착지 지점 · 독성 지역 | 보유 — 코드 생성(재사용 메시 24개) | 아니요 | — | — |
| 충격파 · 먼지 · 폭발 | 강타 · 착지 · EMP · 소이탄 | 보유 — 기존 이펙트 재사용 | 아니요 | — | — |
| 독 장판 · 화염 지대 표시 | 지속 위험 지역 | **임시** — 반투명 원판 (입자 없음) | 선택 (텍스처 1장이면 충분) | PNG 256×256 | 낮음 |

## 2. 애니메이션 교체 설계 (Mixamo FBX/GLB 가져오기)

- **뼈대 매핑**: 보스는 Mixamo 표준 23 관절(Hips · Spine · Spine1 · Spine2 · Neck · Head · 좌우 Shoulder/Arm/ForeArm/Hand/UpLeg/Leg/Foot/ToeBase).
  Mixamo 에서 같은 캐릭터(또는 같은 뼈 이름)로 받은 FBX 는 `scripts/convert-boss-swipe-hf.mjs` 와 같은 방식으로 보스 뼈대에 옮겨 GLB 로 저장한다
  (뼈마다 월드 기준 자세 차이를 보정 → 다른 체형에도 그대로 맞음).
- **리타게팅**: 일반 좀비(Polyart 10종)는 `src/enemies/Retarget.ts` 가 불러올 때 옮긴다. 새 보스 모델이 같은 뼈 이름이면 코드 수정 없이 동작이 붙는다.
- **루트 모션**: 변환 때 엉덩이의 앞뒤 · 좌우 이동을 없앤다(제자리). 이동 · 도약 높이는 게임 코드가 정한다 → 판정 위치와 모델 위치가 어긋나지 않음.
- **타이밍**: 각 동작의 타격 프레임(초)을 `ZombieModels.ts` 의 `BOSS_HIT` 에 적으면, 패턴 준비 시간(2페이즈 단축 포함, `bossHitTime`)에 맞춰 재생 속도를 자동 조절한다
  → 새 동작으로 바꿔도 "손이 닿는 순간 = 피해 판정" 이 유지된다.
- **동작 이름 연결**: `ZombieModels.bossClip()` 의 특수 행동 → 동작 이름 표만 바꾸면 된다
  (예: `slash1: 'BossSwipe'` → 새 동작 이름). 임시 동작과 최종 동작은 이 표 한 곳에서만 갈린다.
- **기존 동작 보존**: 기존 6개 보스 동작 · BossSwipeHF · 일반 좀비 동작 · 주인공 동작은 건드리지 않았다.

## 3. 보스 모델 · 동작 받는 방법

### 확인한 무료(CC0) 출처
- Quaternius "Ultimate Monsters" · "Zombie Apocalypse Kit" (CC0): 캐릭터가 **귀여운 만화풍**(큰 눈 · 둥근 몸)이라 QUARANTINE 의 공포 분위기 · Polyart 좀비와 맞지 않음.
  또 배포처(Google Drive)가 이 환경에서 "다운로드 한도 초과"로 막혀 받지 못함 → 사용하지 않음.
- 결론: 지금 보스(BRUTE)와 같은 계열인 **Mixamo** 가 가장 잘 맞음. Mixamo 는 Adobe 로그인이 필요해서 직접 받아 주셔야 함.

### 받을 것 (Mixamo, 각 동작은 FBX Binary · 30fps · **Without Skin** · 가능하면 **In Place**)
검색어는 후보입니다 — Mixamo 에서 미리보기로 골라 주세요. 파일 이름만 아래처럼 바꿔 주시면 됩니다.

| 파일 이름 | 쓰는 곳 | Mixamo 검색어 후보 | 우선 |
|---|---|---|---|
| `boss_slam.fbx` | BRUTE 지면 강타 | "Mutant Punch", "Standing Melee Attack Downward", "Jump Attack" | 높음 |
| `reaper_slash1.fbx` · `reaper_slash2.fbx` · `reaper_slash3.fbx` | REAPER 좌 · 우 · 정면 강타 | "Zombie Attack", "Mutant Swiping", "Standing Melee Combo Attack" | 높음 |
| `reaper_leap_prep.fbx` · `reaper_leap.fbx` · `reaper_land.fbx` | REAPER 도약 | "Mutant Jump Attack", "Mutant Jumping" (한 파일이면 그대로 보내 주시면 나눠 씀) | 중간 |
| `plague_spit.fbx` | PLAGUE 독 뱉기 | "Zombie Scream", "Mutant Roaring" | 중간 |
| `plague_pool.fbx` | PLAGUE 장판 생성 | "Mutant Flexing Muscles", "Zombie Scream" | 낮음 |
| `boss_charge_prep.fbx` · `boss_charge_recover.fbx` · `boss_roar.fbx` | BRUTE 돌진 준비 · 회복 · 2페이즈 포효 | "Mutant Roaring", "Zombie Scream", "Out Of Breath" | 낮음 |
| `hits.json` (선택) | 타격 시각(초) | 예: `{ "boss_slam": 1.2 }` — 없으면 제가 영상으로 맞춤 | — |

모델 (FBX Binary · **With Skin** · T-pose):

| 파일 이름 | 후보 (Mixamo 캐릭터) | 느낌 |
|---|---|---|
| `reaper.fbx` | "Nightshade J Friedrich", "Vampire A Lusth" | 마르고 큰 · 긴 팔 |
| `plague.fbx` | "Parasite L Starkie", "Warrok W Kurniawan" | 크고 넓은 · 부푼 몸 |

받은 파일은 zip 으로 올려 주시면 변환(`scripts/convert-boss4-anims.mjs`) · 모델 GLB 변환 · 타격 시각 맞춤 · 테스트까지 제가 합니다.

### 끼워넣기 구조 (확인됨)
- `src/assets/models/boss4/` 에 `anims.glb` · `brute.glb` · `reaper.glb` · `plague.glb` 를 넣으면 자동 사용, 없으면 임시 구현 (README 참고).
- 확인: 'Mutant Swiping' 을 `reaper_slash3` 이름으로 변환해 넣었을 때 REAPER 3타가 새 동작으로 바뀜 ·
  기존 보스 모델을 `plague.glb` 로 넣었을 때 그 유형만 새 모델(색 · 체형 임시 변경 꺼짐) · 메시 없는 파일은 거부되고 임시 모델로 동작.
  (시험용 파일은 확인 후 지움 — 지금 칸은 비어 있음)

## 4. 받은 에셋 기록

- 새로 받은 외부 에셋: **없음**. 아이콘 11종 · 보급품 모델 3종은 이 프로젝트에서 직접 만든 것.

## Higgsfield 적용 (5차)

- 모델: 콘셉트 이미지(Seedream) → 이미지→저폴리 3D(약 9,500 삼각형, Mixamo 뼈대, 2.4 m) → `mixamorig:` 접두어 제거 · 텍스처 1024 JPEG 로 줄임
- 동작: 3D 리깅 + 동작 라이브러리(id 127 · 88 · 97 · 99 · 102 · 382 · 125 · 129) GLB → `scripts/convert-boss4-anims.mjs` (GLB 입력 · Meshy 척추 이름 · 구간 자르기 지원) → `boss4/anims.glb`. 구간 · 타격 시각은 손 속도 · 높이 분석으로 정함 (BossSlam 0.88 · ReaperSlash1 0.6 · ReaperSlash2 0.6 · ReaperSlash3 1.05 · PlagueSpit 0.65 · PlaguePool 0.65 초)
- 추가: BRUTE 모델(갑옷 · 붉은 피부, `boss4/brute.glb`), 돌진 준비 Crouch_Charge_and_Throw(398) · 돌진 회복 Mummy_Stagger_inplace(650) · 도약 준비 / 착지 = 도약 동작(382)의 앞 · 뒤 구간. 보스 동작 12종 모두 새 동작
- 되돌리기: `boss4/brute.glb` 를 지우면 BRUTE 는 원래 `boss.glb`
