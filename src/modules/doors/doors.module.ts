import { Module } from '@nestjs/common'
import { DoorsService } from './doors.service'
import { DoorsController } from './doors.controller'
import { PrismaModule } from 'src/database/prisma.module'

@Module({
  imports: [PrismaModule],
  controllers: [DoorsController],
  providers: [DoorsService],
  exports: [DoorsService],
})
export class DoorsModule {}
