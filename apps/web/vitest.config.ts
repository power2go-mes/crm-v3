import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@finlonexa/database': path.resolve(__dirname, '../../packages/database/src/types'),
      '@finlonexa/mcp-server/discovery': path.resolve(__dirname, '../mcp-server/src/discovery.ts'),
    },
  },
});
