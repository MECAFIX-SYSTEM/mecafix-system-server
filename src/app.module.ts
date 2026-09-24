import { MasterDataModule } from './modules/master-data/master-data.module'
import { Module } from '@nestjs/common'
import { AuthModule } from './modules/auth/auth.module'
import { PrismaModule } from './database/prisma.module'

@Module({
  imports: [MasterDataModule, PrismaModule, AuthModule],
})
export class AppModule {}
