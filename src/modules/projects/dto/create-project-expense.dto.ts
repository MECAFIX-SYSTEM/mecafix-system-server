import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { ExpenseType } from '@prisma/client'
import { Type } from 'class-transformer'
import { IsEnum, IsNumber, IsOptional, IsString, Min } from 'class-validator'

export class CreateProjectExpenseDto {
  @ApiProperty({
    description: 'Nội dung chi phí phát sinh',
    example: 'Mua thêm keo bọt Apollo & vít nở',
  })
  @IsString({ message: 'Nội dung chi phí phát sinh phải là chuỗi ký tự' })
  title: string

  @ApiProperty({
    description: 'Số tiền chi phí (VNĐ, phải lớn hơn 0)',
    example: 150000,
  })
  @Type(() => Number)
  @IsNumber({}, { message: 'Số tiền phải là số hợp lệ' })
  @Min(1, { message: 'Số tiền phát sinh phải lớn hơn 0' })
  amount: number

  @ApiPropertyOptional({
    description: 'Loại chi phí phát sinh',
    enum: ExpenseType,
    example: ExpenseType.ADDITIONAL_MATERIALS,
  })
  @IsOptional()
  @IsEnum(ExpenseType, { message: 'Loại chi phí không hợp lệ' })
  type?: ExpenseType

  @ApiPropertyOptional({
    description:
      'Bên chịu chi phí: CLIENT (Khách trả thêm) hoặc WORKSHOP (Xưởng tự chịu). Thợ tạo sẽ mặc định WORKSHOP.',
    enum: ['CLIENT', 'WORKSHOP'],
    example: 'WORKSHOP',
  })
  @IsOptional()
  @IsString()
  payer?: 'CLIENT' | 'WORKSHOP'
}
