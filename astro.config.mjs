import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'static',
  server: { host: '127.0.0.1', port: 4321 },
  devToolbar: { enabled: false },
  vite: {
    resolve: { preserveSymlinks: true },
    ...(process.env.IMPULSE_WASM_BUILD ? {
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [{name:'local-wasm-no-optimizer',configResolved(config){config.optimizeDeps.include=[];config.optimizeDeps.noDiscovery=true;}}],
    } : {}),
  },
});
