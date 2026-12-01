import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { env: { DATABASE_URL: 'postgresql://test', APP_SECRET: 'test-secret-test-secret-test-secret-123', NODE_ENV: 'test' } } });
