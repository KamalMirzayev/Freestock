import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { Dealer } from '@prisma/client';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { POLICY } from '../common/config';
import { hashPassword, hmac, maskPhone, newOtp, newToken, passwordProblems, safeEqual, verifyPassword } from '../common/crypto';
import { clientIp } from '../common/http';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { SessionService } from './session.service';

const GENERIC_LOGIN_ERROR = 'VÖEN və ya parol yanlışdır';

@Injectable()
export class DealerAuthService implements OnModuleInit {
  private dummyHash = '';

  constructor(
    private readonly db: PrismaService,
    private readonly sms: SmsService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit() {
    // Verified against when the VÖEN is unknown, so response time does not reveal which VÖENs exist.
    this.dummyHash = await hashPassword(newToken());
  }

  private actor(d: Pick<Dealer, 'id' | 'name'>, req: Request) {
    return { type: 'DEALER' as const, id: d.id, label: d.name, ip: clientIp(req) };
  }

  /** Step 1: VÖEN + password. On success sends an SMS OTP and returns a challenge token. */
  async login(voen: string, password: string, req: Request) {
    const dealer = await this.db.dealer.findUnique({ where: { voen } });
    if (!dealer) {
      await verifyPassword(this.dummyHash, password);
      await this.audit.record({ type: 'ANONYMOUS', label: `VÖEN ${voen}`, ip: clientIp(req) }, 'login.failed', { reason: 'unknown_voen' });
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }
    if (dealer.lockedUntil && dealer.lockedUntil > new Date()) {
      await this.audit.record(this.actor(dealer, req), 'login.locked');
      throw new HttpException('Çoxlu uğursuz cəhd. Hesab müvəqqəti bloklanıb, bir az sonra yenidən cəhd edin.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const ok = await verifyPassword(dealer.passwordHash, password);
    if (!ok) {
      const failed = dealer.failedLogins + 1;
      const lock = failed >= POLICY.maxFailedLogins;
      await this.db.dealer.update({
        where: { id: dealer.id },
        data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + POLICY.lockMinutes * 60_000) : null },
      });
      await this.audit.record(this.actor(dealer, req), lock ? 'login.lockout' : 'login.failed', { attempt: failed });
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }
    if (!dealer.active) {
      await this.audit.record(this.actor(dealer, req), 'login.inactive');
      throw new ForbiddenException('Hesabınız bloklanıb. Ətraflı məlumat üçün account menecerinizlə əlaqə saxlayın.');
    }
    if (dealer.mustChangePassword && dealer.tempPasswordExpiresAt && dealer.tempPasswordExpiresAt < new Date()) {
      await this.audit.record(this.actor(dealer, req), 'login.temp_password_expired');
      throw new UnauthorizedException('Birdəfəlik parolun vaxtı bitib. Account menecerinizdən yenisini istəyin.');
    }

    const token = newToken();
    const otp = newOtp();
    await this.db.loginChallenge.updateMany({ where: { dealerId: dealer.id, consumedAt: null }, data: { consumedAt: new Date() } });
    await this.db.loginChallenge.create({
      data: {
        tokenHash: hmac(token), dealerId: dealer.id, otpHash: hmac(`${token}:${otp}`),
        otpExpiresAt: new Date(Date.now() + POLICY.otpTtlSec * 1000),
        resendAvailableAt: new Date(Date.now() + POLICY.otpResendSec * 1000),
        expiresAt: new Date(Date.now() + POLICY.challengeTtlMin * 60_000),
      },
    });
    await this.sms.send(dealer.phone, this.otpText(otp));
    await this.audit.record(this.actor(dealer, req), 'login.otp_sent');
    return { token, info: this.challengeInfo(dealer.phone) };
  }

  private otpText(otp: string) {
    return `Group Motors Free Stock giris kodu: ${otp}. Kod 3 deqiqe etibarlidir. Kodu hec kime demeyin.`;
  }

  private challengeInfo(phone: string) {
    return { maskedPhone: maskPhone(phone), otpExpiresIn: POLICY.otpTtlSec, resendIn: POLICY.otpResendSec, otpLength: 6 };
  }

  private async loadChallenge(token: string | undefined) {
    if (!token) throw new UnauthorizedException('Giriş sessiyası tapılmadı, yenidən daxil olun');
    const ch = await this.db.loginChallenge.findUnique({ where: { tokenHash: hmac(token) }, include: { dealer: true } });
    if (!ch || ch.consumedAt || ch.expiresAt < new Date() || !ch.dealer.active) throw new UnauthorizedException('Giriş sessiyası bitib, yenidən daxil olun');
    return ch;
  }

  async resend(token: string | undefined, req: Request) {
    const ch = await this.loadChallenge(token);
    if (ch.resendAvailableAt > new Date()) throw new HttpException('Yeni kod üçün bir az gözləyin', HttpStatus.TOO_MANY_REQUESTS);
    if (ch.sentCount >= POLICY.otpMaxSendsPerChallenge) throw new HttpException('Kod limiti doldu, yenidən daxil olun', HttpStatus.TOO_MANY_REQUESTS);
    const otp = newOtp();
    await this.db.loginChallenge.update({
      where: { id: ch.id },
      data: {
        otpHash: hmac(`${token}:${otp}`), attempts: 0, sentCount: { increment: 1 },
        otpExpiresAt: new Date(Date.now() + POLICY.otpTtlSec * 1000),
        resendAvailableAt: new Date(Date.now() + POLICY.otpResendSec * 1000),
      },
    });
    await this.sms.send(ch.dealer.phone, this.otpText(otp));
    await this.audit.record(this.actor(ch.dealer, req), 'login.otp_resent');
    return this.challengeInfo(ch.dealer.phone);
  }

  /** Step 2: SMS OTP. Returns a session token; scope is PASSWORD_CHANGE on first login. */
  async verifyOtp(token: string | undefined, code: string, req: Request) {
    const ch = await this.loadChallenge(token);
    if (ch.otpExpiresAt < new Date()) throw new UnauthorizedException('Kodun vaxtı bitib. Yeni kod istəyin.');
    if (!safeEqual(hmac(`${token}:${code}`), ch.otpHash)) {
      const attempts = ch.attempts + 1;
      const burn = attempts >= POLICY.otpMaxAttempts;
      await this.db.loginChallenge.update({ where: { id: ch.id }, data: { attempts, consumedAt: burn ? new Date() : null } });
      await this.audit.record(this.actor(ch.dealer, req), burn ? 'login.otp_blocked' : 'login.otp_failed', { attempt: attempts });
      if (burn) throw new UnauthorizedException('Kod 3 dəfə yanlış daxil edildi. Yenidən daxil olun.');
      throw new BadRequestException(`Kod yanlışdır. Qalan cəhd: ${POLICY.otpMaxAttempts - attempts}`);
    }
    const consumed = await this.db.loginChallenge.updateMany({ where: { id: ch.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (consumed.count !== 1) throw new UnauthorizedException('Giriş sessiyası bitib, yenidən daxil olun');
    await this.db.dealer.update({ where: { id: ch.dealerId }, data: { failedLogins: 0, lockedUntil: null } });
    const scope = ch.dealer.mustChangePassword ? 'PASSWORD_CHANGE' : 'FULL';
    const session = await this.sessions.create('DEALER', ch.dealerId, scope, req);
    await this.audit.record(this.actor(ch.dealer, req), 'login.success', { scope });
    return { session, mustChangePassword: ch.dealer.mustChangePassword };
  }

  /** First-login password set, or a voluntary change (then currentPassword is required). */
  async setPassword(dealer: Dealer, scope: 'FULL' | 'PASSWORD_CHANGE', newPassword: string, currentPassword: string | undefined, req: Request) {
    if (scope === 'FULL') {
      if (!currentPassword || !(await verifyPassword(dealer.passwordHash, currentPassword)))
        throw new BadRequestException('Cari parol yanlışdır');
    }
    const problems = passwordProblems(newPassword, dealer.voen);
    if (problems.length) throw new BadRequestException({ message: 'Parol tələblərə cavab vermir', problems });
    if (await verifyPassword(dealer.passwordHash, newPassword)) throw new BadRequestException('Yeni parol köhnəsi ilə eyni ola bilməz');
    await this.db.dealer.update({
      where: { id: dealer.id },
      data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false, tempPasswordExpiresAt: null },
    });
    await this.sessions.revokeDealer(dealer.id);
    const session = await this.sessions.create('DEALER', dealer.id, 'FULL', req);
    await this.audit.record(this.actor(dealer, req), scope === 'PASSWORD_CHANGE' ? 'password.initial_set' : 'password.changed');
    return session;
  }
}
