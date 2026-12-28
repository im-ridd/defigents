import { baseConfig } from '@defigents/config/eslint';
import { defineConfig } from 'eslint/config';

export default defineConfig(baseConfig(import.meta.dirname), {
  // The pure packages: no I/O outside their tests (the tests read recorded fixtures).
  files: ['packages/core/src/**/*.ts', 'packages/strategies/src/**/*.ts', 'packages/eye-test/src/**/*.ts'],
  ignores: ['**/*.test.ts', '**/*.test-support.ts'],
  rules: {
    'no-restricted-imports': ['error', { patterns: [{ regex: '^node:', message: 'Pure package: no Node APIs.' }] }],
  },
});
