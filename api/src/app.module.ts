import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminController } from './admin/admin.controller';
import { PhotoController } from './photos/photo.controller';
import { DigestController } from './reports/digest.controller';
import { DigestService } from './reports/digest.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { PhotoService } from './photos/photo.service';
import { PhotoAutoService } from './photos/photo-auto.service';
import { PhotoSharepointService } from './photos/photo-sharepoint.service';
import { AdminNetworkService } from './admin/admin-network.service';
import { AdminService } from './admin/admin.service';
import { AnnouncementService } from './admin/announcement.service';
import { AuditService } from './audit/audit.service';
import { AdminAuthController } from './auth/admin-auth.controller';
import { DealerAuthController } from './auth/dealer-auth.controller';
import { DealerAuthService } from './auth/dealer-auth.service';
import { CsrfGuard } from './auth/guards';
import { SessionService } from './auth/session.service';
import { DealerController } from './dealer/dealer.controller';
import { FreeStockService } from './dealer/free-stock.service';
import { PrismaService } from './prisma/prisma.service';
import { SmsService } from './sms/sms.service';
import { StockImportService } from './stock/stock-import.service';
import { DealerAlertsService } from './dealer/dealer-alerts.service';
import { NotifyService } from './notify/notify.service';
import { ApiKeyGuard, IntegrationAdminController, IntegrationController } from './integration/integration.controller';
import { IntegrationService } from './integration/integration.service';
import { SettingsController, SetupController } from './settings/settings.controller';
import { SettingsService } from './settings/settings.service';
import { FxService } from './settings/fx.service';
import { SetupService } from './settings/setup.service';
import { OrdersService } from './orders/orders.service';

@Controller('health')
class HealthController {
  constructor(private readonly db: PrismaService) {}
  @Get()
  async health() {
    await this.db.$queryRaw`SELECT 1`;
    return { ok: true };
  }
}

@Module({
  imports: [ScheduleModule.forRoot(), ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }])],
  controllers: [HealthController, DealerAuthController, AdminAuthController, DealerController, AdminController, PhotoController, ReportsController, DigestController, IntegrationController, IntegrationAdminController, SettingsController, SetupController],
  providers: [
    SettingsService, SetupService, FxService,
    PhotoService, NotifyService, DealerAlertsService, IntegrationService, ApiKeyGuard,
    ReportsService,
    DigestService,
    PhotoAutoService, PhotoSharepointService,
    PrismaService, AuditService, SessionService, SmsService, DealerAuthService, FreeStockService, AdminService, StockImportService, AdminNetworkService, AnnouncementService, OrdersService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
  ],
})
export class AppModule {}
