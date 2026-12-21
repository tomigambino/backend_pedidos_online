import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  HttpCode,
  Body,
  Param,
  ParseUUIDPipe,
  UseGuards,
  Query,
} from '@nestjs/common';
import { CategoriesService } from './categories.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ReorderDto } from '../../common/dto/reorder.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';

@Controller(':tenant/categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  findAll(
    @TenantId() tenantId: string,
    @Query() paginationDto?: PaginationDto,
  ) {
    return this.categoriesService.findAll(tenantId, paginationDto);
  }

  @Get('admin')
  @UseGuards(JwtAuthGuard)
  findAllAdmin(
    @TenantId() tenantId: string,
    @Query() paginationDto?: PaginationDto,
  ) {
    return this.categoriesService.findAllAdmin(tenantId, paginationDto);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.categoriesService.findOne(id, tenantId);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  create(@Body() dto: CreateCategoryDto, @TenantId() tenantId: string) {
    return this.categoriesService.create(dto, tenantId);
  }

  @Patch('admin/order')
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  reorder(@Body() dto: ReorderDto, @TenantId() tenantId: string) {
    return this.categoriesService.reorder(dto.ids, tenantId);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
    @TenantId() tenantId: string,
  ) {
    return this.categoriesService.update(id, dto, tenantId);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  remove(@Param('id', ParseUUIDPipe) id: string, @TenantId() tenantId: string) {
    return this.categoriesService.remove(id, tenantId);
  }

  @Patch(':id/activate')
  @UseGuards(JwtAuthGuard)
  activate(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.categoriesService.activate(id, tenantId);
  }

  @Patch(':id/hide')
  @UseGuards(JwtAuthGuard)
  hide(@Param('id', ParseUUIDPipe) id: string, @TenantId() tenantId: string) {
    return this.categoriesService.hide(id, tenantId);
  }
}
