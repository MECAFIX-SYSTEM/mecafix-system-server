import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString } from 'class-validator'
import { ExpenseType } from '@prisma/client'

export class CreateSiteExpenseDto {
  @ApiProperty({
    enum: ExpenseType,
    example: ExpenseType.TRANSPORTATION,
    description: 'Phân loại chi phí phát sinh tại hiện trường',
  })
  @IsEnum(ExpenseType, { message: 'Loại chi phí phát sinh không hợp lệ' })
  @IsNotEmpty({ message: 'Loại chi phí không được để trống' })
  expenseType: ExpenseType

  @ApiProperty({
    example: 350000,
    description: 'Số tiền chi phí thực tế (VNĐ)',
  })
  @IsNumber({}, { message: 'Số tiền phải là số hợp lệ' })
  @IsPositive({ message: 'Số tiền chi phí phải lớn hơn 0' })
  amount: number

  @ApiProperty({
    example: 'Thuê xe ba gác chuyển nhôm và kính từ đầu hẻm vào công trình vì đường cấm tải',
    description: 'Mô tả rõ lý do phát sinh chi phí',
  })
  @IsString({ message: 'Mô tả chi phí phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Mô tả chi phí không được để trống' })
  description: string

  @ApiPropertyOptional({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/receipt-bagac-01.jpg',
    description: 'Ảnh chụp hóa đơn / biên lai / tin nhắn chuyển khoản',
  })
  @IsOptional()
  @IsString({ message: 'URL ảnh hóa đơn phải là chuỗi' })
  receiptImageUrl?: string
}
