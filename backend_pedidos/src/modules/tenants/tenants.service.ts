import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Tenant } from './entities/tenant.entity';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { TenantConfigResponseDto } from './dto/tenant-config-response.dto';
import { SchedulesService } from './schedules.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { isHttpUrl } from '../../common/utils/is-http-url.util';

@Injectable()
export class TenantsService {
  constructor(
    @InjectRepository(Tenant)
    private readonly tenantRepo: Repository<Tenant>,
    private readonly schedulesService: SchedulesService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  async update(
    tenantId: string,
    dto: UpdateTenantDto,
    files?: {
      logo?: Express.Multer.File[];
      banner?: Express.Multer.File[];
    },
  ): Promise<TenantConfigResponseDto> {
    const tenant = await this.findOneOrFail(tenantId);
    if (dto.name !== undefined) tenant.name = dto.name;
    if (dto.primaryColor !== undefined) tenant.primaryColor = dto.primaryColor;
    if (dto.secondaryColor !== undefined)
      tenant.secondaryColor = dto.secondaryColor;
    if (dto.description !== undefined) tenant.description = dto.description;
    if (dto.whatsapp !== undefined) tenant.whatsapp = dto.whatsapp;
    if (dto.address !== undefined) tenant.address = dto.address;
    if (dto.cbu !== undefined) tenant.cbu = dto.cbu;
    if (dto.alias !== undefined) tenant.alias = dto.alias;
    if (dto.accountHolder !== undefined)
      tenant.accountHolder = dto.accountHolder;
    if (dto.bank !== undefined) tenant.bank = dto.bank;
    if (dto.isOpen !== undefined) tenant.isOpen = dto.isOpen;
    if (dto.deliveryCostEnabled !== undefined)
      tenant.deliveryCostEnabled = dto.deliveryCostEnabled;
    if (dto.deliveryCost !== undefined) tenant.deliveryCost = dto.deliveryCost;
    if (dto.pickupDelayMinutes !== undefined)
      tenant.pickupDelayMinutes = dto.pickupDelayMinutes;
    if (dto.deliveryDelayMinutes !== undefined)
      tenant.deliveryDelayMinutes = dto.deliveryDelayMinutes;
    const folder = `pedilo/${tenant.slug}/branding/`;
    const logo = files?.logo?.[0];
    const banner = files?.banner?.[0];
    if (logo) {
      if (tenant.logo) {
        this.cloudinaryService.deleteImage(tenant.logo).catch(() => {});
      }
      tenant.logo = await this.cloudinaryService.uploadImage(
        logo.buffer,
        folder,
      );
    }
    if (banner) {
      if (tenant.banner) {
        this.cloudinaryService.deleteImage(tenant.banner).catch(() => {});
      }
      tenant.banner = await this.cloudinaryService.uploadImage(
        banner.buffer,
        folder,
      );
    }
    await this.tenantRepo.save(tenant);
    return this.getConfig(tenantId);
  }

  async getConfig(tenantId: string): Promise<TenantConfigResponseDto> {
    const tenant = await this.findOneOrFail(tenantId);
    const [regular, exceptions] = await Promise.all([
      this.schedulesService.findSchedule(tenantId),
      this.schedulesService.findExceptions(tenantId),
    ]);

    return {
      name: tenant.name,
      logo: isHttpUrl(tenant.logo) ? tenant.logo : null,
      banner: isHttpUrl(tenant.banner) ? tenant.banner : null,
      primaryColor: tenant.primaryColor,
      secondaryColor: tenant.secondaryColor,
      description: tenant.description,
      whatsapp: tenant.whatsapp,
      address: tenant.address,
      cbu: tenant.cbu,
      alias: tenant.alias,
      accountHolder: tenant.accountHolder,
      bank: tenant.bank,
      isOpen: tenant.isOpen,
      deliveryCostEnabled: tenant.deliveryCostEnabled,
      deliveryCost: tenant.deliveryCost ? Number(tenant.deliveryCost) : null,
      pickupDelayMinutes: tenant.pickupDelayMinutes,
      deliveryDelayMinutes: tenant.deliveryDelayMinutes,
      schedule: { regular, exceptions },
    };
  }

  async removeBrandingImage(
    tenantId: string,
    field: 'logo' | 'banner',
  ): Promise<TenantConfigResponseDto> {
    const tenant = await this.findOneOrFail(tenantId);
    if (field === 'logo' && tenant.logo) {
      await this.cloudinaryService.deleteImage(tenant.logo);
      tenant.logo = null;
    } else if (field === 'banner' && tenant.banner) {
      await this.cloudinaryService.deleteImage(tenant.banner);
      tenant.banner = null;
    }
    await this.tenantRepo.save(tenant);
    return this.getConfig(tenantId);
  }

  private async findOneOrFail(tenantId: string): Promise<Tenant> {
    const tenant = await this.tenantRepo.findOne({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('Tenant no encontrado');
    return tenant;
  }
}
