import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator'

export class CreateHardwareDto {
  @ApiProperty({ example: 'KINLONG-4D-HINGE', description: 'Mã SKU duy nhất của vật tư' })
  @IsString()
  @IsNotEmpty({ message: 'SKU phụ kiện không được để trống' })
  sku: string

  @ApiProperty({ example: 'Bản lề 4D Kinlong cửa đi', description: 'Tên phụ kiện/vật tư' })
  @IsString()
  @IsNotEmpty({ message: 'Tên phụ kiện không được để trống' })
  name: string

  @ApiProperty({ example: 'Bản lề', description: 'Phân loại (Bản lề, Khóa, Ke góc, Keo, Gioăng...)' })
  @IsString()
  @IsNotEmpty({ message: 'Nhóm phân loại không được để trống' })
  category: string

  @ApiProperty({ example: 'Cái', description: 'Đơn vị tính (Cái, Bộ, Mét, Chai...)' })
  @IsString()
  @IsNotEmpty({ message: 'Đơn vị tính không được để trống' })
  unit: string

  @ApiProperty({ example: 85000, description: 'Giá nhập/giá vốn xưởng (VNĐ)' })
  @IsNumber()
  @Min(0, { message: 'Giá vốn không được nhỏ hơn 0' })
  costPrice: number

  @ApiProperty({ example: 130000, description: 'Giá bán đề xuất báo khách (VNĐ)' })
  @IsNumber()
  @Min(0, { message: 'Giá bán không được nhỏ hơn 0' })
  sellingPrice: number
}

export class UpdateHardwareDto {
  @ApiPropertyOptional({ example: 'Bản lề 4D Kinlong cửa đi màu đen' })
  @IsOptional()
  @IsString()
  name?: string

  @ApiPropertyOptional({ example: 'Bản lề' })
  @IsOptional()
  @IsString()
  category?: string

  @ApiPropertyOptional({ example: 'Cái' })
  @IsOptional()
  @IsString()
  unit?: string

  @ApiPropertyOptional({ example: 90000 })
  @IsOptional()
  @IsNumber()
  costPrice?: number

  @ApiPropertyOptional({ example: 140000 })
  @IsOptional()
  @IsNumber()
  sellingPrice?: number
}

export class QueryHardwaresDto {
  @ApiPropertyOptional({ example: 'Bản lề', description: 'Lọc theo nhóm vật tư' })
  @IsOptional()
  @IsString()
  category?: string

  @ApiPropertyOptional({ example: 'Kinlong', description: 'Tìm theo tên hoặc SKU' })
  @IsOptional()
  @IsString()
  keyword?: string
}
