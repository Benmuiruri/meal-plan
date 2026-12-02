import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  // GitHub Pages serves the site from /meal-plan/
  base: '/meal-plan/',
  plugins: [svelte()],
  build: { rollupOptions: { input: 'app.html' } },
  // tests/app.test.mjs belongs to the old page and runs with `npm run test:old`
  test: { include: ['src/**/*.test.js'] },
});
