import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseUUIDPipe,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { TenantsService } from './tenants.service';
import { SchedulesService } from './schedules.service';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { CreateRegularScheduleDto } from './dto/create-regular-schedule.dto';
import { UpdateRegularScheduleDto } from './dto/update-regular-schedule.dto';
import { CreateExceptionDto } from './dto/create-exception.dto';
import { UpdateExceptionDto } from './dto/update-exception.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import {
  imageFileFilter,
  imageUploadLimits,
} from '../../common/utils/upload-limits.util';
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';

@Controller(':tenant')
export class TenantsController {
  constructor(
    private readonly tenantsService: TenantsService,
    private readonly schedulesService: SchedulesService,
  ) {}

  @Get('availability')
  getAvailability(@TenantId() tenantId: string) {
    return this.tenantsService.getConfig(tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('admin/tenants')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'logo', maxCount: 1 },
        { name: 'banner', maxCount: 1 },
      ],
      { limits: imageUploadLimits(2), fileFilter: imageFileFilter },
    ),
  )
  update(
    @Body() dto: UpdateTenantDto,
    @UploadedFiles()
    files: {
      logo?: Express.Multer.File[];
      banner?: Express.Multer.File[];
    },
    @TenantId() tenantId: string,
  ) {
    return this.tenantsService.update(tenantId, dto, files);
  }

  @UseGuards(JwtAuthGuard)
  @Get('admin/schedule')
  findSchedule(@TenantId() tenantId: string) {
    return this.schedulesService.findSchedule(tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Post('admin/schedule')
  createSchedule(
    @Body() dto: CreateRegularScheduleDto,
    @TenantId() tenantId: string,
  ) {
    return this.schedulesService.createSchedule(dto, tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('admin/schedule/:id')
  updateSchedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRegularScheduleDto,
    @TenantId() tenantId: string,
  ) {
    return this.schedulesService.updateSchedule(id, dto, tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('admin/schedule/:id')
  deleteSchedule(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.schedulesService.deleteSchedule(id, tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('admin/exceptions')
  findExceptions(@TenantId() tenantId: string) {
    return this.schedulesService.findExceptions(tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Post('admin/exceptions')
  createException(
    @Body() dto: CreateExceptionDto,
    @TenantId() tenantId: string,
  ) {
    return this.schedulesService.createException(dto, tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('admin/exceptions/:id')
  updateException(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExceptionDto,
    @TenantId() tenantId: string,
  ) {
    return this.schedulesService.updateException(id, dto, tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('admin/exceptions/:id')
  deleteException(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.schedulesService.deleteException(id, tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('admin/tenants/logo')
  removeLogo(@TenantId() tenantId: string) {
    return this.tenantsService.removeBrandingImage(tenantId, 'logo');
  }

  @UseGuards(JwtAuthGuard)
  @Delete('admin/tenants/banner')
  removeBanner(@TenantId() tenantId: string) {
    return this.tenantsService.removeBrandingImage(tenantId, 'banner');
  }
}
