import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  base: '/',
  publicDir: false,
  resolve: {
    alias: {
      'three/addons': 'three/examples/jsm',
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    assetsDir: 'bundle',
    target: 'es2020',
    sourcemap: false,
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'three-vendor': ['three', 'three/examples/jsm/utils/BufferGeometryUtils.js'],
          'world-core': [
            './js/env/index.js',
            './js/terrain/index.js',
            './js/buildings/index.js',
            './js/characters/index.js',
            './js/nature/index.js',
            './js/props/index.js',
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8080',
      '/ws': { target: 'ws://127.0.0.1:8080', ws: true },
      '/world': 'http://127.0.0.1:8080',
      '/shared': 'http://127.0.0.1:8080',
      '/assets': 'http://127.0.0.1:8080',
    },
  },
});
