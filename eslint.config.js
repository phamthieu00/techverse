import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const otherDomains = {
  group: ['@techverse/domain-*', '!@techverse/domain-contracts'],
  message: 'Depend on @techverse/domain-contracts, never on a specific domain.',
};

export default defineConfig(
  globalIgnores(['**/dist/**', '**/node_modules/**', 'apps/api/**', 'bin/**', 'coverage/**']),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // Shared platform code must stay ignorant of individual domains and of the app.
    files: ['packages/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            otherDomains,
            { group: ['@techverse/web', '@techverse/missions'], message: 'Packages must not import the app or mission data.' },
          ],
        },
      ],
    },
  },
  {
    // Domains are independent of each other and describe content, not platform UI.
    files: ['domains/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            otherDomains,
            {
              group: ['@techverse/world-map', '@techverse/learning-engine', '@techverse/web', '@techverse/missions'],
              message: 'Domains provide data through the contracts; they do not import platform UI.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs', '*.config.{js,ts}', 'apps/web/vite.config.ts'],
    languageOptions: { globals: globals.node },
  },
);
