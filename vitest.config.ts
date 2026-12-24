import { defineConfig } from 'vitest/config';

const roots = '{apps/web,packages/*,domains/*,missions}';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: [`${roots}/src/**/*.test.ts`],
          // Some tests simulate every configuration of a lab. That takes well under a second alone,
          // but many times longer while all the other files compete for the same cores.
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: [`${roots}/src/**/*.test.tsx`],
          setupFiles: ['./vitest.setup.ts'],
        },
      },
    ],
  },
});
