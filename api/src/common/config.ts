import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1),
  /** Secret used to HMAC session tokens and OTP codes. 32+ random bytes. */
  APP_SECRET: z.string().min(32, 'APP_SECRET must be at least 32 characters'),
  PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),

  // Integration settings below are optional fallbacks: super admins manage them in the panel
  // ("Parametrlər"), and a value saved there wins over the environment.
  // SMS. Without SMS_PROVIDER, production uses Soft-line and development prints codes to the log.
  SMS_PROVIDER: z.enum(['console', 'softline']).optional(),
  SMS_URL: z.string().url().default('https://v1.soft-line.az/sendsms'),
  SMS_USERNAME: z.string().optional(),
  SMS_API_KEY: z.string().optional(),
  SMS_SENDER: z.string().optional(),

  // Microsoft 365 / Entra ID (admin sign-in)
  ENTRA_TENANT_ID: z.string().optional(),
  ENTRA_CLIENT_ID: z.string().optional(),
  ENTRA_CLIENT_SECRET: z.string().optional(),
  /**
   * Networks that can always reach the admin panel (comma-separated CIDRs), in addition to the
   * allow-list super admins manage in the panel. Keeps a way in if the panel list is misconfigured.
   */
  ADMIN_BOOTSTRAP_CIDRS: z.string().default('127.0.0.1/32'),
  /** Temporary: lets the admin panel open from any network (sign-in is still required). Turn off again with false. */
  ADMIN_OPEN: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  /** Development-only admin login without Microsoft 365. Refused when NODE_ENV=production. */
  ADMIN_DEV_LOGIN: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  /** Automatic open-licensed model photos (Wikimedia Commons). */
  PHOTO_AUTO: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  /** Background-removal service (rembg), e.g. http://imgproc:7000. Without it photos keep their background. */
  IMGPROC_URL: z.string().url().optional(),
  /** Mailbox that sends portal e-mails through Microsoft Graph (needs Mail.Send application permission). */
  MAIL_SENDER: z.string().email().optional(),
  /** Optional Teams channel webhook (Workflows "post to channel when a webhook request is received"). */
  TEAMS_WEBHOOK_URL: z.string().url().startsWith('https://').optional(),
  ARZOOM_CREDIT_URL: z.string().url().startsWith('https://').optional(),
  /** Currency of the stock file's prices; USD prices are converted to manats at import. The panel setting wins. */
  STOCK_CURRENCY: z.enum(['AZN', 'USD']).default('USD'),
  /** USD → AZN rate used when the panel has none yet (the daily Central Bank rate replaces it). */
  FX_USD_AZN: z.string().regex(/^\d+(\.\d+)?$/).default('1.7'),
  /** "on": the rate is taken from the Central Bank of Azerbaijan every morning. */
  FX_AUTO: z.enum(['on', 'off']).default('on'),
});

export type AppConfig = Omit<z.infer<typeof schema>, 'SMS_PROVIDER'> & { SMS_PROVIDER: 'console' | 'softline' };

export function loadConfig(env = process.env): AppConfig {
  // An empty value in .env ("MAIL_SENDER=") means "not set", not an invalid e-mail or URL.
  const cfg = schema.parse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  if (cfg.NODE_ENV === 'production') {
    if (cfg.ADMIN_DEV_LOGIN) throw new Error('ADMIN_DEV_LOGIN must be false in production');
    if (!cfg.COOKIE_SECURE) throw new Error('COOKIE_SECURE must be true in production');
    if (cfg.SMS_PROVIDER === 'console') throw new Error('SMS_PROVIDER=console is not allowed in production');
    if (!cfg.SMS_URL.startsWith('https://')) throw new Error('SMS_URL must use https');
    // Docker's own networks would let every visitor in if the real client IP is ever lost behind a proxy.
    if (/(^|,)\s*(172\.16\.0\.0\/12|0\.0\.0\.0\/0|::\/0)/.test(cfg.ADMIN_BOOTSTRAP_CIDRS))
      throw new Error('ADMIN_BOOTSTRAP_CIDRS must list office networks only, not 172.16.0.0/12 (Docker) or 0.0.0.0/0');
  }
  return { ...cfg, SMS_PROVIDER: cfg.SMS_PROVIDER ?? (cfg.NODE_ENV === 'production' ? 'softline' : 'console') };
}

export const config = loadConfig();

/** Security policy constants. */
export const POLICY = {
  maxFailedLogins: 5,
  lockMinutes: 15,
  otpTtlSec: 180,
  otpMaxAttempts: 3,
  otpResendSec: 60,
  otpMaxSendsPerChallenge: 5,
  challengeTtlMin: 10,
  tempPasswordHours: 24,
  sessionIdleMin: 30,
  sessionAbsoluteHours: 12,
  reservationHours: 48,
  maxActiveReservations: 2,
  /** SMS reminder this many hours before a reservation lapses. */
  reservationWarnHours: 6,
  /** One-time extension an admin can grant. */
  extensionHours: 24,
  maxFavorites: 50,
  /** Reservations not decided within this many hours go to the escalation contacts. */
  approvalSlaHours: 8,
  /** Risky dealers (see RISK in reports) over this many days get a tighter limit. */
  riskWindowDays: 30,
  riskMaxReservations: 1,
  riskReservationHours: 24,
  /** Backup queue: at most this many cars per dealer, and this many dealers per car. */
  maxQueuePerDealer: 3,
  maxQueuePerCar: 5,
  maxWaitlist: 20,
  importMaxBytes: 5 * 1024 * 1024,
} as const;
