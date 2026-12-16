/// <reference types="vitest/config" />
import { existsSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';

/** Put your own tracks in `public/music` to hear them on the ride. Git ignores that folder. */
const music = existsSync('public/music') ? readdirSync('public/music').filter((name) => /\.(mp3|ogg|m4a)$/i.test(name)) : [];

// Built as a static site that can also live under a sub-path (e.g. GitHub Pages).
export default defineConfig({
  base: './',
  define: { MUSIC_FILES: JSON.stringify(music) },
  // Without this, Vite climbs to the config of a project around this folder.
  css: { postcss: {} },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
