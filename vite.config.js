import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';

export default defineConfig({
  // GitHub Pages serves the site from /meal-plan/
  base: '/meal-plan/',
  // svelteTesting makes tests load Svelte's browser build and unmounts components after each test
  plugins: [svelte(), svelteTesting()],
  test: {
    include: ['src/**/*.test.js'],
    // jsdom makes Svelte compile for the browser; in node, $state is a plain object
    environment: 'jsdom',
    setupFiles: ['src/test-setup.js'],
  },
});
