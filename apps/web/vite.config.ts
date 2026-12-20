import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths so the same build works on an own domain and inside the itch.io embed.
  base: './',
  build: {
    target: 'es2023',
    sourcemap: true,
    chunkSizeWarningLimit: 4096,
  },
  worker: {
    format: 'es',
  },
});
