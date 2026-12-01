import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const prod = {
  NODE_ENV: 'production', DATABASE_URL: 'postgresql://x', APP_SECRET: 'x'.repeat(40), PUBLIC_URL: 'https://diler.groupmotors.az',
  COOKIE_SECURE: 'true', SMS_PROVIDER: 'softline', SMS_URL: 'https://gw.soft-line.az/sendsms', SMS_USERNAME: 'u', SMS_API_KEY: 'k', SMS_SENDER: 's',
  ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c', ENTRA_CLIENT_SECRET: 's', ADMIN_BOOTSTRAP_CIDRS: '10.10.0.0/16',
};

describe('production config', () => {
  it('accepts a complete configuration', () => expect(() => loadConfig(prod)).not.toThrow());
  it('refuses dev login and console SMS', () => {
    expect(() => loadConfig({ ...prod, ADMIN_DEV_LOGIN: 'true' })).toThrow();
    expect(() => loadConfig({ ...prod, SMS_PROVIDER: 'console' })).toThrow();
  });
  it('requires office networks and refuses Docker or open ranges', () => {
    expect(() => loadConfig({ ...prod, ADMIN_BOOTSTRAP_CIDRS: undefined })).toThrow(/required/);
    expect(() => loadConfig({ ...prod, ADMIN_BOOTSTRAP_CIDRS: '10.10.0.0/16,172.16.0.0/12' })).toThrow(/Docker/);
    expect(() => loadConfig({ ...prod, ADMIN_BOOTSTRAP_CIDRS: '0.0.0.0/0' })).toThrow();
  });
});
