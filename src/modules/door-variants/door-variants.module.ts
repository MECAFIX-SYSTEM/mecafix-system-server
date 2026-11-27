import { Module } from '@nestjs/common'
import { PrismaModule } from 'src/database/prisma.module'
import { DoorVariantsController } from './door-variants.controller'
import { DoorVariantsService } from './door-variants.service'
import { DoorVariantImageStorageService } from './door-variant-image-storage.service'

@Module({
  imports: [PrismaModule],
  controllers: [DoorVariantsController],
  providers: [DoorVariantsService, DoorVariantImageStorageService],
  exports: [DoorVariantImageStorageService],
})
export class DoorVariantsModule {}
