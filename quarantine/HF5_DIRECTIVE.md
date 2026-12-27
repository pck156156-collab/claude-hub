# 5차 지시서 요약 — Higgsfield 그래픽 · 3D 에셋 고도화

원문은 사용자가 대화로 준 "QUARANTINE — HIGGSFIELD GRAPHICS UPGRADE 5차 통합 개발 지시서". 작업 기준:

- 기존 게임 · 시스템 유지, 부족한 곳만 개선. 게임에 실제로 들어가 동작하는 GLB 만 완료로 친다
- 진행 순서: 1) 전설 방탄조끼 → 2) 전설 헬멧 · 배낭 (같은 방식 재사용) → 3) 보스 1종 → 4) 환경 소품 3종(도시 · 공장 · 병원 1종씩) → 5) 결과가 좋을 때만 확대
- 장비: 착용하면 실제 3D 외형이 바뀜, 리깅 · 동작 유지, 걷기 · 사격 · 재장전 중 위치 유지, 상점 미리보기 = 전투 화면, 능력치 유지, 몸이 뚫고 나오지 않게. 관절 변형 필요한 것은 스킨드 메시 우선
- 전술 보급품: 3D 모델과 UI 아이콘 디자인 통일, 쿼터뷰에서 구분 쉽게
- 애니메이션: 기존 유지 우선, GLB/FBX 뼈 동작만 인정, 품질 낮으면 기존 유지
- 공통 아트 디렉션: Dark tactical post-apocalyptic zombie survival. Desaturated military colors, weathered metal, realistic fabric, damaged armor, infected organic materials, grounded survival horror aesthetics. Avoid cartoonish proportions, excessive neon colors, toy-like surfaces, unrealistic glossy materials and unnecessary decorations.
- 프롬프트: 에셋 종류 · 형태/비율 · 소재 · 색 · 스타일 · 포함 요소 · 제외 요소 · 모바일 최적화 조건 (영어). 생성 후 삼각형 수 · 텍스처 측정, 필요하면 최적화
- 모바일: 삼각형 · 텍스처 · 드로우콜 · 재질 · 뼈 · 클립 · 메모리 · 로딩 · FPS 비교
- 보고: 분석 · 우선순위 · 제작 에셋 · 프롬프트 · 경로 · 적용 결과 · 동작 호환 · 장비 외형 · 전후 비교 · 성능 · 라이선스 · 미완성 항목. 하지 않은 테스트를 통과라고 하지 않는다

## 결과 (2026-12-27)

| 항목 | 내용 | 확인 |
|---|---|---|
| 장비 14종 | 헬멧 4 (안전모 · 전술 · 야간투시 · 격리부대), 조끼 5 (경량 · 경찰 · 플레이트 · 중장갑 · 격리부대), 배낭 5 (낡은 · 등산 · 군용 · 무전 · 산소) — `src/assets/models/gear/*.glb`, 각 1.3k~3.7k 삼각형 · 텍스처 512 | 캡처 (정면 · 옆 · 뒤, 걷기 · 사격 · 재장전), S37 |
| 부착 방식 | 조끼 = 가장 가까운 몸 정점의 뼈 가중치를 옮긴 스킨 메시 (몸 표면 + 1.8 cm 밖으로 밀어냄), 헬멧 = 머리 뼈, 배낭 = 몸통 뼈 | S37: 움직이는 동안 조끼 정점 이동 ≤ 4.1 cm, 헬멧 0 |
| 맵 소품 3종 | 도시 쓰레기 컨테이너 · 공장 발전기 · 병원 들것, 맵마다 4곳 (충돌 포함) | 캡처 |
| 전술 아이콘 14종 | `src/assets/icons/tac_*.webp` | S31 · S37 |
| 주인공 | Higgsfield 모델 → 기존 뼈대, 손 길이 줄임 | 캡처 |
| 성능 (SwiftShader, 모바일 저품질) | 대기 33.7 → 28.1 fps, 60마리 15.3 → 13.3 fps, 삼각형 47k → 58k, 그리기 호출 53 → 52 | perf.cjs |
| 되돌리기 | `?hero=old` · `?gear=old` · `?props=old` · `?icons=old` | S37 (`?gear=old&hero=old`) |
