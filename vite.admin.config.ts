import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

// Separate build target strictly for the private GOOD PREDICTOR ADMIN Control Centre.
// Outputs to dist-admin/ — completely isolated from the public client bundle in dist/.
export default defineConfig({
  root: path.resolve(__dirname, 'admin'),
  publicDir: path.resolve(__dirname, 'public'),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: path.resolve(__dirname, 'dist-admin'),
    emptyOutDir: true,
    sourcemap: false,
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  server: {
    port: 3001,
    host: '0.0.0.0',
    fs: {
      allow: [path.resolve(__dirname)],
    },
  },
});
