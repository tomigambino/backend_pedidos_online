import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Request } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity';

export type JwtPayload = {
  userId: string;
  tenantId: string;
  tokenVersion: number;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) =>
          (req?.cookies as Record<string, string> | undefined)?.access_token ??
          null,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  // Se consulta el usuario en cada pedido para que desactivarlo o cerrar sus
  // sesiones tenga efecto en el momento, y no cuando venza el token (7 días).
  async validate(payload: JwtPayload) {
    const user = await this.userRepo.findOneBy({
      id: payload.userId,
      tenantId: payload.tenantId,
      tokenVersion: payload.tokenVersion ?? -1,
      isActive: true,
    });
    if (!user) throw new UnauthorizedException();
    return { userId: user.id, tenantId: user.tenantId };
  }
}
