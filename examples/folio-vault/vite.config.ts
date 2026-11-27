import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      'drive-kv/react/styles.css': path.resolve(repoRoot, 'ui/react/styles.css'),
      'drive-kv/react/hooks': path.resolve(repoRoot, 'ui/react/hooks/index.ts'),
      'drive-kv/react/components': path.resolve(repoRoot, 'ui/react/components/index.ts'),
      'drive-kv/react': path.resolve(repoRoot, 'ui/react/index.ts'),
      'drive-kv': path.resolve(repoRoot, 'src/index.ts'),
    },
  },
  server: {
    port: 5173,
    fs: {
      allow: [repoRoot],
    },
  },
});
