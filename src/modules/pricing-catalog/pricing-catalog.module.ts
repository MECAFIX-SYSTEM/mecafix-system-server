import { Module } from '@nestjs/common'
import { PrismaModule } from '../../database/prisma.module'
import { PricingCatalogController } from './pricing-catalog.controller'
import { PricingCatalogService } from './pricing-catalog.service'

@Module({
  imports: [PrismaModule],
  controllers: [PricingCatalogController],
  providers: [PricingCatalogService],
  exports: [PricingCatalogService],
})
export class PricingCatalogModule {}
