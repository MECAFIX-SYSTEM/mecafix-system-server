import { ApiProperty } from '@nestjs/swagger'
import { IsArray, IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator'

export class StartInstallationDto {
  @ApiProperty({
    example: {
      nivoMachine: true,
      foamGun: true,
      siliconeGun: true,
      hexScrews: true,
      rubberHammer: true,
    },
    description: 'Bảng checklist đồ nghề & vật tư phụ trước khi xuất xe',
  })
  @IsObject({ message: 'Danh sách kiểm tra đồ nghề phải là một object' })
  @IsNotEmpty({ message: 'Checklist đồ nghề không được để trống' })
  checkItems: Record<string, boolean>

  @ApiProperty({
    example: ['https://s3.ap-southeast-1.amazonaws.com/mecafix/tools-inspection-1.jpg'],
    description: 'Ảnh chụp đồ nghề & vật tư đã xếp lên xe',
    type: [String],
  })
  @IsArray({ message: 'Danh sách ảnh minh chứng phải là một mảng chuỗi URL' })
  @IsString({ each: true, message: 'Đường dẫn ảnh phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Bắt buộc tải lên ít nhất một ảnh minh chứng đồ nghề' })
  evidenceImages: string[]

  @ApiProperty({
    example: 'Đầy đủ máy nivo laser, 2 thùng keo bọt Soudal, 1 thùng silicone A500',
    required: false,
  })
  @IsOptional()
  @IsString()
  note?: string
}
