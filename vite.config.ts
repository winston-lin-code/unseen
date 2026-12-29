/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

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
  },
});
