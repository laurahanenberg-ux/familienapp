import { defineConfig } from 'vite';

// Relative Pfade, damit die App unter https://<name>.github.io/<repo>/ läuft
export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true }
});
