import { ApiPropertyOptional, PartialType } from '@nestjs/swagger'
import { IsBoolean, IsOptional } from 'class-validator'
import { Transform } from 'class-transformer'
import { CreateDoorVariantDto, toBool } from './create-door-variant.dto'

export class UpdateDoorVariantDto extends PartialType(CreateDoorVariantDto) {
  @ApiPropertyOptional({
    description: 'true = xóa ảnh hiện tại (bị bỏ qua nếu request có gửi file image mới)',
  })
  @IsBoolean()
  @IsOptional()
  @Transform(toBool)
  removeImage?: boolean
}
