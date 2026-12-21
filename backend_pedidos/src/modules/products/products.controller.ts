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
  UseInterceptors,
  UploadedFile,
  Query,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ReorderDto } from '../../common/dto/reorder.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import {
  imageFileFilter,
  imageUploadLimits,
} from '../../common/utils/upload-limits.util';
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';

@Controller(':tenant/products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  findAll(
    @TenantId() tenantId: string,
    @Query() paginationDto?: PaginationDto,
  ) {
    return this.productsService.findAll(tenantId, paginationDto);
  }

  @Get('admin')
  @UseGuards(JwtAuthGuard)
  findAllAdmin(
    @TenantId() tenantId: string,
    @Query() paginationDto?: PaginationDto,
  ) {
    return this.productsService.findAllAdmin(tenantId, paginationDto);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.productsService.findOne(id, tenantId);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: imageUploadLimits(1),
      fileFilter: imageFileFilter,
    }),
  )
  create(
    @Body() dto: CreateProductDto,
    @UploadedFile() file: Express.Multer.File,
    @TenantId() tenantId: string,
  ) {
    return this.productsService.create(dto, tenantId, file);
  }

  @Patch('admin/order')
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  reorder(@Body() dto: ReorderDto, @TenantId() tenantId: string) {
    return this.productsService.reorder(dto.ids, tenantId);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: imageUploadLimits(1),
      fileFilter: imageFileFilter,
    }),
  )
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
    @UploadedFile() file: Express.Multer.File,
    @TenantId() tenantId: string,
  ) {
    return this.productsService.update(id, dto, tenantId, file);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  remove(@Param('id', ParseUUIDPipe) id: string, @TenantId() tenantId: string) {
    return this.productsService.remove(id, tenantId);
  }

  @Patch(':id/activate')
  @UseGuards(JwtAuthGuard)
  activate(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.productsService.activate(id, tenantId);
  }

  @Patch(':id/hide')
  @UseGuards(JwtAuthGuard)
  hide(@Param('id', ParseUUIDPipe) id: string, @TenantId() tenantId: string) {
    return this.productsService.hide(id, tenantId);
  }

  @Delete(':id/image')
  @UseGuards(JwtAuthGuard)
  removeImage(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.productsService.removeImage(id, tenantId);
  }
}
