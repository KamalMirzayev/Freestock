import { Controller, Get, Param, ParseUUIDPipe, Req, Res, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { COOKIES } from '../common/http';
import { SessionService } from '../auth/session.service';
import { PhotoService } from './photo.service';
import { LruCache, watermark } from './watermark';

/**
 * Model photos. Only signed-in users get them, each with the viewer's name burned in (a dealer's company name and
 * VÖEN, or the admin's name), so a photo shared elsewhere shows whose account it came from.
 * Ids are never reused (a re-import creates new ones), so the browser may keep its own copy.
 */
@Controller('photos')
@SkipThrottle()
export class PhotoController {
  private readonly marked = new LruCache<Buffer>(400);
  constructor(private readonly photos: PhotoService, private readonly sessions: SessionService) {}

  @Get('i/:id')
  image(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    return this.send(`i:${id}`, () => this.photos.image(id), req, res);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    return this.send(`m:${id}`, () => this.photos.get(id), req, res);
  }

  private async send(key: string, load: () => Promise<Buffer>, req: Request, res: Response) {
    const token = req.cookies?.[COOKIES.session];
    const dealer = (await this.sessions.validate(token, 'DEALER'))?.dealer;
    const admin = dealer ? null : (await this.sessions.validate(token, 'ADMIN'))?.admin;
    if (!dealer && !admin) throw new UnauthorizedException('Sessiya bitib, yenidən daxil olun');
    // Whoever is signed in: the dealer company (one login per VÖEN) or the admin by name.
    const label = dealer ? `${dealer.name} · VÖEN ${dealer.voen}` : `${admin!.name} · Group Motors`;
    const k = `${key}:${label}`;
    const body = this.marked.get(k) ?? (await watermark(await load(), label));
    this.marked.set(k, body);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Vary', 'Cookie');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('image/webp').send(body);
  }
}
