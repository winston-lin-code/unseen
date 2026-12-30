/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

/** Tests that spawn a real 20 Hz server. They run after the CPU-bound unit tests, not alongside them. */
const LIVE_SERVER_TESTS = ['tests/**/*-websocket.test.ts', 'tests/room-integration.test.ts', 'tests/snapshot-compression.test.ts'];

export default defineConfig({
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
  },
  test: {
    // Rule tests use the authored 60x44 coordinates; tests/map-scale.test.ts covers the spread layout.
    env: { UNSEEN_LAYOUT_SCALE: '1' },
    projects: [
      {
        extends: true,
        test: { name: 'unit', include: ['tests/**/*.test.ts'], exclude: LIVE_SERVER_TESTS, sequence: { groupOrder: 0 } },
      },
      {
        extends: true,
        test: { name: 'live-server', include: LIVE_SERVER_TESTS, sequence: { groupOrder: 1 } },
      },
    ],
  },
});
