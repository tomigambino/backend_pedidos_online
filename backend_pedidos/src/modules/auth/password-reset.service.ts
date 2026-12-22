import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import {
  DataSource,
  EntityManager,
  IsNull,
  MoreThan,
  Repository,
} from 'typeorm';
import { getAppUrl } from '../../common/utils/app-url.util';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { User } from './entities/user.entity';

export const RESET_LINK_MINUTES = 30;

const INVALID_LINK = 'El enlace venció o ya se usó. Pedí uno nuevo.';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Anula los enlaces sin usar de un usuario. */
export async function cancelResetLinks(
  manager: EntityManager,
  userId: string,
): Promise<void> {
  await manager.update(
    PasswordResetToken,
    { userId, usedAt: IsNull() },
    { usedAt: new Date() },
  );
}

@Injectable()
export class PasswordResetService {
  constructor(
    @InjectRepository(PasswordResetToken)
    private readonly tokenRepo: Repository<PasswordResetToken>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  async createLink(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.tokenRepo.insert({
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + RESET_LINK_MINUTES * 60_000),
    });
    // Lo que va después del # no se envía al servidor ni queda en sus registros.
    return `${getAppUrl(this.configService)}/admin/restablecer#${token}`;
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const usable = {
      tokenHash: hashToken(dto.token),
      usedAt: IsNull(),
      expiresAt: MoreThan(new Date()),
    };
    // Se busca antes de calcular el hash de la contraseña, que es lento.
    const link = await this.tokenRepo.findOneBy(usable);
    if (!link) throw new BadRequestException(INVALID_LINK);
    const password = await bcrypt.hash(dto.newPassword, 10);

    await this.dataSource.transaction(async (manager) => {
      // Primero se actualiza el usuario: su bloqueo ordena los usos simultáneos.
      const user = await manager.update(
        User,
        { id: link.userId, isActive: true },
        { password, tokenVersion: () => 'token_version + 1' },
      );
      const claimed = await manager.update(PasswordResetToken, usable, {
        usedAt: new Date(),
      });
      // Si falla, la transacción también deshace el cambio de contraseña.
      if (!user.affected || !claimed.affected) {
        throw new BadRequestException(INVALID_LINK);
      }
      await cancelResetLinks(manager, link.userId);
    });
  }
}
