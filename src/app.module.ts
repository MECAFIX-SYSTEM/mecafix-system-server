import { DoorVariantsModule } from './modules/door-variants/door-variants.module'
import { DoorsModule } from './modules/doors/doors.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { MasterDataModule } from './modules/master-data/master-data.module'
import { Module } from '@nestjs/common'
import { AuthModule } from './modules/auth/auth.module'
import { PrismaModule } from './database/prisma.module'
import { InstallationModule } from './modules/installation/installation.module'
import { WarrantyModule } from './modules/warranty/warranty.module'

@Module({
  imports: [
    DoorVariantsModule,
    DoorsModule,
    ProjectsModule,
    MasterDataModule,
    PrismaModule,
    AuthModule,
    InstallationModule,
    WarrantyModule,
  ],
})
export class AppModule {}
