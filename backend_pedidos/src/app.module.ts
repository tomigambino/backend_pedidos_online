import {
  Module,
  NestModule,
  MiddlewareConsumer,
  RequestMethod,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { TenantsModule } from './modules/tenants/tenants.module';
import { AuthModule } from './modules/auth/auth.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { ProductsModule } from './modules/products/products.module';
import { OrdersModule } from './modules/orders/orders.module';
import { TenantMiddleware } from './core/tenant/tenant.middleware';
import { Tenant } from './modules/tenants/entities/tenant.entity';

@Module({
  imports: [
    TenantsModule,
    AuthModule,
    CategoriesModule,
    ProductsModule,
    OrdersModule,
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot({
      throttlers: [
        {
          name: 'default',
          ttl: 60000,
          limit: 100000,
        },
      ],
      errorMessage: 'Demasiados intentos. Esperá un minuto y volvé a probar.',
    }),
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: parseInt(process.env.DB_PORT || '5432'),
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      entities: [__dirname + '/**/*.entity{.ts,.js}'],
      synchronize: true,
      extra: {
        max: 30, // conexiones máximas en el pool
        connectionTimeoutMillis: 5000, // falla rápido en vez de colgar 60s
      },
    }),
    TypeOrmModule.forFeature([Tenant]),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantMiddleware).forRoutes(
      { path: '/:tenant/orders', method: RequestMethod.GET },
      { path: '/:tenant/orders', method: RequestMethod.POST },
      { path: '/:tenant/orders/:uuid/track', method: RequestMethod.GET },
      { path: '/:tenant/categories', method: RequestMethod.ALL },
      { path: '/:tenant/products', method: RequestMethod.ALL },
      { path: '/:tenant/products/admin', method: RequestMethod.GET },
      {
        path: '/:tenant/orders/:uuid/customer/phone',
        method: RequestMethod.PATCH,
      },
      { path: '/:tenant/availability', method: RequestMethod.GET },
      { path: '/:tenant/admin/*path', method: RequestMethod.ALL },
      {
        path: '/:tenant/orders/:uuid/status-stream',
        method: RequestMethod.GET,
      },
    );
  }
}
