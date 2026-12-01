import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface Actor { type: 'DEALER' | 'ADMIN' | 'SYSTEM' | 'ANONYMOUS'; id?: string; label: string; ip?: string }

@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit');
  constructor(private readonly db: PrismaService) {}

  async record(actor: Actor, action: string, details?: Record<string, unknown>) {
    try {
      await this.db.auditLog.create({
        data: { actorType: actor.type, actorId: actor.id, actorLabel: actor.label, action, ip: actor.ip, details: (details ?? undefined) as Prisma.InputJsonValue | undefined },
      });
    } catch (e) {
      this.log.error(`audit write failed: ${action}`, e as Error);
    }
  }
}
