import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsNumber,
  IsPositive,
  IsOptional,
  ValidateNested,
  IsInt,
  Min,
  Max,
} from 'class-validator'
import { Type } from 'class-transformer'
import { AluminumSystem, GlassType } from '@prisma/client'

export class PanelDeductionDto {
  @ApiProperty({ example: 80, description: 'Số mm trừ chiều rộng cánh từ phủ bì W' })
  @IsNumber({}, { message: 'widthDeduction phải là số' })
  @IsNotEmpty({ message: 'widthDeduction không được để trống' })
  widthDeduction: number

  @ApiProperty({ example: 45, description: 'Số mm trừ chiều cao cánh từ phủ bì H' })
  @IsNumber({}, { message: 'heightDeduction phải là số' })
  @IsNotEmpty({ message: 'heightDeduction không được để trống' })
  heightDeduction: number

  @ApiProperty({ example: 145, description: 'Số mm trừ kính từ mép cánh' })
  @IsNumber({}, { message: 'glassDeduction phải là số' })
  @IsNotEmpty({ message: 'glassDeduction không được để trống' })
  glassDeduction: number
}

export class CasementDoorFormulaDto {
  @ApiPropertyOptional({ type: PanelDeductionDto, description: 'Công thức cửa đi 1 cánh' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PanelDeductionDto)
  singlePanel?: PanelDeductionDto

  @ApiPropertyOptional({ type: PanelDeductionDto, description: 'Công thức cửa đi 2 cánh' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PanelDeductionDto)
  doublePanel?: PanelDeductionDto
}

export class CasementWindowFormulaDto {
  @ApiPropertyOptional({ type: PanelDeductionDto, description: 'Công thức cửa sổ 1 cánh' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PanelDeductionDto)
  singlePanel?: PanelDeductionDto

  @ApiPropertyOptional({ type: PanelDeductionDto, description: 'Công thức cửa sổ 2 cánh' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PanelDeductionDto)
  doublePanel?: PanelDeductionDto
}

export class FixedWindowFormulaDto {
  @ApiProperty({ example: 72, description: 'Số mm trừ kính chiều rộng từ phủ bì W' })
  @IsNumber({}, { message: 'glassWidthDeduction phải là số' })
  @IsNotEmpty({ message: 'glassWidthDeduction không được để trống' })
  glassWidthDeduction: number

  @ApiProperty({ example: 72, description: 'Số mm trừ kính chiều cao từ phủ bì H' })
  @IsNumber({}, { message: 'glassHeightDeduction phải là số' })
  @IsNotEmpty({ message: 'glassHeightDeduction không được để trống' })
  glassHeightDeduction: number
}

export class CustomSystemFormulaDto {
  @ApiPropertyOptional({ type: CasementDoorFormulaDto, description: 'Công thức trừ hèm cho Cửa đi' })
  @IsOptional()
  @ValidateNested()
  @Type(() => CasementDoorFormulaDto)
  casementDoor?: CasementDoorFormulaDto

  @ApiPropertyOptional({ type: CasementWindowFormulaDto, description: 'Công thức trừ hèm cho Cửa sổ' })
  @IsOptional()
  @ValidateNested()
  @Type(() => CasementWindowFormulaDto)
  casementWindow?: CasementWindowFormulaDto

  @ApiPropertyOptional({ type: FixedWindowFormulaDto, description: 'Công thức trừ hèm kính cho Vách cố định Fix' })
  @IsOptional()
  @ValidateNested()
  @Type(() => FixedWindowFormulaDto)
  fixedWindow?: FixedWindowFormulaDto
}

export class AssignSurveyorDto {
  @ApiProperty({
    example: 'uuid-tho-do-khao-sat',
    description: 'ID tài khoản của Thợ đo (vai trò SURVEYOR)',
  })
  @IsString()
  @IsNotEmpty({ message: 'surveyorId không được để trống' })
  surveyorId: string

  @ApiProperty({
    example: 24,
    description: 'Thời hạn hoàn thành tính bằng giờ, bắt đầu từ lúc phân công thành công (1-720 giờ)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(720)
  durationHours: number

  @ApiProperty({
    example: 'Anh Nam Villa Ecopark',
    description: 'Tên khách hàng chủ nhà',
  })
  @IsString()
  @IsNotEmpty({ message: 'clientName không được để trống' })
  clientName: string

  @ApiProperty({
    example: '0988776655',
    description: 'Số điện thoại khách hàng để thợ liên hệ hẹn đo',
  })
  @IsString()
  @IsNotEmpty({ message: 'clientPhone không được để trống' })
  clientPhone: string

  @ApiProperty({
    example: 'Biệt thự B2-08, Khu đô thị Ecopark, Hưng Yên',
    description: 'Địa chỉ công trình thực tế để thợ tới đo đạc',
  })
  @IsString()
  @IsNotEmpty({ message: 'clientAddress không được để trống' })
  clientAddress: string

  @ApiProperty({
    enum: AluminumSystem,
    default: AluminumSystem.XINGFA_65,
    example: AluminumSystem.XINGFA_65,
    description:
      'Hệ nhôm: XINGFA_65 (Chuẩn xưởng - không cần truyền glassType, customSystemName, formula) | OTHER_SYSTEM (Bắt buộc truyền đủ thông tin)',
  })
  @IsEnum(AluminumSystem, { message: 'system không hợp lệ' })
  @IsNotEmpty()
  system: AluminumSystem

  @ApiPropertyOptional({
    example: 'Xingfa 100 Biệt Thự',
    description: 'Tên loại nhôm ngoài hệ thống (BẮT BUỘC khi system là OTHER_SYSTEM)',
  })
  @IsString()
  @IsOptional()
  customSystemName?: string

  @ApiPropertyOptional({
    enum: GlassType,
    example: GlassType.TEMPERED_10MM,
    description: 'Loại kính (BẮT BUỘC khi system là OTHER_SYSTEM. Với XINGFA_65 tự động là TEMPERED_8MM)',
  })
  @IsEnum(GlassType)
  @IsOptional()
  glassType?: GlassType

  @ApiPropertyOptional({
    example: 3200000,
    description: 'Đơn giá VNĐ / m2 (BẮT BUỘC khi system là OTHER_SYSTEM. Với XINGFA_65 tự động là 2.500.000 đ/m2)',
  })
  @IsNumber({}, { message: 'unitPricePerM2 phải là số' })
  @IsPositive({ message: 'Đơn giá phải là số dương' })
  @IsOptional()
  unitPricePerM2?: number

  @ApiPropertyOptional({
    type: CustomSystemFormulaDto,
    description:
      'Công thức trừ hèm (BẮT BUỘC khi system là OTHER_SYSTEM, phải truyền ít nhất 1 loại công thức: casementDoor, casementWindow hoặc fixedWindow)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomSystemFormulaDto)
  customFormula?: CustomSystemFormulaDto
}
