import { CutListModule } from './modules/doorCutItem/cutlist.module'
import { Module } from '@nestjs/common'
import { PrismaModule } from './database/prisma.module'
import { AuthModule } from './modules/auth/auth.module'
import { DoorVariantsModule } from './modules/door-variants/door-variants.module'
import { Door2DModule } from './modules/door2D/door2d.module'
import { DoorsModule } from './modules/doors/doors.module'
import { GlassOrderModule } from './modules/glassOrder/glassorder.module'
import { InstallationModule } from './modules/installation/installation.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { WarrantyModule } from './modules/warranty/warranty.module'
import { AluminumProfilesModule } from './modules/aluminum-profiles/aluminum-profiles.module'

@Module({
  imports: [
    CutListModule,
    Door2DModule,
    DoorVariantsModule,
    DoorsModule,
    ProjectsModule,
    PrismaModule,
    AuthModule,
    InstallationModule,
    WarrantyModule,
    GlassOrderModule,
    AluminumProfilesModule,
  ],
})
export class AppModule {}
