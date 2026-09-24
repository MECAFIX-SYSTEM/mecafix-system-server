import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { RolesGuard } from './common/guards/roles.guard'
import { FinancialMaskInterceptor } from './common/interceptors/financial-mask.interceptor'
import { PrismaModule } from './database/prisma.module'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    PrismaModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: FinancialMaskInterceptor,
    },
  ],
})
export class AppModule {}
