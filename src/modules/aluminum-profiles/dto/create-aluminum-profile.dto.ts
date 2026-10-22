import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Max, Min } from 'class-validator'
import { AluminumSystem, DoorType, ProfileRole, SupportedSwing } from '@prisma/client'

/** Số dư tối đa cho mỗi cây nhôm (mm). Cột DB Decimal(6,2) chứa được tới 9999.99 nên không cần migration */
export const MAX_ALLOWANCE_MM = 1000

export class CreateAluminumProfileDto {
  @ApiProperty({ example: 'C3303', description: 'Mã cây nhôm (duy nhất toàn hệ thống, tự viết hoa)' })
  @IsString()
  @IsNotEmpty({ message: 'profileCode không được để trống' })
  profileCode: string

  @ApiProperty({ example: 'Cánh cửa đi mở trong', description: 'Tên loại cây nhôm' })
  @IsString()
  @IsNotEmpty({ message: 'profileName không được để trống' })
  profileName: string

  @ApiPropertyOptional({ enum: AluminumSystem, default: AluminumSystem.XINGFA_65 })
  @IsEnum(AluminumSystem, { message: 'system không hợp lệ' })
  @IsOptional()
  system?: AluminumSystem

  @ApiPropertyOptional({
    example: 'Xingfa 100 Biệt Thự',
    description: 'BẮT BUỘC khi system = OTHER_SYSTEM; bị bỏ qua khi XINGFA_65',
  })
  @IsString()
  @IsOptional()
  customSystemName?: string

  @ApiPropertyOptional({
    example: 5800,
    description: 'Chiều dài cây nguyên (mm). XINGFA_65 mặc định 5800; BẮT BUỘC khi system = OTHER_SYSTEM',
  })
  @Type(() => Number)
  @IsNumber()
  @IsPositive({ message: 'standardLengthMm phải lớn hơn 0' })
  @IsOptional()
  standardLengthMm?: number

  @ApiProperty({ enum: DoorType, example: DoorType.CASEMENT_DOOR })
  @IsEnum(DoorType, { message: 'doorType không hợp lệ' })
  doorType: DoorType

  @ApiProperty({ enum: ProfileRole, example: ProfileRole.SASH, description: 'FRAME = khung bao, SASH = cánh' })
  @IsEnum(ProfileRole, { message: 'role không hợp lệ' })
  role: ProfileRole

  @ApiProperty({
    enum: SupportedSwing,
    example: SupportedSwing.IN,
    description: 'IN / OUT / NONE (dùng chung, không phân biệt trong/ngoài)',
  })
  @IsEnum(SupportedSwing, { message: 'supportedSwing không hợp lệ' })
  supportedSwing: SupportedSwing

  @ApiPropertyOptional({
    example: 700,
    default: 0,
    minimum: 0,
    maximum: MAX_ALLOWANCE_MM,
    description: `Số dư chừa lại cho mỗi cây nhôm của loại này (mm), từ 0 đến ${MAX_ALLOWANCE_MM}. Mặc định 0`,
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'pieceAllowanceMm phải là số, tối đa 2 chữ số thập phân' })
  @Min(0, { message: 'pieceAllowanceMm không được âm' })
  @Max(MAX_ALLOWANCE_MM, { message: `pieceAllowanceMm tối đa ${MAX_ALLOWANCE_MM}mm` })
  @IsOptional()
  pieceAllowanceMm?: number
}
