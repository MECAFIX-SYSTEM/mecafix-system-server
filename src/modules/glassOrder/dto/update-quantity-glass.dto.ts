import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMinSize, IsArray, IsInt, IsUUID, Max, Min, ValidateNested } from 'class-validator'

export class GlassQuantityItemDto {
  @ApiProperty({
    example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
    description: 'ID tấm kính (lấy từ GET /glass-orders/projects/{projectId} -> doors[].glasses[].id)',
  })
  @IsUUID('all', { message: 'glassItemId không hợp lệ' })
  glassItemId: string

  @ApiProperty({ example: 2, description: 'Số lượng tấm kính cần đặt (>= 1)' })
  @Type(() => Number)
  @IsInt({ message: 'quantity phải là số nguyên' })
  @Min(1, { message: 'quantity tối thiểu là 1' })
  @Max(1000, { message: 'quantity tối đa là 1000' })
  quantity: number
}

export class UpdateDoorGlassQuantityDto {
  @ApiProperty({
    type: [GlassQuantityItemDto],
    description: 'Số lượng từng tấm kính của bộ cửa (mỗi khoang của cửa chia đố là 1 tấm)',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'glasses phải có ít nhất 1 phần tử' })
  @ValidateNested({ each: true })
  @Type(() => GlassQuantityItemDto)
  glasses: GlassQuantityItemDto[]
}
