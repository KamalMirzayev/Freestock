import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SettingsService } from './settings.service';

/** Parses the Central Bank of Azerbaijan daily XML and returns the USD rate, e.g. "1.7". */
export function cbarUsdRate(xml: string): string | null {
  const m = /<Valute\s+Code="USD"[^>]*>[\s\S]*?<Value>\s*([\d.]+)\s*<\/Value>/i.exec(xml);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0.5 && n <= 10 ? String(n) : null;
}

const bakuDay = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baku', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d).replace(/\//g, '.');

/**
 * Daily USD → AZN rate from the Central Bank of Azerbaijan (cbar.az). Runs every morning and at start-up
 * while "Kursu avtomatik yenilə" is on. When the bank cannot be reached the last saved rate stays.
 */
@Injectable()
export class FxService implements OnApplicationBootstrap {
  private readonly log = new Logger('Fx');
  constructor(private readonly settings: SettingsService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV !== 'test') void this.refresh();
  }

  @Cron('0 5 9 * * *', { timeZone: 'Asia/Baku' })
  async refresh(): Promise<{ ok: boolean; rate?: string; error?: string }> {
    if ((await this.settings.get('fx.auto')) === 'off') return { ok: false, error: 'Avtomatik yeniləmə söndürülüb' };
    try {
      const res = await fetch(`https://www.cbar.az/currencies/${bakuDay(new Date())}.xml`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`Mərkəzi Bank cavab vermədi (HTTP ${res.status})`);
      const rate = cbarUsdRate(await res.text());
      if (!rate) throw new Error('Mərkəzi Bankın faylında USD kursu tapılmadı');
      if ((await this.settings.get('fx.usdAzn')) !== rate) {
        await this.settings.setRateFromBank(rate);
        this.log.log(`USD rate from the Central Bank: ${rate}`);
      }
      return { ok: true, rate };
    } catch (e) {
      const error = (e as Error).message;
      this.log.warn(`USD rate not updated: ${error}`);
      return { ok: false, error };
    }
  }
}
