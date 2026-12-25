import { defineConfig } from 'vite';
import { startSettings } from './src/shared/settings.ts';

const { port } = await startSettings();
// changeOrigin sends the server's own Host; the server only answers loopback hostnames.
const app = { target: `http://127.0.0.1:${port}`, changeOrigin: true };

export default defineConfig({
  root: 'src/web',
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    // Fixed, because the server accepts changes from this origin under `npm run dev`
    // (DEV_PORT in src/server/app.ts).
    port: 5173,
    strictPort: true,
    // Everything the server answers besides the page itself. The slash at the end matters:
    // '/api' would also match the page's own module, /api.ts.
    proxy: { '/api/': app, '/tiles/': app },
  },
});
