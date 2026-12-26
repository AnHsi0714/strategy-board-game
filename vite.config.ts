import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 開局要等選角畫面結束才建立遊戲狀態，main.ts 用到 top-level await
  build: { target: 'es2022' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
