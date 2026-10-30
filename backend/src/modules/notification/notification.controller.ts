import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { IsArray, IsIn, IsOptional, IsString } from 'class-validator';
import { JwtService } from '@nestjs/jwt';
import { NotificationService } from './notification.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/constants';
import { Public } from '../../common/decorators/public.decorator';

class UpdatePrefsDto {
  @IsArray() entries: { eventType: string; emailEnabled?: boolean; inAppEnabled?: boolean }[];
}

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationController {
  constructor(
    private svc: NotificationService,
    private jwt: JwtService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('filter') filter?: 'all' | 'unread' | 'archived',
    @Query('category') category?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.list(user.userId, {
      filter: (filter as any) || 'all',
      category,
      q,
      page: Number(page || 1),
      limit: Number(limit || 25),
    });
  }

  @Get('unread-count')
  unread(@CurrentUser() user: AuthUser) {
    return this.svc.unreadCount(user.userId);
  }

  @Patch(':id/read')
  read(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.markRead(user.userId, id);
  }

  @Patch('read-all')
  readAll(@CurrentUser() user: AuthUser) {
    return this.svc.markAllRead(user.userId);
  }

  @Patch(':id/archive')
  archive(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.archive(user.userId, id);
  }

  @Get('preferences')
  preferences(@CurrentUser() user: AuthUser) {
    return this.svc.getPreferences(user.userId);
  }

  @Patch('preferences')
  updatePreferences(@CurrentUser() user: AuthUser, @Body() dto: UpdatePrefsDto) {
    return this.svc.updatePreferences(user.userId, dto.entries);
  }

  /**
   * Server-Sent Events stream — realtime notifications.
   * EventSource cannot set headers, so the access token rides the query string;
   * it is validated exactly like the Authorization header and the stream is
   * scoped strictly to that user.
   */
  @Public() // handler performs its own JWT verification (EventSource can't send headers)
  @Get('stream')
  async stream(@Req() req: Request, @Res() res: Response) {
    let payload: any;
    const token = (req.query as any)?.access_token as string | undefined;
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7)
      : token;
    if (!bearer) throw new UnauthorizedException('Missing token');
    try {
      payload = await this.jwt.verifyAsync(bearer, {
        secret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret',
      });
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
    const userId = payload.sub as string;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(`retry: 5000\n\n`);
    res.write(`event: ready\ndata: {"userId":"${userId}"}\n\n`);

    const unregister = this.svc.registerSse({
      userId,
      write: (event, data) => res.write(`event: ${event}\ndata: ${data}\n\n`),
    });
    const heartbeat = setInterval(() => res.write(`: ping\n\n`), 25_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      unregister();
    });
  }
}

