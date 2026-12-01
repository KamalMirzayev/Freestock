import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentSession, DealerGuard } from '../auth/guards';
import { LoadedSession } from '../auth/session.service';
import { clientIp, parse, Req } from '../common/http';
import { AnnouncementService } from '../admin/announcement.service';
import { FreeStockService } from './free-stock.service';

@Controller('dealer')
@UseGuards(DealerGuard)
export class DealerController {
  constructor(private readonly svc: FreeStockService, private readonly announcements: AnnouncementService) {}

  @Get('catalog')
  catalog(@CurrentSession() s: LoadedSession) {
    return this.svc.catalog(s.dealer!);
  }

  @Get('announcements')
  announcementList(@CurrentSession() s: LoadedSession) {
    return this.announcements.forDealer(s.dealer!);
  }

  @Post('announcements/:id/read')
  @HttpCode(200)
  read(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession) {
    return this.announcements.markRead(s.dealer!, id);
  }

  @Post('reservations')
  @HttpCode(201)
  reserve(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const { carId } = parse(z.object({ carId: z.string().uuid() }), body);
    return this.svc.reserve(s.dealer!, carId, clientIp(req));
  }

  @Delete('reservations/:id')
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.cancel(s.dealer!, id, clientIp(req));
  }

  @Post('reservations/:id/extend')
  @HttpCode(200)
  extend(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    return this.svc.requestExtension(s.dealer!, id, clientIp(req));
  }

  @Post('favorites/:carId')
  @HttpCode(200)
  favorite(@Param('carId', ParseUUIDPipe) carId: string, @CurrentSession() s: LoadedSession) {
    return this.svc.addFavorite(s.dealer!, carId);
  }

  @Delete('favorites/:carId')
  unfavorite(@Param('carId', ParseUUIDPipe) carId: string, @CurrentSession() s: LoadedSession) {
    return this.svc.removeFavorite(s.dealer!, carId);
  }

  @Get('waitlist')
  waitlist(@CurrentSession() s: LoadedSession) {
    return this.svc.waitlist(s.dealer!);
  }

  @Post('waitlist')
  @HttpCode(201)
  addWaitlist(@Body() body: unknown, @CurrentSession() s: LoadedSession) {
    const t = z.string().trim().max(80);
    return this.svc.addWaitlist(s.dealer!, parse(z.object({ brand: t.min(1), model: t.min(1), trim: t.default('') }), body));
  }

  @Delete('waitlist/:id')
  removeWaitlist(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: LoadedSession) {
    return this.svc.removeWaitlist(s.dealer!, id);
  }

  @Get('history')
  history(@CurrentSession() s: LoadedSession) {
    return this.svc.history(s.dealer!);
  }

  @Get('history/export')
  async historyExport(@CurrentSession() s: LoadedSession, @Res() res: Response) {
    const f = await this.svc.historyXlsx(s.dealer!);
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('content-disposition', `attachment; filename="${f.name}"`);
    res.setHeader('cache-control', 'no-store');
    res.send(f.buffer);
  }

  @Get('offer/:carId')
  offer(@Param('carId', ParseUUIDPipe) carId: string, @CurrentSession() s: LoadedSession) {
    return this.svc.offer(s.dealer!, carId);
  }
}
