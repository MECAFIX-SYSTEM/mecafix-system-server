import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsString, IsNotEmpty, IsEnum, IsBoolean, IsOptional } from 'class-validator'
import { DoorType } from '@prisma/client'

export class CreateDoorVariantDto {
  @ApiProperty({
    example: 'DOOR_TRANSOM_FIX_2P_OUT',
    description: 'Mã định danh duy nhất (Unique Key) của biến thể cửa',
  })
  @IsString()
  @IsNotEmpty({ message: 'variantKey không được để trống' })
  variantKey: string

  @ApiProperty({
    example: 'Cửa đi trên Fix dưới 2 cánh mở ra ngoài',
    description: 'Tên quy cách hiển thị cho biến thể',
  })
  @IsString()
  @IsNotEmpty({ message: 'name không được để trống' })
  name: string

  @ApiProperty({
    enum: DoorType,
    example: DoorType.CASEMENT_DOOR,
    description: 'Nhóm loại cửa: FIXED_WINDOW, CASEMENT_WINDOW, CASEMENT_DOOR',
  })
  @IsEnum(DoorType, { message: 'doorType không hợp lệ' })
  @IsNotEmpty({ message: 'doorType không được để trống' })
  doorType: DoorType

  @ApiPropertyOptional({
    example:
      '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
    description: 'Hướng dẫn cụ thể các giá trị thợ đo cần nhập trên form (Để rỗng nếu chưa có quy chuẩn)',
  })
  @IsString()
  @IsOptional()
  surveyorFormGuide?: string

  @ApiProperty({
    example:
      'Trên là ô Fix chết, dưới là Cửa đi 2 cánh mở ra ngoài. Đo phủ bì W, H và chiều cao tim đố ngang cách nền.',
    description: 'Đoạn chỉ dẫn quy tắc đo cho thợ đo hiện trường',
  })
  @IsString()
  @IsNotEmpty({ message: 'ruleDescription không được để trống' })
  ruleDescription: string

  @ApiPropertyOptional({
    example: true,
    default: false,
    description: 'Có bắt buộc thợ đo phải nhập thêm kích thước tim đố hay không',
  })
  @IsBoolean()
  @IsOptional()
  requiresMullionDimension?: boolean

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Trạng thái hoạt động',
  })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean
}
