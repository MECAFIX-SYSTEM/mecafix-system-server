import { ProductionAssignmentModule } from './modules/productionAssignment/productionassignment.module'
import { AutoAssignmentConfigModule } from './modules/system-config/autoassignmentconfig.module'
/* eslint-disable @typescript-eslint/require-await */
import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { MongooseModule } from '@nestjs/mongoose'
import { PrismaModule } from './database/prisma.module'
import { AuthModule } from './modules/auth/auth.module'
import { NotificationsModule } from './modules/notifications/notifications.module'
import { CutListModule } from './modules/doorCutItem/cutlist.module'
import { DoorVariantsModule } from './modules/door-variants/door-variants.module'
import { Door2DModule } from './modules/door2D/door2d.module'
import { DoorsModule } from './modules/doors/doors.module'
import { GlassOrderModule } from './modules/glassOrder/glassorder.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { AluminumProfilesModule } from './modules/aluminum-profiles/aluminum-profiles.module'
import { QcModule } from './modules/qc/qc.module'
import { DoorAssignmentsModule } from './modules/door-assignments/door-assignments.module'
import { PricingCatalogModule } from './modules/pricing-catalog/pricing-catalog.module'
import { SurveyAssignmentModule } from './modules/survey-assignment/surveyassignment.module'

@Module({
  imports: [
    // 1. Quản lý biến môi trường toàn cục (.env)
    ConfigModule.forRoot({
      isGlobal: true,
    }),

    // 2. Kết nối cơ sở dữ liệu MongoDB dành riêng cho Notifications
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        uri: configService.get<string>('MONGODB_URI'),
      }),
      inject: [ConfigService],
    }),

    // 3. Cơ sở dữ liệu cốt lõi Supabase PostgreSQL
    PrismaModule,

    // 4. Các module phân hệ hệ thống
    AuthModule,
    NotificationsModule,
    ProjectsModule,
    DoorsModule,
    DoorVariantsModule,
    Door2DModule,
    CutListModule,
    GlassOrderModule,
    AluminumProfilesModule,
    QcModule,
    DoorAssignmentsModule,
    PricingCatalogModule,
    AutoAssignmentConfigModule,
    SurveyAssignmentModule,
    ProductionAssignmentModule,
  ],
})
export class AppModule {}
