import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Wraps a message in the portal's e-mail layout. `body` must already be escaped HTML. */
export function mailHtml(title: string, body: string, link?: { href: string; text: string }) {
  return `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:Segoe UI,Arial,sans-serif;color:#1d1d1f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;background:#fff;border-radius:12px;overflow:hidden">
<tr><td style="background:#1d1d1f;color:#fff;padding:16px 24px;font-weight:700;letter-spacing:.5px">GROUP<span style="color:#F24141">MOTORS</span> <span style="font-weight:400;opacity:.7">· Free Stock</span></td></tr>
<tr><td style="padding:24px"><h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>${body}
${link ? `<p style="margin:20px 0 0"><a href="${esc(link.href)}" style="background:#F24141;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block">${esc(link.text)}</a></p>` : ''}
</td></tr></table></td></tr></table></body></html>`;
}
export { esc as escapeHtml };

/**
 * Internal notifications for Group Motors staff: e-mail through Microsoft Graph (the same Entra app
 * used for admin sign-in) and an optional Teams channel webhook. Failures are logged, never thrown,
 * so a mail outage cannot break a reservation.
 */
@Injectable()
export class NotifyService {
  private readonly log = new Logger('Notify');

  constructor(private readonly settings: SettingsService) {}

  async mail(to: string[], subject: string, html: string): Promise<boolean> {
    try { await this.sendMail(to, subject, html); return true; } catch (e) {
      const msg = (e as Error).message;
      if (msg === 'not_configured') this.log.log(`[mail not configured] "${subject}"`);
      else this.log.error(`mail "${subject}" failed: ${msg}`);
      return false;
    }
  }

  /** Throws 'not_configured' or the Graph error; the panel's test button shows it. */
  async sendMail(to: string[], subject: string, html: string): Promise<void> {
    const rcpt = [...new Set(to.filter(Boolean))];
    if (!rcpt.length) throw new Error('no recipients');
    const [m, sender] = await Promise.all([this.settings.msal(), this.settings.get('mail.sender')]);
    if (!m || !sender) throw new Error('not_configured');
    const tok = await m.app.acquireTokenByClientCredential({ scopes: ['https://graph.microsoft.com/.default'] });
    const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${tok!.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { subject, body: { contentType: 'HTML', content: html }, toRecipients: rcpt.map((address) => ({ emailAddress: { address } })) }, saveToSentItems: false }),
    });
    if (!res.ok) throw new Error(`Graph ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
  }

  /** Posts a short card to the configured Teams channel. */
  async teams(title: string, lines: string[], link?: string): Promise<boolean> {
    try { await this.sendTeams(title, lines, link); return true; } catch (e) {
      if ((e as Error).message !== 'not_configured') this.log.error(`teams "${title}" failed: ${(e as Error).message}`);
      return false;
    }
  }

  async sendTeams(title: string, lines: string[], link?: string): Promise<void> {
    const url = await this.settings.get('teams.webhookUrl');
    if (!url) throw new Error('not_configured');
    const card = {
      type: 'message',
      attachments: [{
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
          body: [{ type: 'TextBlock', size: 'Medium', weight: 'Bolder', text: title, wrap: true }, ...lines.map((text) => ({ type: 'TextBlock', text, wrap: true, spacing: 'Small' }))],
          ...(link ? { actions: [{ type: 'Action.OpenUrl', title: 'Panelde aç', url: link }] } : {}),
        },
      }],
    };
    const res = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(card) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }
}
