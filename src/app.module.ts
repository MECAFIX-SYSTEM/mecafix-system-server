import { NotificationsModule } from './modules/notifications/notifications.module'
import { CutListModule } from './modules/doorCutItem/cutlist.module'
import { Module } from '@nestjs/common'
import { PrismaModule } from './database/prisma.module'
import { AuthModule } from './modules/auth/auth.module'
import { DoorVariantsModule } from './modules/door-variants/door-variants.module'
import { Door2DModule } from './modules/door2D/door2d.module'
import { DoorsModule } from './modules/doors/doors.module'
import { GlassOrderModule } from './modules/glassOrder/glassorder.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { AluminumProfilesModule } from './modules/aluminum-profiles/aluminum-profiles.module'
import { QcModule } from './modules/qc/qc.module'

@Module({
  imports: [
    NotificationsModule,
    CutListModule,
    Door2DModule,
    DoorVariantsModule,
    DoorsModule,
    ProjectsModule,
    QcModule,
    PrismaModule,
    AuthModule,
    GlassOrderModule,
    AluminumProfilesModule,
  ],
})
export class AppModule {}
