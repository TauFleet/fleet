import react from '@vitejs/plugin-react';
import {defineConfig} from 'vitest/config';

/**
 * The gateway a development server passes calls to, by its TCP port; the
 * server's own pages then call it as the gateway's own do.
 */
const GATEWAY = process.env.FLEET_WEB_GATEWAY ?? 'http://127.0.0.1:10000';

export default defineConfig({
  // As fleet-protocol's wire has it, WEB_PATH.
  base: '/ui/',
  plugins: [react()],
  server: {
    proxy: {
      '/fleet.gateway.v1': GATEWAY,
      '/services': GATEWAY,
      '/boxes': {target: GATEWAY, ws: true},
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/testing/setup.ts'],
  },
});
