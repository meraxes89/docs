import { defineConfig } from 'vite';

// base './' keeps asset URLs relative so the build works identically at
// https://<user>.github.io/docs/flower/ or any custom domain root.
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: {
    target: 'es2020',
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    reportCompressedSize: true,
    minify: 'esbuild',
  },
});
