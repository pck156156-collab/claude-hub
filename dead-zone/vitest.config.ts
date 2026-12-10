import { defineConfig } from 'vitest/config';

// 단위 테스트: 게임 규칙(피해 · 능력치 · 레벨 · 보상 · 웨이브 · 근접 타겟팅)만, 브라우저 · WebGL 없이 Node 에서 실행
export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
