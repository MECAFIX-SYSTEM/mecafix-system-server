import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator'

export class FailedGlassQcDto {
  @ApiProperty({
    example: '39701da8-013c-4dc7-bc63-cd8de8ab4375',
    description: 'ID tấm kính bị lỗi (DoorGlassItem.id, lấy từ GET /api/v1/glass-orders/projects/{projectId})',
  })
  @IsUUID('all', { message: 'glassItemId phải là UUID hợp lệ' })
  glassItemId: string

  @ApiProperty({ example: 'Kính bị trầy xước ở góc dưới bên trái', description: 'Lý do tấm kính không đạt' })
  @IsString()
  @IsNotEmpty({ message: 'failReason không được để trống' })
  failReason: string

  @ApiProperty({
    type: [String],
    example: ['projects/project-uuid/qc/glass/image-uuid.jpg'],
    description:
      'Object key ảnh minh chứng do POST /projects/{id}/qc/evidence?category=glass trả về; bắt buộc có ít nhất một key',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Phải có ít nhất một ảnh minh chứng cho tấm kính lỗi' })
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  evidenceKeys: string[]
}

export class SubmitGlassQcDto {
  @ApiPropertyOptional({
    type: [String],
    example: ['aa10c5fd-42db-4a12-b110-a9af887c1006', 'd00bb826-2404-43c0-9bc0-165dc4226aba'],
    description:
      'Danh sách ID tấm kính QC duyệt ĐẠT (lấy từ GET /api/v1/glass-orders/projects/{projectId} -> doors[].glasses[].id). Project lấy từ URL. Các tấm phải thuộc project và đang ORDERED; sau khi duyệt chuyển ORDERED -> DELIVERED.',
  })
  @IsOptional()
  @IsArray({ message: 'glassItemIds phải là một danh sách' })
  @ArrayUnique({ message: 'glassItemIds không được chứa ID trùng lặp' })
  @IsUUID('all', { each: true, message: 'Mỗi glassItemId phải là UUID hợp lệ' })
  glassItemIds?: string[]

  @ApiPropertyOptional({
    type: [FailedGlassQcDto],
    description:
      'Danh sách tấm kính KHÔNG ĐẠT, mỗi tấm kèm lý do và ảnh minh chứng. Tấm lỗi giữ nguyên ORDERED và được ghi vào biên bản QC để chủ xưởng xem. Phải gửi ít nhất một trong hai: glassItemIds hoặc failedGlasses.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique((glass: FailedGlassQcDto) => glass.glassItemId, {
    message: 'failedGlasses không được trùng glassItemId',
  })
  @ValidateNested({ each: true })
  @Type(() => FailedGlassQcDto)
  failedGlasses?: FailedGlassQcDto[]
}
