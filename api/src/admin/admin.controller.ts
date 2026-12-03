import { BadRequestException, Body, ForbiddenException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { z } from 'zod';
import { AdminGuard, CurrentSession, InternalNetworkGuard, RequirePermission } from '../auth/guards';
import { LoadedSession } from '../auth/session.service';
import { POLICY } from '../common/config';
import { clientIp, parse, Req } from '../common/http';
import { periodOf } from '../common/time';
import { StockImportService } from '../stock/stock-import.service';
import { AdminNetworkService } from './admin-network.service';
import { AnnouncementService, Segment, SEGMENTS } from './announcement.service';
import { PHOTO_MAX_BYTES, PhotoService } from '../photos/photo.service';
import { PhotoAutoService } from '../photos/photo-auto.service';
import { PhotoSharepointService } from '../photos/photo-sharepoint.service';
import { AdminService } from './admin.service';
import { ORDER_STATUSES, OrdersService } from '../orders/orders.service';

const phone = z.string().trim().regex(/^\+?994\s?\d{2}\s?\d{3}\s?\d{2}\s?\d{2}$/, 'Telefon +994 XX XXX XX XX formatında olmalıdır');
const DealerCreate = z.object({
  name: z.string().trim().min(2).max(120),
  voen: z.string().trim().regex(/^\d{10}$/, 'VÖEN 10 rəqəm olmalıdır'),
  contactName: z.string().trim().min(2).max(120),
  phone,
  accountManagerId: z.string().uuid(),
  monthlyTarget: z.number().int().min(1).max(500).nullable().optional(),
  riskExempt: z.boolean().optional(),
});
const DealerUpdate = DealerCreate.partial();
const PERMS = ['DEALERS_MANAGE', 'DEALERS_BLOCK', 'RESERVATIONS_DECIDE', 'STOCK_IMPORT', 'USERS_MANAGE', 'NETWORK_MANAGE', 'AUDIT_VIEW', 'ANNOUNCEMENTS_SEND', 'COST_VIEW', 'REPORTS_VIEW', 'PRICE_APPROVE'] as const;
const AdminCreate = z.object({
  name: z.string().trim().min(2).max(120), email: z.string().trim().email(),
  role: z.enum(['ACCOUNT_MANAGER', 'SUPER_ADMIN']), permissions: z.array(z.enum(PERMS)).max(PERMS.length).default([]),
  digestEmail: z.boolean().optional(),
  escalations: z.boolean().optional(),
});
const AdminUpdate = AdminCreate.omit({ email: true }).partial().extend({ active: z.boolean().optional() });

@Controller('admin')
@UseGuards(InternalNetworkGuard, AdminGuard)
export class AdminController {
  constructor(private readonly svc: AdminService, private readonly importer: StockImportService, private readonly network: AdminNetworkService, private readonly announcements: AnnouncementService, private readonly photos: PhotoService, private readonly photoAuto: PhotoAutoService, private readonly photoSp: PhotoSharepointService, private readonly orders: OrdersService) {}

  @Get('reservations')
  reservations(@CurrentSession() s: LoadedSession, @Query('status') status = 'ACTIVE') {
    return this.svc.reservations(s.admin!, parse(z.enum(['ACTIVE', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED']), status));
  }

  @Post('reservations/:id/approve')
  @HttpCode(200)
  @RequirePermission('RESERVATIONS_DECIDE')
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.approve(s.admin!, id, clientIp(req));
  }

  @Post('reservations/:id/reject')
  @HttpCode(200)
  @RequirePermission('RESERVATIONS_DECIDE')
  reject(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const { note } = parse(z.object({ note: z.string().trim().max(500).optional() }), body ?? {});
    return this.svc.reject(s.admin!, id, note, clientIp(req));
  }

  @Post('reservations/:id/extend')
  @HttpCode(200)
  @RequirePermission('RESERVATIONS_DECIDE')
  extend(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.extend(s.admin!, id, clientIp(req));
  }

  @Get('sales')
  sales(@Query('period') period?: string) {
    return this.svc.sales(parse(z.string().regex(/^\d{4}-\d{2}$/), period ?? periodOf(new Date())));
  }

  @Get('dealers')
  dealers() { return this.svc.dealers(); }

  @Post('dealers')
  @RequirePermission('DEALERS_MANAGE')
  createDealer(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.createDealer(s.admin!, parse(DealerCreate, body), clientIp(req));
  }

  @Patch('dealers/:id')
  @RequirePermission('DEALERS_MANAGE')
  updateDealer(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.updateDealer(s.admin!, id, parse(DealerUpdate, body), clientIp(req));
  }

  @Post('dealers/:id/reset-password')
  @HttpCode(200)
  @RequirePermission('DEALERS_MANAGE')
  reset(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.resetPassword(s.admin!, id, clientIp(req));
  }

  @Post('dealers/:id/block')
  @HttpCode(200)
  @RequirePermission('DEALERS_BLOCK')
  block(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Səbəb yazın').max(500) }), body);
    return this.svc.blockDealer(s.admin!, id, reason, clientIp(req));
  }

  @Post('dealers/:id/unblock')
  @HttpCode(200)
  @RequirePermission('DEALERS_BLOCK')
  unblock(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.unblockDealer(s.admin!, id, clientIp(req));
  }

  @Get('admins')
  admins() { return this.svc.admins(); }

  @Post('admins')
  @RequirePermission('USERS_MANAGE')
  createAdmin(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.createAdmin(s.admin!, parse(AdminCreate, body), clientIp(req));
  }

  @Patch('admins/:id')
  @RequirePermission('USERS_MANAGE')
  updateAdmin(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.updateAdmin(s.admin!, id, parse(AdminUpdate, body), clientIp(req));
  }

  /** Super admin: one-time password for another admin's e-mail + password sign-in (changed at first login). */
  @Post('admins/:id/password')
  @HttpCode(200)
  @RequirePermission('USERS_MANAGE')
  adminPassword(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.adminTempPassword(s.admin!, id, clientIp(req));
  }

  @Get('stock')
  stock(@CurrentSession() s: LoadedSession, @Query('status') status?: string, @Query('tier') tier?: string, @Query('q') q?: string) {
    return this.svc.stock(s.admin!, {
      status: status ? parse(z.enum(['AVAILABLE', 'RESERVED', 'SOLD', 'REMOVED']), status) : undefined,
      tier: tier ? parse(z.coerce.number().refine((n) => [90, 70, 50, 30].includes(n)), tier) : undefined,
      q: q ? parse(z.string().trim().max(50), q) : undefined,
    });
  }

  @Get('stock/summary')
  summary() { return this.svc.stockSummary(); }

  @Post('stock/import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: POLICY.importMaxBytes, files: 1 } }))
  @RequirePermission('STOCK_IMPORT')
  async import(@UploadedFile() file: Express.Multer.File | undefined, @Body('mode') mode: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    if (!file) throw new BadRequestException('Fayl seçilməyib');
    if (!/\.xlsx$/i.test(file.originalname)) throw new BadRequestException('Yalnız .xlsx faylı qəbul olunur');
    const m = parse(z.enum(['FULL', 'DAILY']), mode ?? 'DAILY');
    if (m === 'FULL' && s.admin!.role !== 'SUPER_ADMIN') throw new ForbiddenException('Tam yükləməni yalnız super admin edə bilər');
    const result = await this.importer.import(s.admin!, file.originalname, file.buffer, m, clientIp(req));
    void this.photoAuto.fillMissing(); // new model-years get photos in the background
    return result;
  }

  @Get('stock/imports')
  @RequirePermission('STOCK_IMPORT')
  imports() { return this.importer.history(); }

  @Get('stock/imports/:id')
  @RequirePermission('STOCK_IMPORT')
  importChanges(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession) { return this.importer.changes(s.admin!, id); }

  @Post('stock/imports/:id/rollback')
  @HttpCode(200)
  @RequirePermission('STOCK_IMPORT')
  rollback(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    if (s.admin!.role !== 'SUPER_ADMIN') throw new ForbiddenException('Yükləməni yalnız super admin geri qaytara bilər');
    return this.importer.rollback(s.admin!, id, clientIp(req));
  }

  // ---------- Special orders ("Sifarişlərim" for dealers) ----------
  @Get('orders')
  orderList(@Query('q') q?: string) {
    return this.orders.list(q ? parse(z.string().trim().max(50), q) : undefined);
  }

  @Post('orders/import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: POLICY.importMaxBytes, files: 1 } }))
  @RequirePermission('STOCK_IMPORT')
  async orderImport(@UploadedFile() file: Express.Multer.File | undefined, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    if (!file) throw new BadRequestException('Fayl seçilməyib');
    if (!/\.xlsx$/i.test(file.originalname)) throw new BadRequestException('Yalnız .xlsx faylı qəbul olunur');
    return this.orders.import(s.admin!, file.originalname, file.buffer, clientIp(req));
  }

  @Patch('orders/:id')
  @RequirePermission('STOCK_IMPORT')
  orderUpdate(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const p = parse(z.object({
      status: z.enum(ORDER_STATUSES as [string, ...string[]]).optional(),
      eta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      note: z.string().trim().max(300).optional(),
    }).strict(), body);
    return this.orders.update(s.admin!, id, p as Parameters<OrdersService['update']>[2], clientIp(req));
  }

  @Delete('orders/:id')
  @RequirePermission('STOCK_IMPORT')
  orderDelete(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.orders.remove(s.admin!, id, clientIp(req));
  }

  @Get('price-requests')
  priceRequests(@CurrentSession() s: LoadedSession, @Query('status') status = 'PENDING') {
    return this.svc.priceRequests(s.admin!, parse(z.enum(['PENDING', 'DONE']), status));
  }

  @Post('price-requests/:id/approve')
  @HttpCode(200)
  @RequirePermission('PRICE_APPROVE')
  approvePrice(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.decidePrice(s.admin!, id, true, undefined, clientIp(req));
  }

  @Post('price-requests/:id/reject')
  @HttpCode(200)
  @RequirePermission('PRICE_APPROVE')
  rejectPrice(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const { note } = parse(z.object({ note: z.string().trim().max(500).optional() }), body ?? {});
    return this.svc.decidePrice(s.admin!, id, false, note, clientIp(req));
  }

  @Get('photos')
  photoList() { return this.photos.list(); }

  @Post('photos')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: PHOTO_MAX_BYTES, files: 1 } }))
  @RequirePermission('STOCK_IMPORT')
  async photoUpload(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    if (!file) throw new BadRequestException('Şəkil seçilməyib');
    const { brand, model, year } = parse(z.object({ brand: z.string().trim().min(1).max(60), model: z.string().trim().min(1).max(80), year: z.coerce.number().int().min(2000).max(2100) }), body);
    return this.photos.upsert(s.admin!, brand, model, year, file.buffer, clientIp(req));
  }

  /** Imports Group Motors' own photos from a SharePoint/OneDrive folder (one per model folder). */
  @Post('photos/sharepoint')
  @HttpCode(202)
  @RequirePermission('STOCK_IMPORT')
  photoSharepoint(@Body() body: unknown, @CurrentSession() s: LoadedSession) {
    const { link } = parse(z.object({ link: z.string().trim().url().max(2000) }), body);
    return this.photoSp.start(link, s.admin!.name);
  }

  @Get('photos/sharepoint')
  @RequirePermission('STOCK_IMPORT')
  photoSharepointStatus() { return this.photoSp.status(); }

  @Post('photos/auto')
  @HttpCode(202)
  @RequirePermission('STOCK_IMPORT')
  photoAutoAll() {
    void this.photoAuto.fillMissing();
    return { started: true };
  }

  @Post('photos/auto-one')
  @RequirePermission('STOCK_IMPORT')
  async photoAutoOne(@Body() body: unknown, @CurrentSession() s: LoadedSession) {
    const { brand, model, year, next } = parse(z.object({ brand: z.string().trim().min(1).max(60), model: z.string().trim().min(1).max(80), year: z.coerce.number().int().min(2000).max(2100), next: z.boolean().default(false) }), body);
    const ok = await this.photoAuto.fill(brand, model, year, { by: s.admin!.name, next });
    if (!ok) throw new NotFoundException('Uyğun açıq lisenziyalı şəkil tapılmadı. Rəsmi fotonu yükləyin.');
    return { ok };
  }

  @Delete('photos/:id')
  @RequirePermission('STOCK_IMPORT')
  photoRemove(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.photos.remove(s.admin!, id, clientIp(req));
  }

  @Get('network')
  networkList(@Req() req: Request) { return this.network.list(clientIp(req)); }

  @Post('network')
  @RequirePermission('NETWORK_MANAGE')
  networkAdd(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const { cidr, label } = parse(z.object({ cidr: z.string().trim().min(3).max(50), label: z.string().trim().min(2).max(80) }), body);
    return this.network.add(s.admin!, cidr, label, clientIp(req));
  }

  @Delete('network/:id')
  @RequirePermission('NETWORK_MANAGE')
  networkRemove(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.network.remove(s.admin!, id, clientIp(req));
  }

  @Patch('stock/:id/prices')
  @RequirePermission('STOCK_IMPORT')
  setPrices(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const money = z.coerce.number().positive().max(10_000_000);
    return this.svc.setPrices(s.admin!, id, parse(z.object({ price: money, promo1Price: money, promo3Price: money.optional() }), body), clientIp(req));
  }

  @Get('announcements')
  announcementList() { return this.announcements.list(); }

  @Get('announcements/segments')
  segments(@CurrentSession() s: LoadedSession) { return this.announcements.segments(s.admin!); }

  @Post('announcements')
  @RequirePermission('ANNOUNCEMENTS_SEND')
  announce(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const dto = parse(z.object({
      title: z.string().trim().min(3).max(120), body: z.string().trim().min(3).max(2000),
      carIds: z.array(z.string().uuid()).max(50).default([]),
      dealerIds: z.union([z.enum(Object.keys(SEGMENTS) as [Segment, ...Segment[]]), z.array(z.string().uuid()).min(1).max(500)]),
      sms: z.boolean().default(false),
    }), body);
    return this.announcements.create(s.admin!, dto, clientIp(req));
  }

  @Patch('announcements/:id')
  @RequirePermission('ANNOUNCEMENTS_SEND')
  editAnnouncement(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const dto = parse(z.object({ title: z.string().trim().min(3).max(120), body: z.string().trim().min(3).max(2000), carIds: z.array(z.string().uuid()).max(50).optional() }), body);
    return this.announcements.update(s.admin!, id, dto, clientIp(req));
  }

  @Delete('announcements/:id')
  @RequirePermission('ANNOUNCEMENTS_SEND')
  deleteAnnouncement(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.announcements.remove(s.admin!, id, clientIp(req));
  }

  @Get('audit')
  @RequirePermission('AUDIT_VIEW')
  audit(@Query('limit') limit = '200') { return this.svc.auditLog(parse(z.coerce.number().int().min(1).max(500), limit)); }
}
