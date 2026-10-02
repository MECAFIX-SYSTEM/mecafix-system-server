import { ApiProperty } from '@nestjs/swagger'
import { DoorType } from '@prisma/client'

export class DoorVariantResponseDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  variantKey: string

  @ApiProperty()
  name: string

  @ApiProperty({ enum: DoorType })
  doorType: DoorType

  @ApiProperty()
  ruleDescription: string

  @ApiProperty({
    example: '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix',
    description: 'Chỉ dẫn các ô form thợ đo cần nhập',
  })
  surveyorFormGuide: string

  @ApiProperty()
  requiresMullionDimension: boolean

  @ApiProperty()
  isActive: boolean

  @ApiProperty()
  createdAt: Date

  @ApiProperty()
  updatedAt: Date
}
