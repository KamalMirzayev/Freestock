import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { clientIp } from '../common/http';
import { AdminGuard, CurrentSession, InternalNetworkGuard, RequirePermission } from '../auth/guards';
import { LoadedSession } from '../auth/session.service';
import { ReportsService } from './reports.service';

@Controller('admin/reports')
@UseGuards(InternalNetworkGuard, AdminGuard)
@RequirePermission('REPORTS_VIEW')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  analytics(@CurrentSession() s: LoadedSession, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.analytics(s.admin!, from, to);
  }

  @Get('export')
  async export(@CurrentSession() s: LoadedSession, @Req() req: Request, @Res() res: Response, @Query('from') from?: string, @Query('to') to?: string) {
    const { buffer, name } = await this.reports.exportXlsx(s.admin!, from, to, clientIp(req));
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buffer);
  }
}
