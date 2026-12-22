import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { User } from './entities/user.entity';
import { Tenant } from '../tenants/entities/tenant.entity';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { cancelResetLinks } from './password-reset.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtPayload } from './strategies/jwt.strategy';
import { UserRole } from '../../common/enums/user-role.enum';

const DUMMY_HASH =
  '$2b$10$OKpvlxHkCkKqe7GvvuNakug7G9UPV9PithgjB7PXtmkrwtOf1c6Xm';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Tenant)
    private readonly tenantRepo: Repository<Tenant>,
    private readonly jwtService: JwtService,
    private readonly dataSource: DataSource,
  ) {}

  async register(dto: RegisterDto) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const existingUser = await queryRunner.manager.findOne(User, {
        where: { email: dto.email },
      });
      if (existingUser) {
        throw new BadRequestException('Email ya registrado');
      }

      const existingTenant = await queryRunner.manager.findOne(Tenant, {
        where: { slug: dto.tenantSlug },
      });
      if (existingTenant) {
        throw new BadRequestException('Slug de negocio no disponible');
      }

      const tenant = queryRunner.manager.create(Tenant, {
        name: dto.tenantName,
        slug: dto.tenantSlug,
      });
      const savedTenant = await queryRunner.manager.save(tenant);

      const passwordHash = await bcrypt.hash(dto.password, 10);
      const user = queryRunner.manager.create(User, {
        email: dto.email,
        password: passwordHash,
        role: UserRole.OWNER,
        tenantId: savedTenant.id,
      });
      const savedUser = await queryRunner.manager.save(user);

      await queryRunner.commitTransaction();

      return { accessToken: this.signToken(savedUser) };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async login(dto: LoginDto): Promise<{ accessToken: string }> {
    const user = await this.userRepo.findOne({
      where: { email: dto.email },
    });

    const isValid = await bcrypt.compare(
      dto.password,
      user?.password ?? DUMMY_HASH,
    );
    if (!user || !isValid || !user.isActive) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    return { accessToken: this.signToken(user) };
  }

  async closeAllSessions(userId: string): Promise<void> {
    await this.userRepo.increment({ id: userId }, 'tokenVersion', 1);
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
  ): Promise<{ accessToken: string }> {
    const user = await this.userRepo.findOneByOrFail({ id: userId });
    const wrongPassword = 'La contraseña actual no es correcta';
    if (!(await bcrypt.compare(dto.currentPassword, user.password))) {
      // 400 y no 401: la sesión sigue siendo válida.
      throw new BadRequestException(wrongPassword);
    }

    // Se compara el hash anterior para que, entre dos cambios simultáneos, el
    // segundo no pise al primero.
    const password = await bcrypt.hash(dto.newPassword, 10);
    await this.dataSource.transaction(async (manager) => {
      const result = await manager.update(
        User,
        { id: userId, password: user.password },
        { password, tokenVersion: () => 'token_version + 1' },
      );
      if (!result.affected) throw new BadRequestException(wrongPassword);
      await cancelResetLinks(manager, userId);
    });

    return {
      accessToken: this.signToken(
        await this.userRepo.findOneByOrFail({ id: userId }),
      ),
    };
  }

  async getMe(userId: string) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['tenant'],
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    return {
      email: user.email,
      tenantSlug: user.tenant.slug,
      tenantName: user.tenant.name,
    };
  }

  private signToken(user: User): string {
    const payload: JwtPayload = {
      userId: user.id,
      tenantId: user.tenantId,
      tokenVersion: user.tokenVersion,
    };
    return this.jwtService.sign(payload);
  }
}
