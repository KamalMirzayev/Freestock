import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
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
}
