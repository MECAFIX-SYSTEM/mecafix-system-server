import { ApiProperty } from '@nestjs/swagger'
import { IsNumber, IsPositive, IsNotEmpty } from 'class-validator'

export class VerifyGlassDto {
  @ApiProperty({ example: 675, description: 'Kích thước lọt lòng rộng (W) thợ đo thực tế sau khi ép khung (mm)' })
  @IsNumber()
  @IsPositive()
  @IsNotEmpty({ message: 'Chiều rộng thực tế không được để trống' })
  glassActualW: number

  @ApiProperty({ example: 2010, description: 'Kích thước lọt lòng cao (H) thợ đo thực tế sau khi ép khung (mm)' })
  @IsNumber()
  @IsPositive()
  @IsNotEmpty({ message: 'Chiều cao thực tế không được để trống' })
  glassActualH: number
}
