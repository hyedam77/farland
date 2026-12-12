import { defineConfig } from 'vite';

// base './' 덕분에 GitHub Pages 같은 하위 경로에서도 그대로 열린다.
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 2000 },
});
