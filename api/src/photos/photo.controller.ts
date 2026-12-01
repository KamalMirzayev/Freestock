import { Controller, Get, Header, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Response } from 'express';
import { PhotoService } from './photo.service';

/** Model photos are marketing images (no prices or VINs), served publicly with long caching; URLs are versioned. */
@Controller('photos')
@SkipThrottle()
export class PhotoController {
  constructor(private readonly photos: PhotoService) {}

  @Get(':id')
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  @Header('X-Content-Type-Options', 'nosniff')
  async get(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    res.type('image/webp').send(await this.photos.get(id));
  }
}
