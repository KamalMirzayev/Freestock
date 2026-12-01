import { Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { AdminGuard, CurrentSession, InternalNetworkGuard } from '../auth/guards';
import { LoadedSession } from '../auth/session.service';
import { DigestService } from './digest.service';

@Controller('admin/digest')
@UseGuards(InternalNetworkGuard, AdminGuard)
export class DigestController {
  constructor(private readonly digest: DigestService) {}

  /** Returns null after it was seen today; ?all=1 shows it again on demand. */
  @Get()
  get(@CurrentSession() s: LoadedSession, @Query('all') all?: string) {
    return this.digest.forAdmin(s.admin!, all === '1');
  }

  @Post('seen')
  @HttpCode(200)
  seen(@CurrentSession() s: LoadedSession) {
    return this.digest.markSeen(s.admin!);
  }
}
