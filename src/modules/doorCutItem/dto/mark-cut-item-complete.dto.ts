import { ApiProperty } from '@nestjs/swagger'
import { Equals, IsBoolean } from 'class-validator'

export class MarkCutItemCompleteDto {
  @ApiProperty({ example: true, description: 'Chỉ cho phép đánh dấu hoàn tất cắt; không hỗ trợ bỏ đánh dấu.' })
  @IsBoolean()
  @Equals(true, { message: 'isCut chỉ được gửi true sau khi đã cắt xong thanh nhôm' })
  isCut: true
}
