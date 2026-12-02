import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { config } from '../common/config';
import { SettingsService, SmsSettings } from '../settings/settings.service';

/** Soft-line (gw.soft-line.az) result codes. */
const SOFTLINE_ERRORS: Record<string, string> = {
  '0': 'Missing parameter / XML parse error', '10': 'Configuration error', '20': 'Invalid msisdn / no valid message',
  '25': 'Blacklisted msisdn', '30': 'Unauthorized destination network', '40': 'Invalid username/password',
  '50': 'Unauthorized sender name', '60': 'Insufficient balance', '80': 'Invalid validity period',
  '85': 'Invalid delivery datetime', '90': 'Exceeded message size limit', '200': 'Server error',
};

const xmlAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Soft-line expects the local 9-digit number (e.g. 501234567). */
export function toSoftlineMsisdn(phone: string): string {
  const d = phone.replace(/\D/g, '');
  const local = d.startsWith('994') ? d.slice(3) : d.startsWith('0') ? d.slice(1) : d;
  if (!/^\d{9}$/.test(local)) throw new Error('Invalid Azerbaijani mobile number');
  return local;
}

export function buildSoftlineXml(user: string, key: string, sender: string, to: string, text: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><SMS-InsRequest><CLIENT user="${xmlAttr(user)}" pwd="${xmlAttr(key)}" from="${xmlAttr(sender)}"/><INSERT to="${xmlAttr(to)}" text="${xmlAttr(text)}"/></SMS-InsRequest>`;
}

export function parseSoftlineResponse(body: string): { ok: boolean; code: string; text: string } {
  const code = /res="(\d+)"/.exec(body)?.[1] ?? /errno=(\d+)/.exec(body)?.[1] ?? 'unknown';
  return { ok: code === '100', code, text: SOFTLINE_ERRORS[code] ?? 'Unknown response' };
}

/**
 * SMS gateway. Production uses the Soft-line XML API over HTTPS, so credentials never appear in a URL.
 * Credentials are managed by super admins in the panel (Parametrlər), with .env as a fallback.
 */
@Injectable()
export class SmsService {
  private readonly log = new Logger('SMS');

  constructor(private readonly settings: SettingsService) {}

  async send(phone: string, text: string): Promise<void> {
    const to = toSoftlineMsisdn(phone);
    if (config.SMS_PROVIDER === 'console') {
      this.log.warn(`[DEV SMS, not sent] to ${to}: ${text}`); // refused in production by config validation
      return;
    }
    const creds = await this.settings.sms();
    if (!creds) {
      this.log.error('SMS is not configured: enter the Soft-line credentials in the admin panel (Parametrlər)');
      throw new ServiceUnavailableException('SMS xidməti hələ qurulmayıb. Group Motors ilə əlaqə saxlayın.');
    }
    try {
      await this.deliver(creds, to, text);
    } catch (e) {
      this.log.error(`SMS to ${to.slice(0, 2)}*******${to.slice(-2)} failed: ${(e as Error).message}`);
      throw new ServiceUnavailableException('SMS göndərilə bilmədi, bir az sonra yenidən cəhd edin');
    }
  }

  /** Sends through Soft-line with the given credentials; throws the provider's reason (the panel's test shows it). */
  async deliver(creds: SmsSettings, to: string, text: string): Promise<void> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(config.SMS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/xml; charset=utf-8' },
        body: buildSoftlineXml(creds.username, creds.apiKey, creds.sender, to, text),
        signal: ctrl.signal,
      });
      const result = parseSoftlineResponse(await res.text());
      if (!res.ok || !result.ok) throw new Error(`code ${result.code}: ${result.text}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
