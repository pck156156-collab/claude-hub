# 4차 보스 에셋 칸 (비어 있으면 임시 구현)

이 폴더에 아래 이름의 파일을 넣고 빌드하면 게임이 **자동으로** 씁니다. 없는 파일은 지금처럼 임시(기존 보스 모델 색 · 체형 변경, 기존 동작 재사용)로 동작합니다.
한 파일을 못 읽어도 나머지와 게임은 그대로 동작합니다 (콘솔 경고만).

| 파일 | 내용 | 만드는 법 |
|---|---|---|
| `anims.glb` | 새 보스 동작 묶음 | `node scripts/convert-boss4-anims.mjs . <FBX 폴더> src/assets/models/boss.glb src/assets/models/boss4/anims.glb` |
| `brute.glb` · `reaper.glb` · `plague.glb` | 유형별 보스 모델 (Mixamo 뼈 이름 스킨 메시, 텍스처 포함) | Mixamo 캐릭터 FBX(With Skin) → GLB 변환 |

- 모델을 넣으면 그 유형은 색 · 체형 임시 변경을 끄고, 기존 보스 동작 + anims.glb 동작을 그 뼈대로 옮겨 씁니다.
- 동작 FBX 파일 이름과 타격 시각(hits.json)은 `scripts/convert-boss4-anims.mjs` 머리말 참고.
- Mixamo 원본 FBX 는 저장소에 넣지 않습니다 (변환 결과 GLB 만).

현재 들어 있는 파일: `reaper.glb` · `plague.glb` · `anims.glb` (Higgsfield 생성, 만든 방법은 `BOSS_ASSETS.md` 의 'Higgsfield 적용'). GLB 동작은 같은 변환 스크립트에 `<이름>.glb` 로 넣으면 됩니다.
