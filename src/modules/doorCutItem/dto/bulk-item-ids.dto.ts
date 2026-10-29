import { ApiProperty } from '@nestjs/swagger'
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator'

/** Danh sách itemId (DoorCutItem.id) cho các API thao tác hàng loạt */
export class BulkItemIdsDto {
  @ApiProperty({
    type: [String],
    example: ['aa10c5fd-42db-4a12-b110-a9af887c1006', 'd00bb826-2404-43c0-9bc0-165dc4226aba'],
    description: 'Danh sách DoorCutItem.id lấy từ GET /projects/{projectId}/cut-list/items (tối đa 500)',
  })
  @IsArray({ message: 'itemIds phải là một danh sách' })
  @ArrayMinSize(1, { message: 'Phải có ít nhất một itemId' })
  @ArrayMaxSize(500, { message: 'Tối đa 500 itemId mỗi lần gửi' })
  @ArrayUnique({ message: 'itemIds không được chứa ID trùng lặp' })
  @IsUUID('all', { each: true, message: 'Mỗi itemId phải là UUID hợp lệ' })
  itemIds: string[]
}
