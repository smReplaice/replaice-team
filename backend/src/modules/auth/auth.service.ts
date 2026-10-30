import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService, sha256, randomToken } from '../users/users.service';
import { AuthUser } from '../../common/constants';
import { NotificationService } from '../notification/notification.service';
import { EmailQueueService } from '../notification/email-queue.service';

@Injectable()
export class AuthService {
  private resetAttempts = new Map<string, number>();

  constructor(
    private users: UsersService,
    private jwt: JwtService,
    private queue: EmailQueueService,
  ) {}

  private async issueTokens(user: any) {
    const payload = {
      sub: String(user._id),
      employeeId: user.employeeId ? String(user.employeeId) : undefined,
      email: user.email,
      name: user.name,
      roles: user.roles,
    };
    const accessToken = await this.jwt.signAsync(payload, {
      secret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret',
      expiresIn: (process.env.JWT_ACCESS_TTL || '900s') as any,
    });
    const refreshToken = await this.jwt.signAsync(
      { sub: payload.sub, jti: randomToken() },
      {
        secret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret',
        expiresIn: (process.env.JWT_REFRESH_TTL || '7d') as any,
      },
    );
    // Single active session: store hash of the current refresh token for rotation.
    await this.users.update(String(user._id), { refreshTokenHash: sha256(refreshToken) });
    return { accessToken, refreshToken };
  }

  async login(email: string, password: string) {
    const user = await this.users.findByEmail(email);
    if (!user) throw new UnauthorizedException('Invalid credentials');
    if (user.status === 'DISABLED') throw new ForbiddenException('Account disabled');
    const ok = await this.users.comparePassword(user, password);
    if (!ok) throw new UnauthorizedException('Invalid credentials');
    if (user.status === 'INVITED') {
      throw new ForbiddenException('Account not activated. Use the activation link sent to your email.');
    }
    const tokens = await this.issueTokens(user);
    return {
      ...tokens,
      user: this.sanitize(user),
    };
  }

  async refresh(refreshToken: string) {
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret',
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const user = await this.users.findByIdWithHash(payload.sub);
    if (!user || !user.refreshTokenHash) throw new UnauthorizedException('Invalid refresh token');
    if (user.refreshTokenHash !== sha256(refreshToken)) {
      // Token reuse detected — revoke the session.
      await this.users.update(String(user._id), { refreshTokenHash: '' });
      throw new UnauthorizedException('Refresh token reuse detected. Please log in again.');
    }
    const tokens = await this.issueTokens(user);
    return { ...tokens, user: this.sanitize(user) };
  }

  async logout(userId: string) {
    await this.users.update(userId, { refreshTokenHash: '' });
    return { success: true };
  }

  async me(userId: string) {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException();
    return this.sanitize(user);
  }

  async activate(token: string, password: string) {
    const user = await this.users.findByActivationToken(token);
    if (!user) throw new BadRequestException('Invalid or expired activation link');
    if (user.status === 'DISABLED') throw new ForbiddenException('Account disabled');
    if (user.resetTokenExpiresAt && new Date(user.resetTokenExpiresAt) < new Date()) {
      throw new BadRequestException('This link has expired. Please request a new one.');
    }
    await this.users.setPassword(String(user._id), password);
    await this.users.update(String(user._id), {
      status: 'ACTIVE',
      activationToken: '',
      resetTokenExpiresAt: undefined,
    });
    return { success: true, email: user.email };
  }

  /**
   * Self-service password reset. Always returns success (no account enumeration),
   * rate-limited per email. Emails a 1-hour, single-use link that reuses the
   * invitation activation flow (/activate?token=…).
   */
  async requestPasswordReset(email: string) {
    const key = email.toLowerCase().trim();
    const now = Date.now();
    const last = this.resetAttempts.get(key) || 0;
    if (now - last < 60_000) return { success: true };
    this.resetAttempts.set(key, now);

    const user = await this.users.findByEmail(key).catch(() => null);
    if (!user || user.status === 'DISABLED') return { success: true };

    const token = randomToken();
    const expires = new Date(Date.now() + 3600_000);
    await this.users.update(String(user._id), {
      activationToken: token,
      resetTokenExpiresAt: expires,
      refreshTokenHash: '',
    });
    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    await this.queue.emit('password.reset_requested', String(user._id), [
      {
        kind: 'email',
        templateKey: 'password_reset',
        to: [{ email: user.email, userId: String(user._id) }],
        vars: {
          employeeName: user.name,
          resetUrl: `${appUrl}/activate?token=${token}`,
        },
        relatedEntityType: 'password_reset',
        relatedEntityId: String(user._id),
        category: 'SECURITY',
      },
    ]);
    return { success: true };
  }

  /** HR resets a user's access: revokes sessions and returns a one-time activation link. */
  async resetAccess(userId: string, appUrl: string) {
    const token = randomToken();
    await this.users.update(userId, {
      status: 'ACTIVE',
      activationToken: token,
      refreshTokenHash: '',
    });
    return { activationLink: `${appUrl}/activate?token=${token}` };
  }

  private sanitize(user: any) {
    return {
      id: String(user._id),
      email: user.email,
      name: user.name,
      roles: user.roles,
      employeeId: user.employeeId ? String(user.employeeId) : null,
      preferences: user.preferences || {},
    };
  }
}

export interface AuthedRequest {
  user: AuthUser;
}
