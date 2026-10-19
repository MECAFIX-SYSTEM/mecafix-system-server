import { Door2DModule } from './modules/door2D/door2d.module'
import { DoorVariantsModule } from './modules/door-variants/door-variants.module'
import { DoorsModule } from './modules/doors/doors.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { Module } from '@nestjs/common'
import { AuthModule } from './modules/auth/auth.module'
import { PrismaModule } from './database/prisma.module'
import { InstallationModule } from './modules/installation/installation.module'
import { WarrantyModule } from './modules/warranty/warranty.module'
import { GlassOrderModule } from './modules/glassOrder/glassorder.module'

@Module({
  imports: [
    Door2DModule,
    DoorVariantsModule,
    DoorsModule,
    ProjectsModule,
    PrismaModule,
    AuthModule,
    InstallationModule,
    WarrantyModule,
    GlassOrderModule,
  ],
})
export class AppModule {}
