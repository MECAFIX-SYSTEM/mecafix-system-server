import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  IsOptional,
  ValidateNested,
  Matches,
  MaxLength,
  IsDateString,
  IsUUID,
} from 'class-validator'
import { Type } from 'class-transformer'
import { AssignmentDurationDto } from './assignment-duration.dto'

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

export class AssignSurveyorDto extends AssignmentDurationDto {
  @ApiProperty({
    example: 'uuid-tho-do-khao-sat',
    description: 'ID tài khoản của Thợ đo (vai trò SURVEYOR)',
  })
  @IsString()
  @IsNotEmpty({ message: 'surveyorId không được để trống' })
  surveyorId: string

  @ApiPropertyOptional({
    example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
    nullable: true,
    description:
      'Đổi tay QC đi cùng thợ đo (role QC_INSPECTOR). Bỏ trống = giữ nguyên QC hiện tại; gửi null = bỏ QC đi cùng.',
  })
  @IsOptional()
  @IsUUID('4', { message: 'surveyQcId phải là UUID hợp lệ' })
  surveyQcId?: string | null

  @ApiPropertyOptional({
    example: 'Anh Nam Villa Ecopark',
    description: 'Có thể cập nhật tên khách hàng khi phân công nếu cần.',
  })
  @IsOptional()
  @IsString()
  clientName?: string

  @ApiPropertyOptional({
    example: '0988776655',
    description: 'Có thể cập nhật số điện thoại khách hàng khi phân công nếu cần.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{10}$/, { message: 'Số điện thoại phải bao gồm đúng 10 chữ số' })
  clientPhone?: string

  @ApiPropertyOptional({
    example: 'Biệt thự B2-08, Khu đô thị Ecopark, Hưng Yên',
    description: 'Có thể cập nhật địa chỉ công trình khi phân công nếu cần.',
  })
  @IsOptional()
  @IsString()
  clientAddress?: string

  @ApiPropertyOptional({
    example: 'XINGFA_65',
    description:
      'Hệ nhôm gợi ý cho project, tùy chọn. Hệ nhôm thực tế bắt buộc chọn riêng cho từng bộ cửa trong POST /doors/preset-doors/{projectId}.',
  })
  @IsOptional()
  @IsString()
  system?: string

  @ApiPropertyOptional({
    example: 'Xingfa 100 Biệt Thự',
    description: 'Tên loại nhôm ngoài hệ thống (BẮT BUỘC khi system là OTHER_SYSTEM)',
  })
  @IsString()
  @IsOptional()
  customSystemName?: string

  @ApiPropertyOptional({
    example: 'TEMPERED_10MM',
    description:
      'Loại kính mặc định tương thích cho project. Loại kính thực tế có thể chọn riêng cho từng bộ cửa trong preset-doors.',
  })
  @IsString()
  @IsOptional()
  glassType?: string

  @ApiPropertyOptional({
    example: 3200000,
    description:
      'Đơn giá mặc định tương thích cho project/OTHER_SYSTEM cũ. Báo giá bộ cửa mới lấy giá khung từ pricing-catalog.',
  })
  @IsNumber({}, { message: 'unitPricePerM2 phải là số' })
  @IsPositive({ message: 'Đơn giá phải là số dương' })
  @IsOptional()
  unitPricePerM2?: number

  @ApiPropertyOptional({
    type: CustomSystemFormulaDto,
    description:
      'Công thức mặc định tương thích cho OTHER_SYSTEM cũ; hệ nhôm mới lấy công thức riêng đã xác nhận từ pricing-catalog.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomSystemFormulaDto)
  customFormula?: CustomSystemFormulaDto

  @ApiPropertyOptional({ example: 'Đen nhám', description: 'Màu nhôm mặc định của project, tùy chọn.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  aluminumColor?: string

  @ApiPropertyOptional({
    example: '2026-11-25T09:00:00+07:00',
    description:
      'Ngày hẹn đo (ISO 8601 kèm múi giờ), tùy chọn. Task khảo sát sẽ có plannedStartAt = max(bây giờ, ngày hẹn đo) và dueAt = plannedStartAt + thời hạn. Không gửi thì dùng ngày hẹn đo đã lưu trên project (nếu có).',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  surveyScheduledAt?: string

  @ApiPropertyOptional({
    example: '2026-12-05T08:00:00+07:00',
    description: 'Ngày hẹn thi công (ISO 8601 kèm múi giờ), tùy chọn. Phải sau ngày hẹn đo.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  installScheduledAt?: string

  @ApiPropertyOptional({
    example: '2026-12-15T17:00:00+07:00',
    description: 'Ngày giờ bàn giao dự kiến (ISO 8601 kèm múi giờ), tùy chọn. Phải sau ngày hẹn thi công.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  expectedDeliveryAt?: string
}
