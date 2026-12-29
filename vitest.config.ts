import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          // Real browsers and servers
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // These need Docker and Java, or only start other modules; the live workflow and the CLI tests run them
      exclude: ['src/cli.ts', 'src/adapters/healenium/upstream.ts', 'src/models/types.ts'],
      reporter: ['text', 'html', 'json-summary'],
      thresholds: {
        lines: 80,
        branches: 75,
        // The code that decides what the published numbers are
        'src/metrics/**': { lines: 100, branches: 100, functions: 100 },
        'src/classification/**': { lines: 95, branches: 90, functions: 100 },
        'src/verification/**': { lines: 95, branches: 90, functions: 100 },
      },
    },
  },
});
