import { Body, CanActivate, Controller, Delete, ExecutionContext, ForbiddenException, Get, HttpCode, Injectable, Param, ParseUUIDPipe, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiKey } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { AdminGuard, CurrentSession, InternalNetworkGuard, SkipCsrf } from '../auth/guards';
import { LoadedSession } from '../auth/session.service';
import { arrivalCutoff } from '../common/time';
import { clientIp, parse, Req } from '../common/http';
import { PhotoAutoService } from '../photos/photo-auto.service';
import { RawRow, StockImportService, validateRows } from '../stock/stock-import.service';
import { IntegrationService } from './integration.service';

type KeyRequest = Request & { apiKey?: ApiKey };

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly svc: IntegrationService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<KeyRequest>();
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    const key = await this.svc.verify(m?.[1], clientIp(req));
    if (!key) throw new UnauthorizedException('API açarı etibarsızdır');
    req.apiKey = key;
    return true;
  }
}

// Types and sizes are checked here; values (VIN format, brand, prices) per row by validateRows, like Excel.
const money = z.number().finite();
const Row = z.object({
  vin: z.string().trim().max(40),
  brand: z.string().trim().max(40),
  model: z.string().trim().max(120),
  trim: z.string().trim().max(80).default(''),
  year: z.number().finite(),
  color: z.string().trim().max(40).default(''),
  mileageKm: z.number().int().min(0).max(1_000_000).default(0),
  arrivalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'arrivalDate YYYY-MM-DD olmalıdır').optional(),
  daysInStock: z.number().int().min(0).max(5000).optional(),
  /** Optional: Promo 1 is used when absent. */
  price: money.optional(),
  promo1Price: money,
  /** Optional: Promo 1 minus 1% when absent. */
  promo2Price: money.optional(),
  promo3Price: money,
  location: z.string().trim().max(40).default(''),
  status: z.string().trim().max(40).optional(),
}).refine((r) => r.arrivalDate || r.daysInStock !== undefined, 'arrivalDate və ya daysInStock lazımdır');
const Payload = z.object({ mode: z.enum(['DAILY', 'FULL']).default('DAILY'), reference: z.string().trim().max(120).optional(), rows: z.array(Row).min(1).max(5000) });

/**
 * Stock feed for 1C / ERP. Server-to-server: a bearer API key (no cookies, so no CSRF), optionally
 * bound to source networks. Runs the same validation, history and rollback as Excel uploads.
 */
@Controller('integration')
@SkipCsrf()
@UseGuards(ApiKeyGuard)
export class IntegrationController {
  constructor(private readonly importer: StockImportService, private readonly photoAuto: PhotoAutoService) {}

  @Get('ping')
  ping(@Req() req: KeyRequest) {
    return { ok: true, key: req.apiKey!.label };
  }

  @Post('stock')
  @HttpCode(200)
  async stock(@Body() body: unknown, @Req() req: KeyRequest) {
    const key = req.apiKey!;
    const p = parse(Payload, body);
    if (p.mode === 'FULL' && !key.allowFull) throw new ForbiddenException('Bu açarla tam yükləmə (FULL) icazəli deyil');
    const today = new Date();
    const fx = await this.importer.rate();
    const raw = p.rows.map((r, i): { n: number; r: RawRow } => ({
      n: i + 1,
      r: { ...r, price: r.price ?? NaN, condition: r.status, arrivalDate: r.arrivalDate ? new Date(`${r.arrivalDate}T00:00:00Z`) : arrivalCutoff(r.daysInStock!, today) },
    }));
    const { rows, errors } = validateRows(raw, today, fx.rate);
    const result = await this.importer.apply(
      { type: 'SYSTEM', id: key.id, label: `API: ${key.label}`, ip: clientIp(req) },
      { kind: 'API', fileName: p.reference ?? `API ${today.toISOString().slice(0, 16)}`, createdById: key.id, createdBy: `API: ${key.label}` },
      rows, errors, p.mode, fx,
    );
    void this.photoAuto.fillMissing();
    return result;
  }
}

@Controller('admin/integration')
@UseGuards(InternalNetworkGuard, AdminGuard)
export class IntegrationAdminController {
  constructor(private readonly svc: IntegrationService) {}

  private superOnly(s: LoadedSession) {
    if (s.admin!.role !== 'SUPER_ADMIN') throw new ForbiddenException('Yalnız super admin');
  }

  @Get('keys')
  list(@CurrentSession() s: LoadedSession) {
    this.superOnly(s);
    return this.svc.list();
  }

  @Post('keys')
  create(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    this.superOnly(s);
    return this.svc.create(s.admin!, parse(z.object({ label: z.string().trim().min(2).max(60), cidrs: z.string().trim().max(500).default(''), allowFull: z.boolean().default(false) }), body), clientIp(req));
  }

  @Delete('keys/:id')
  revoke(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    this.superOnly(s);
    return this.svc.revoke(s.admin!, id, clientIp(req));
  }
}
