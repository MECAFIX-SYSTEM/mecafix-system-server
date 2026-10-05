/* eslint-disable @typescript-eslint/restrict-template-expressions */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateDoorDto } from './dto/create-door.dto'
import { UpdateDoorDto } from './dto/update-door.dto'
import { VerifyGlassDto } from './dto/verify-glass.dto'
import { DoorCalculationEngine } from './door-calculation.engine'
import type { CustomDeductions } from './door-calculation.engine'
import { AluminumSystem, DoorType, Prisma, ProjectStatus, UserRole } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { PresetDoorsDto } from './dto/preset-doors.dto'
import {
  calculateDoorAreaM2,
  calculateProjectQuoted,
  DEFAULT_UNIT_PRICE_XINGFA_65,
  isSurveyDoorMeasured,
  isSurveyProjectComplete,
} from './door-measurement.utils'

interface DoorRuleComponent {
  position: string
  doorType: DoorType
}

function readDoorRuleComponents(value: unknown): DoorRuleComponent[] {
  if (!Array.isArray(value)) return []

  return value.filter(
    (component): component is DoorRuleComponent =>
      typeof component === 'object' &&
      component !== null &&
      'position' in component &&
      typeof component.position === 'string' &&
      'doorType' in component &&
      typeof component.doorType === 'string' &&
      Object.values(DoorType).some((doorType) => doorType === component.doorType),
  )
}

interface SubmittedComponentMeasurement {
  position: string
  rawWidth: number
  rawHeight: number
}

interface ComponentPanelCount {
  position: string
  numPanels: number
}

function readComponentPanelCounts(value: unknown): ComponentPanelCount[] {
  if (!Array.isArray(value)) return []

  return value.filter(
    (item): item is ComponentPanelCount =>
      typeof item === 'object' &&
      item !== null &&
      'position' in item &&
      typeof item.position === 'string' &&
      'numPanels' in item &&
      (item.numPanels === 1 || item.numPanels === 2),
  )
}

export interface DoorComponentMeasurement {
  position: string
  doorType: DoorType
  rawWidth: number
  rawHeight: number
  glassWidthTheory: number
  glassHeightTheory: number
  glassActualW?: number
  glassActualH?: number
}

function readComponentMeasurements(value: unknown): DoorComponentMeasurement[] {
  if (!Array.isArray(value)) return []

  return value.filter(
    (item): item is DoorComponentMeasurement =>
      typeof item === 'object' &&
      item !== null &&
      'position' in item &&
      typeof item.position === 'string' &&
      'doorType' in item &&
      typeof item.doorType === 'string' &&
      'rawWidth' in item &&
      typeof item.rawWidth === 'number' &&
      'rawHeight' in item &&
      typeof item.rawHeight === 'number' &&
      'glassWidthTheory' in item &&
      typeof item.glassWidthTheory === 'number' &&
      'glassHeightTheory' in item &&
      typeof item.glassHeightTheory === 'number',
  )
}

function isGridMeasurementPosition(position: string): boolean {
  return /^GRID(?:[_:-]\d+)?$/i.test(position)
}

function getComponentPanelCount(variantKey: string | undefined, position: string, doorType: DoorType): number {
  if (doorType === DoorType.FIXED_WINDOW || !variantKey) return 1

  const key = variantKey.toUpperCase()
  if (key.includes('1P_OVER_2P')) {
    return position.toUpperCase() === 'BOTTOM' ? 2 : 1
  }
  return key.includes('2P') ? 2 : 1
}

function getDoorComponentPanelCount(
  door: { numPanels?: number | null; componentPanels?: unknown; variantRule?: { variantKey: string } | null },
  position: string,
  doorType: DoorType,
): number {
  if (doorType === DoorType.FIXED_WINDOW) return 0

  const componentPanels = readComponentPanelCounts(door.componentPanels)
  const normalizedPosition = position.toUpperCase()
  const configuredComponent = componentPanels.find(
    (component) => component.position.toUpperCase() === normalizedPosition,
  )
  if (configuredComponent) return configuredComponent.numPanels

  if (/^GRID[_:-]\d+$/i.test(position)) {
    const gridPanels = componentPanels.find((component) => component.position.toUpperCase() === 'GRID')
    if (gridPanels) return gridPanels.numPanels
  }

  if (door.numPanels === 1 || door.numPanels === 2) return door.numPanels
  return getComponentPanelCount(door.variantRule?.variantKey, position, doorType)
}

function getComponentEnvelope(components: DoorRuleComponent[], measurements: DoorComponentMeasurement[]) {
  const hasVerticalStack = components.some((component) => ['TOP', 'BOTTOM'].includes(component.position.toUpperCase()))
  const hasHorizontalSplit = components.some((component) =>
    ['LEFT', 'CENTER', 'RIGHT'].includes(component.position.toUpperCase()),
  )

  if (hasVerticalStack) {
    return {
      rawWidth: Math.max(...measurements.map((measurement) => measurement.rawWidth)),
      rawHeight: measurements.reduce((height, measurement) => height + measurement.rawHeight, 0),
    }
  }

  if (hasHorizontalSplit) {
    return {
      rawWidth: measurements.reduce((width, measurement) => width + measurement.rawWidth, 0),
      rawHeight: Math.max(...measurements.map((measurement) => measurement.rawHeight)),
    }
  }

  return {
    rawWidth: Math.max(...measurements.map((measurement) => measurement.rawWidth)),
    rawHeight: Math.max(...measurements.map((measurement) => measurement.rawHeight)),
  }
}

@Injectable()
export class DoorsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Tạo bộ cửa mới:
   * - Tự động kế thừa hệ nhôm, loại kính, công thức hèm và đơn giá từ công trình (Project)
   * - Bóc tách danh sách phôi cắt (DoorCutItem) và kính lý thuyết
   * - Tự động tính giá: (W/1000) * (H/1000) * unitPricePerM2 * quantity
   * - Tự động cập nhật totalAreaM2, totalQuoted vào Project
   */
  async create(dto: CreateDoorDto, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    if (project.status !== ProjectStatus.SURVEYING && project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException(`Công trình đang ở giai đoạn '${project.status}'. Không được phép thêm mới bộ cửa!`)
    }

    // 1. Kế thừa thông số đã chốt từ Project
    const system = project.system
    const glassType = project.glassType
    const unitPrice = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65

    // 2. Trích xuất công thức hèm tương ứng với loại cửa nếu là OTHER_SYSTEM
    let customDeductions: any = undefined
    if (system === AluminumSystem.OTHER_SYSTEM && project.customConfig) {
      const cfg = project.customConfig as any
      if (dto.doorType === DoorType.CASEMENT_DOOR && cfg.doorDeduction) {
        customDeductions = {
          doorWidthDeduction: cfg.doorDeduction.doorWidthDeduction,
          doorHeightDeduction: cfg.doorDeduction.doorHeightDeduction,
          glassWidthDeduction: cfg.doorDeduction.glassDeduction,
          glassHeightDeduction: cfg.doorDeduction.glassDeduction,
        }
      } else if (dto.doorType === DoorType.CASEMENT_WINDOW && cfg.windowDeduction) {
        customDeductions = {
          doorWidthDeduction: cfg.windowDeduction.doorWidthDeduction,
          doorHeightDeduction: cfg.windowDeduction.doorHeightDeduction,
          glassWidthDeduction: cfg.windowDeduction.glassDeduction,
          glassHeightDeduction: cfg.windowDeduction.glassDeduction,
        }
      } else if (dto.doorType === DoorType.FIXED_WINDOW && cfg.fixDeduction) {
        customDeductions = {
          glassWidthDeduction: cfg.fixDeduction.glassDeduction,
          glassHeightDeduction: cfg.fixDeduction.glassDeduction,
        }
      }
    }

    // Kiểm tra trùng mã cửa trong cùng công trình
    const existingDoor = await this.prisma.door.findFirst({
      where: { projectId: dto.projectId, code: dto.code },
    })
    if (existingDoor) {
      throw new ConflictException(`Mã cửa '${dto.code}' đã tồn tại trong công trình này`)
    }

    // 3. Chạy Engine tính toán kích thước phôi và kính
    const calc = DoorCalculationEngine.calculate(
      dto.doorType,
      system,
      dto.rawWidth,
      dto.rawHeight,
      dto.numPanels ?? 1,
      customDeductions,
    )

    // 4. Tính toán diện tích & thành tiền
    const qty = dto.quantity || 1
    const widthMeter = dto.rawWidth / 1000
    const heightMeter = dto.rawHeight / 1000
    const areaM2Single = widthMeter * heightMeter
    const singleDoorPrice = Math.round(areaM2Single * unitPrice)
    const totalDoorPrice = singleDoorPrice * qty

    // 5. Khởi tạo AluminumProfile nếu chưa có
    let profile = await this.prisma.aluminumProfile.findFirst({
      where: { system },
    })

    if (!profile) {
      profile = await this.prisma.aluminumProfile.create({
        data: {
          code: system === AluminumSystem.XINGFA_65 ? 'KB-65-XINGFA' : 'OTHER-CUSTOM-SYSTEM',
          name:
            system === AluminumSystem.XINGFA_65
              ? 'Khung bao 65 Xingfa'
              : project.customSystemName || 'Hệ nhôm tùy biến',
          system,
          standardLengthMm: new Decimal(6000),
          weightPerMeter: new Decimal(system === AluminumSystem.XINGFA_65 ? 1.25 : 1.55),
          costPricePerMeter: new Decimal(unitPrice),
          deductionRules: customDeductions ? (customDeductions as any) : { base: 'KhungBao65' },
        },
      })
    }

    // 6. Transaction: Lưu Door + DoorCutItem + Cập nhật tổng diện tích và tổng tiền dự án
    const door = await this.prisma.$transaction(async (tx) => {
      const newDoor = await tx.door.create({
        data: {
          projectId: dto.projectId,
          code: dto.code,
          doorType: dto.doorType,
          numPanels: dto.doorType === DoorType.FIXED_WINDOW ? null : (dto.numPanels ?? 1),
          openingDirection: dto.openingDirection,
          system,
          rawWidth: new Decimal(dto.rawWidth),
          rawHeight: new Decimal(dto.rawHeight),
          quantity: qty,
          wallNotes: dto.wallNotes,
          glassType,
          glassWidthTheory: new Decimal(calc.glassWidthTheory),
          glassHeightTheory: new Decimal(calc.glassHeightTheory),
          isGlassVerified: false,
          doorCutItems: {
            create: calc.cutItems.map((item) => ({
              profileId: profile.id,
              partName: item.partName,
              cutLengthMm: new Decimal(item.cutLengthMm),
              cutAngleLeft: item.cutAngleLeft,
              cutAngleRight: item.cutAngleRight,
              quantity: item.quantity * qty,
            })),
          },
        },
        include: { doorCutItems: true },
      })

      // Lấy toàn bộ danh sách cửa của công trình để tính tổng
      const allDoors = await tx.door.findMany({
        where: { projectId: dto.projectId },
        include: { variantRule: true },
      })

      const totalProjectArea = allDoors.reduce((area, item) => area + calculateDoorAreaM2(item) * item.quantity, 0)
      const totalQuotedPrice = calculateProjectQuoted(allDoors, unitPrice)

      // Cập nhật thông tin cho Project và chuyển sang trạng thái QUOTED
      await tx.project.update({
        where: { id: dto.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
          status: isSurveyProjectComplete(allDoors) ? ProjectStatus.QUOTED : ProjectStatus.SURVEYING,
        },
      })

      return newDoor
    })

    // 7. Ghi AuditLog
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'CREATE_DOOR_SPEC_AND_PRICE',
        targetEntity: 'Door',
        targetId: door.id,
        metaData: {
          code: door.code,
          projectId: dto.projectId,
          system,
          openingDirection: dto.openingDirection,
          areaM2: areaM2Single,
          unitPrice,
          totalPrice: totalDoorPrice,
          glassTheory: `${calc.glassWidthTheory} x ${calc.glassHeightTheory}`,
        },
      },
    })

    return {
      message: 'Bóc tách kỹ thuật và tính giá thành công',
      door,
      costEstimation: {
        system,
        systemName: project.customSystemName || 'Khung bao 65 Xingfa',
        glassType,
        rawDimensionsMm: `${dto.rawWidth} x ${dto.rawHeight}`,
        dimensionsMeter: `${widthMeter}m x ${heightMeter}m`,
        areaM2PerDoor: areaM2Single,
        quantity: qty,
        unitPricePerM2: unitPrice,
        totalDoorPrice: totalDoorPrice,
      },
    }
  }

  /**
   * Lấy toàn bộ danh sách cửa của 1 công trình
   */
  async findByProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, unitPricePerM2: true },
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    const doors = await this.prisma.door.findMany({
      where: { projectId },
      select: {
        id: true,
        code: true,
        doorType: true,
        rawWidth: true,
        rawHeight: true,
        quantity: true,
        glassWidthTheory: true,
        glassHeightTheory: true,
        componentMeasurements: true,
      },
      orderBy: { code: 'asc' },
    })

    const unitPrice = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65

    return doors.map((door) => {
      const areaM2 = calculateDoorAreaM2(door)
      const storedMeasurements: unknown = door.componentMeasurements
      const measurements: unknown[] = Array.isArray(storedMeasurements)
        ? storedMeasurements.map((measurement: unknown) => measurement)
        : []
      const glassMeasurements =
        measurements.length > 0
          ? measurements.map((measurement) => {
              const item = measurement as {
                position?: string
                doorType?: DoorType
                rawWidth?: number
                rawHeight?: number
                glassWidthTheory?: number
                glassHeightTheory?: number
              }
              return {
                position: item.position,
                widthMm: item.glassWidthTheory ?? 0,
                heightMm: item.glassHeightTheory ?? 0,
              }
            })
          : [{ position: 'SINGLE', widthMm: Number(door.glassWidthTheory), heightMm: Number(door.glassHeightTheory) }]
      return {
        id: door.id,
        code: door.code,
        doorType: door.doorType,
        widthMm: Number(door.rawWidth),
        heightMm: Number(door.rawHeight),
        glassMeasurements,
        totalDoorPrice: Math.round(areaM2 * unitPrice * door.quantity),
      }
    })
  }

  /**
   * Xem chi tiết 1 bộ cửa
   */
  async findOne(id: string) {
    const door = await this.prisma.door.findUnique({
      where: { id },
      include: {
        doorCutItems: {
          include: { profile: true },
        },
        project: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            system: true,
            customSystemName: true,
            unitPricePerM2: true,
            totalAreaM2: true,
            totalQuoted: true,
          },
        },
      },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy thông tin bộ cửa')
    }

    const exactAreaM2 = calculateDoorAreaM2(door)
    const unitPrice = Number(door.project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
    const totalPrice = Math.round(exactAreaM2 * unitPrice * door.quantity)

    return {
      ...door,
      costEstimation: {
        system: door.system,
        areaM2PerDoor: Math.round(exactAreaM2 * 10000) / 10000,
        quantity: door.quantity,
        unitPricePerM2: unitPrice,
        totalDoorPrice: totalPrice,
      },
    }
  }

  /**
   * Cập nhật số đo cửa
   */
  async update(id: string, dto: UpdateDoorDto, userId: string, userRole: UserRole) {
    const door = await this.prisma.door.findUnique({
      where: { id },
      include: { project: true, variantRule: true },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy bộ cửa')
    }

    if (userRole === UserRole.SURVEYOR && door.project.assignedToId !== userId) {
      throw new ForbiddenException('Bạn không được phân công khảo sát công trình này')
    }

    if (door.project.status !== ProjectStatus.SURVEYING && door.project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Công trình đã chốt sản xuất, không được phép chỉnh sửa số đo cửa!')
    }

    let updatedWidth = dto.rawWidth ?? Number(door.rawWidth)
    let updatedHeight = dto.rawHeight ?? Number(door.rawHeight)
    const updatedType = dto.doorType ?? door.doorType
    const updatedNumPanels =
      dto.numPanels ?? door.numPanels ?? getComponentPanelCount(door.variantRule?.variantKey, 'SINGLE', updatedType)
    const updatedQty = dto.quantity ?? door.quantity
    const updatedDirection = dto.openingDirection ?? door.openingDirection
    const dimensionsChanged =
      dto.rawWidth !== undefined ||
      dto.rawHeight !== undefined ||
      dto.componentMeasurements !== undefined ||
      dto.doorType !== undefined ||
      dto.numPanels !== undefined

    const system = door.system
    const unitPrice = Number(door.project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
    const customDeductions = this.getCustomDeductions(system, door.project.customConfig, updatedType)

    const ruleComponents = readDoorRuleComponents(door.variantRule?.components)
    const components = ruleComponents.length > 0 ? ruleComponents : [{ position: 'SINGLE', doorType: updatedType }]
    const gridComponent = components.find((component) => component.position.toUpperCase() === 'GRID')
    const fixedComponents = components.filter((component) => component.position.toUpperCase() !== 'GRID')
    const usesMultipleComponents =
      (door.variantRule?.requiresMullionDimension ?? false) || components.length > 1 || gridComponent !== undefined
    if (usesMultipleComponents && dto.numPanels !== undefined) {
      throw new BadRequestException(
        'Cửa chia đố dùng số cánh đã khai báo theo từng component trong preset-doors; không gửi numPanels chung.',
      )
    }
    if (updatedType === DoorType.FIXED_WINDOW && dto.numPanels !== undefined) {
      throw new BadRequestException('FIXED_WINDOW không có cánh, không truyền numPanels.')
    }
    if (dto.componentMeasurements && (dto.rawWidth !== undefined || dto.rawHeight !== undefined)) {
      throw new BadRequestException('Gửi componentMeasurements hoặc rawWidth/rawHeight, không gửi cả hai')
    }

    const existingMeasurements = readComponentMeasurements(door.componentMeasurements)
    let submittedMeasurements: SubmittedComponentMeasurement[] =
      dto.componentMeasurements?.map(({ position, rawWidth, rawHeight }) => ({ position, rawWidth, rawHeight })) ??
      existingMeasurements.map(({ position, rawWidth, rawHeight }) => ({ position, rawWidth, rawHeight }))
    if (
      !usesMultipleComponents &&
      (dto.rawWidth !== undefined || dto.rawHeight !== undefined || submittedMeasurements.length === 0) &&
      updatedWidth > 0 &&
      updatedHeight > 0
    ) {
      submittedMeasurements = [
        {
          position: components[0].position,
          rawWidth: updatedWidth,
          rawHeight: updatedHeight,
        },
      ]
    }

    const submittedPositions = submittedMeasurements.map((measurement) => measurement.position.toUpperCase())
    const resolvedMeasurements = submittedMeasurements.map((measurement) => {
      const component = components.find((item) => item.position.toUpperCase() === measurement.position.toUpperCase())
      if (component) return { component, measurement }
      if (gridComponent && isGridMeasurementPosition(measurement.position)) {
        return { component: gridComponent, measurement }
      }
      return null
    })
    const hasAllFixedComponents = fixedComponents.every((component) =>
      submittedPositions.includes(component.position.toUpperCase()),
    )
    const hasGridMeasurements = !gridComponent || resolvedMeasurements.some((item) => item?.component === gridComponent)
    const expectedMeasurementCount = fixedComponents.length + (gridComponent ? 1 : 0)

    if (
      submittedMeasurements.length < expectedMeasurementCount ||
      (!gridComponent && submittedMeasurements.length !== components.length) ||
      new Set(submittedPositions).size !== submittedPositions.length ||
      !hasAllFixedComponents ||
      !hasGridMeasurements ||
      resolvedMeasurements.some((item) => item === null)
    ) {
      throw new BadRequestException(
        `Cần nhập đủ số đo phủ bì W/H cho từng khoang: ${components.map((component) => component.position).join(', ')}.${gridComponent ? ' Với khoang GRID có thể gửi nhiều vị trí như GRID_1, GRID_2.' : ''}`,
      )
    }

    const componentCalculations = resolvedMeasurements.map(({ component, measurement }) => {
      const componentCalc = DoorCalculationEngine.calculate(
        component.doorType,
        system,
        measurement.rawWidth,
        measurement.rawHeight,
        usesMultipleComponents
          ? getDoorComponentPanelCount(door, component.position, component.doorType)
          : updatedNumPanels,
        this.getCustomDeductions(system, door.project.customConfig, component.doorType),
      )

      if (componentCalc.glassWidthTheory <= 0 || componentCalc.glassHeightTheory <= 0) {
        throw new BadRequestException(
          `Kích thước khoang ${measurement.position} không đủ để trừ hèm theo công thức ${component.doorType}`,
        )
      }

      return {
        calculation: componentCalc,
        position: measurement.position,
        doorType: component.doorType,
        rawWidth: measurement.rawWidth,
        rawHeight: measurement.rawHeight,
        glassWidthTheory: componentCalc.glassWidthTheory,
        glassHeightTheory: componentCalc.glassHeightTheory,
      }
    })
    const componentMeasurements = componentCalculations.map(
      ({ position, doorType, rawWidth, rawHeight, glassWidthTheory, glassHeightTheory }) => ({
        position,
        doorType,
        rawWidth,
        rawHeight,
        glassWidthTheory,
        glassHeightTheory,
      }),
    )

    const envelope = getComponentEnvelope(components, componentMeasurements)
    updatedWidth = envelope.rawWidth
    updatedHeight = envelope.rawHeight
    const glassWidthTheory = componentMeasurements[0].glassWidthTheory
    const glassHeightTheory = componentMeasurements[0].glassHeightTheory
    const calculatedCutItems = componentCalculations.flatMap(({ calculation }) => calculation.cutItems)

    if (!usesMultipleComponents && components[0].doorType !== updatedType) {
      throw new BadRequestException(
        `Loại cửa ${updatedType} không khớp với component đã cấu hình (${components[0].doorType})`,
      )
    }

    const componentMeasurementsJson: Prisma.InputJsonArray | undefined = componentMeasurements?.map(
      (measurement): Prisma.InputJsonObject => ({
        position: measurement.position,
        doorType: measurement.doorType,
        rawWidth: measurement.rawWidth,
        rawHeight: measurement.rawHeight,
        glassWidthTheory: measurement.glassWidthTheory,
        glassHeightTheory: measurement.glassHeightTheory,
      }),
    )

    let profile = await this.prisma.aluminumProfile.findFirst({
      where: { system },
    })

    if (!profile) {
      profile = await this.prisma.aluminumProfile.create({
        data: {
          code: system === AluminumSystem.XINGFA_65 ? 'KB-65-XINGFA' : 'OTHER-CUSTOM-SYSTEM',
          name:
            system === AluminumSystem.XINGFA_65
              ? 'Khung bao 65 Xingfa'
              : door.project.customSystemName || 'Hệ nhôm tùy biến',
          system,
          standardLengthMm: new Decimal(6000),
          weightPerMeter: new Decimal(system === AluminumSystem.XINGFA_65 ? 1.25 : 1.55),
          costPricePerMeter: new Decimal(unitPrice),
          deductionRules: customDeductions ? (customDeductions as any) : { base: 'KhungBao65' },
        },
      })
    }

    const updateResult = await this.prisma.$transaction(async (tx) => {
      await tx.doorCutItem.deleteMany({ where: { doorId: id } })

      const result = await tx.door.update({
        where: { id },
        data: {
          ...(dto.code && { code: dto.code }),
          doorType: updatedType,
          numPanels: usesMultipleComponents || updatedType === DoorType.FIXED_WINDOW ? null : updatedNumPanels,
          openingDirection: updatedDirection,
          rawWidth: new Decimal(updatedWidth),
          rawHeight: new Decimal(updatedHeight),
          quantity: updatedQty,
          ...(dto.wallNotes !== undefined && { wallNotes: dto.wallNotes }),
          ...(componentMeasurementsJson && { componentMeasurements: componentMeasurementsJson }),
          ...(dimensionsChanged && {
            glassActualW: null,
            glassActualH: null,
            isGlassVerified: false,
            glassVerifiedAt: null,
          }),
          glassWidthTheory: new Decimal(glassWidthTheory),
          glassHeightTheory: new Decimal(glassHeightTheory),
          doorCutItems: {
            create: calculatedCutItems.map((item) => ({
              profileId: profile.id,
              partName: item.partName,
              cutLengthMm: new Decimal(item.cutLengthMm),
              cutAngleLeft: item.cutAngleLeft,
              cutAngleRight: item.cutAngleRight,
              quantity: item.quantity * updatedQty,
            })),
          },
        },
        include: { doorCutItems: true },
      })

      const allDoors = await tx.door.findMany({
        where: { projectId: door.projectId },
        include: { variantRule: true },
      })

      const totalProjectArea = allDoors.reduce((area, item) => area + calculateDoorAreaM2(item) * item.quantity, 0)
      const totalQuotedPrice = calculateProjectQuoted(allDoors, unitPrice)
      const projectStatus = isSurveyProjectComplete(allDoors) ? ProjectStatus.QUOTED : ProjectStatus.SURVEYING

      await tx.project.update({
        where: { id: door.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
          status: projectStatus,
        },
      })

      return { door: result, projectStatus }
    })
    const updatedDoor = updateResult.door

    const auditMetaData: Prisma.InputJsonObject = {
      ...(dto.code !== undefined && { code: dto.code }),
      ...(dto.doorType !== undefined && { doorType: dto.doorType }),
      ...(dto.openingDirection !== undefined && { openingDirection: dto.openingDirection }),
      ...(dto.numPanels !== undefined && { numPanels: dto.numPanels }),
      ...(dto.rawWidth !== undefined && { rawWidth: dto.rawWidth }),
      ...(dto.rawHeight !== undefined && { rawHeight: dto.rawHeight }),
      ...(dto.quantity !== undefined && { quantity: dto.quantity }),
      ...(dto.wallNotes !== undefined && { wallNotes: dto.wallNotes }),
      ...(dto.componentMeasurements !== undefined && {
        componentMeasurements: dto.componentMeasurements.map((measurement) => ({
          position: measurement.position,
          rawWidth: measurement.rawWidth,
          rawHeight: measurement.rawHeight,
        })),
      }),
    }
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'UPDATE_DOOR_SPEC_AND_PRICE',
        targetEntity: 'Door',
        targetId: id,
        metaData: auditMetaData,
      },
    })

    const exactAreaM2 = calculateDoorAreaM2(updatedDoor)
    return {
      ...updatedDoor,
      projectStatus: updateResult.projectStatus,
      costEstimation: {
        areaM2PerDoor: Math.round(exactAreaM2 * 10000) / 10000,
        quantity: updatedQty,
        unitPricePerM2: unitPrice,
        totalDoorPrice: Math.round(exactAreaM2 * unitPrice * updatedQty),
      },
    }
  }

  /**
   * Chốt chặn lọt lòng kính thực tế
   */
  async verifyGlass(id: string, dto: VerifyGlassDto, userId: string) {
    const door = await this.prisma.door.findUnique({
      where: { id },
      include: { project: true, variantRule: true },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy bộ cửa')
    }

    let warning: string | undefined
    const componentMeasurements = readComponentMeasurements(door.componentMeasurements)
    let updated: Awaited<ReturnType<typeof this.prisma.door.update>>
    const variantComponents = readDoorRuleComponents(door.variantRule?.components)
    const requiresComponentGlass =
      (door.variantRule?.requiresMullionDimension ?? false) ||
      variantComponents.length > 1 ||
      variantComponents.some((component) => component.position.toUpperCase() === 'GRID')

    if (requiresComponentGlass) {
      if (componentMeasurements.length === 0) {
        throw new BadRequestException('Cần nhập và lưu số đo phủ bì từng khoang trước khi xác nhận kính')
      }
      if (!dto.componentGlassMeasurements || dto.glassActualW !== undefined || dto.glassActualH !== undefined) {
        throw new BadRequestException(
          'Cửa chia đố cần gửi componentGlassMeasurements cho từng khoang, không gửi kích thước kính tổng',
        )
      }

      const glassPositions = dto.componentGlassMeasurements.map((item) => item.position.toUpperCase())
      if (
        dto.componentGlassMeasurements.length !== componentMeasurements.length ||
        new Set(glassPositions).size !== glassPositions.length ||
        componentMeasurements.some((item) => !glassPositions.includes(item.position.toUpperCase()))
      ) {
        throw new BadRequestException(
          `Cần nhập đủ kích thước kính thực tế cho từng khoang: ${componentMeasurements.map((item) => item.position).join(', ')}`,
        )
      }

      const updatedMeasurements = componentMeasurements.map((measurement) => {
        const actual = dto.componentGlassMeasurements!.find(
          (item) => item.position.toUpperCase() === measurement.position.toUpperCase(),
        )!
        return {
          ...measurement,
          glassActualW: actual.glassActualW,
          glassActualH: actual.glassActualH,
        }
      })
      const mismatches = updatedMeasurements.flatMap((measurement) => {
        const diffW = Math.abs(measurement.glassActualW! - measurement.glassWidthTheory)
        const diffH = Math.abs(measurement.glassActualH! - measurement.glassHeightTheory)
        return diffW > 5 || diffH > 5 ? [`${measurement.position}: W lệch ${diffW}mm, H lệch ${diffH}mm`] : []
      })
      if (mismatches.length > 0) {
        warning = `Cảnh báo: Kích thước kính thực tế lệch quá 5mm so với lý thuyết (${mismatches.join('; ')}).`
      }

      const componentMeasurementsJson: Prisma.InputJsonArray = updatedMeasurements.map(
        (measurement): Prisma.InputJsonObject => ({
          position: measurement.position,
          doorType: measurement.doorType,
          rawWidth: measurement.rawWidth,
          rawHeight: measurement.rawHeight,
          glassWidthTheory: measurement.glassWidthTheory,
          glassHeightTheory: measurement.glassHeightTheory,
          glassActualW: measurement.glassActualW!,
          glassActualH: measurement.glassActualH!,
        }),
      )
      const firstMeasurement = updatedMeasurements[0]
      updated = await this.prisma.door.update({
        where: { id },
        data: {
          componentMeasurements: componentMeasurementsJson,
          glassActualW: new Decimal(firstMeasurement.glassActualW!),
          glassActualH: new Decimal(firstMeasurement.glassActualH!),
          isGlassVerified: true,
          glassVerifiedAt: new Date(),
        },
      })
    } else {
      if (dto.componentGlassMeasurements || dto.glassActualW === undefined || dto.glassActualH === undefined) {
        throw new BadRequestException('Cửa một khoang cần gửi glassActualW và glassActualH')
      }

      const diffW = Math.abs(dto.glassActualW - Number(door.glassWidthTheory))
      const diffH = Math.abs(dto.glassActualH - Number(door.glassHeightTheory))
      if (diffW > 5 || diffH > 5) {
        warning = `Cảnh báo: Kích thước đo thực tế lệch W=${diffW}mm, H=${diffH}mm so với lý thuyết (Nguy cơ ép khung bị lệch)!`
      }

      const singleComponent = componentMeasurements[0]
      const componentMeasurementsJson = singleComponent
        ? [
            {
              position: singleComponent.position,
              doorType: singleComponent.doorType,
              rawWidth: singleComponent.rawWidth,
              rawHeight: singleComponent.rawHeight,
              glassWidthTheory: singleComponent.glassWidthTheory,
              glassHeightTheory: singleComponent.glassHeightTheory,
              glassActualW: dto.glassActualW,
              glassActualH: dto.glassActualH,
            } satisfies Prisma.InputJsonObject,
          ]
        : undefined
      updated = await this.prisma.door.update({
        where: { id },
        data: {
          ...(componentMeasurementsJson && { componentMeasurements: componentMeasurementsJson }),
          glassActualW: new Decimal(dto.glassActualW),
          glassActualH: new Decimal(dto.glassActualH),
          isGlassVerified: true,
          glassVerifiedAt: new Date(),
        },
      })
    }

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'VERIFY_GLASS_MEASUREMENT',
        targetEntity: 'Door',
        targetId: id,
        metaData: {
          theory: componentMeasurements.length
            ? componentMeasurements.map((measurement) => ({
                position: measurement.position,
                width: measurement.glassWidthTheory,
                height: measurement.glassHeightTheory,
              }))
            : `${door.glassWidthTheory} x ${door.glassHeightTheory}`,
          actual: dto.componentGlassMeasurements
            ? dto.componentGlassMeasurements.map((measurement): Prisma.InputJsonObject => ({
                position: measurement.position,
                glassActualW: measurement.glassActualW,
                glassActualH: measurement.glassActualH,
              }))
            : `${dto.glassActualW} x ${dto.glassActualH}`,
          warning,
        },
      },
    })

    return {
      message: 'Đã xác nhận số đo lọt lòng kính thực tế thành công',
      door: updated,
      warning,
    }
  }

  /**
   * Xóa bộ cửa (Tự động trừ tiền và diện tích công trình)
   */
  async remove(id: string, userId: string) {
    const door = await this.prisma.door.findUnique({
      where: { id },
      include: { project: true },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy bộ cửa')
    }

    if (door.project.status !== ProjectStatus.SURVEYING && door.project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Công trình đã duyệt sản xuất, không được phép xóa cửa!')
    }

    const unitPrice = Number(door.project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65

    await this.prisma.$transaction(async (tx) => {
      await tx.door.delete({ where: { id } })

      const remainingDoors = await tx.door.findMany({
        where: { projectId: door.projectId },
        include: { variantRule: true },
      })

      const totalProjectArea = remainingDoors.reduce(
        (area, item) => area + calculateDoorAreaM2(item) * item.quantity,
        0,
      )
      const totalQuotedPrice = calculateProjectQuoted(remainingDoors, unitPrice)

      await tx.project.update({
        where: { id: door.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
          status: isSurveyProjectComplete(remainingDoors) ? ProjectStatus.QUOTED : ProjectStatus.SURVEYING,
        },
      })
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'DELETE_DOOR',
        targetEntity: 'Door',
        targetId: id,
        metaData: { code: door.code, projectId: door.projectId },
      },
    })

    return { message: `Đã xóa thành công bộ cửa ${door.code}` }
  }

  /**
   * [CHỦ XƯỞNG] Thiết lập trước danh sách các bộ cửa & gán biến thể rule cho từng bộ cửa
   * - Bắt buộc totalDoors === doors.length
   * - Mỗi object trong doors là 1 bộ cửa riêng biệt (quantity = 1)
   */
  async presetDoors(projectId: string, dto: PresetDoorsDto, shopOwnerId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (project.status !== ProjectStatus.SURVEYING && project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Công trình đã duyệt sản xuất, không thể thay đổi danh mục cửa!')
    }

    // 1. Kiểm tra đối chiếu số lượng: totalDoors phải khớp chính xác với doors.length
    if (dto.totalDoors !== dto.doors.length) {
      throw new BadRequestException(
        `Số lượng không khớp: totalDoors khai báo là ${dto.totalDoors} nhưng mảng danh sách chỉ có ${dto.doors.length} bộ cửa!`,
      )
    }

    // 2. Kiểm tra tính duy nhất của mã cửa (code) trong danh sách
    const codes = dto.doors.map((d) => d.code.trim().toUpperCase())
    const duplicateCode = codes.find((code, index) => codes.indexOf(code) !== index)
    if (duplicateCode) {
      throw new BadRequestException(`Mã bộ cửa '${duplicateCode}' bị khai báo trùng lặp trong danh sách!`)
    }

    // 3. Kiểm tra tính hợp lệ của toàn bộ variantKey trong Master Data
    const variantKeys = dto.doors.map((d) => d.variantKey.trim().toUpperCase())
    const existingRules = await this.prisma.doorVariantRule.findMany({
      where: { variantKey: { in: variantKeys }, isActive: true },
    })

    const ruleMap = new Map(existingRules.map((r) => [r.variantKey, r]))

    // 4. Đối soát từng bộ cửa: Phải có rule tồn tại và khớp chủng loại doorType
    // Validate từng bộ cửa đối soát với Master Data
    for (const item of dto.doors) {
      const vKey = item.variantKey.trim().toUpperCase()
      const rule = ruleMap.get(vKey)

      if (!rule) {
        throw new BadRequestException(`Bộ cửa '${item.code}': Biến thể quy tắc '${vKey}' không tồn tại trong hệ thống!`)
      }

      // Kiểm tra tương thích doorType:
      // 1. Nếu rule có doorType riêng (cửa đơn) -> Phải khớp chính xác
      // Xóa logic kiểm tra rule.doorType cũ, thay bằng kiểm tra trực tiếp trong mảng components
      const components = readDoorRuleComponents(rule.components)
      const componentTypes = components.map((component) => component.doorType)

      if (!componentTypes.includes(item.doorType)) {
        throw new BadRequestException(
          `Bộ cửa '${item.code}': Loại cửa '${item.doorType}' không tồn tại trong cấu trúc thành phần của biến thể '${rule.name}'!`,
        )
      }

      const hasGridComponent = components.some((component) => component.position.toUpperCase() === 'GRID')
      const isSplitDoor = rule.requiresMullionDimension || components.length > 1 || hasGridComponent
      const movingPositions = components
        .filter(
          (component) =>
            component.doorType === DoorType.CASEMENT_DOOR || component.doorType === DoorType.CASEMENT_WINDOW,
        )
        .map((component) => component.position.toUpperCase())

      if (movingPositions.length === 0) {
        if (item.numPanels !== undefined || (item.componentPanels?.length ?? 0) > 0) {
          throw new BadRequestException(`Bộ cửa '${item.code}': FIXED_WINDOW không có cánh, không khai báo số cánh.`)
        }
        continue
      }

      if (!isSplitDoor) {
        if (item.numPanels !== 1 && item.numPanels !== 2) {
          throw new BadRequestException(`Bộ cửa '${item.code}': numPanels bắt buộc là 1 hoặc 2 cho cửa không chia đố.`)
        }
        if ((item.componentPanels?.length ?? 0) > 0) {
          throw new BadRequestException(`Bộ cửa '${item.code}': componentPanels chỉ dùng cho cửa chia đố.`)
        }
        continue
      }

      if (item.numPanels !== undefined) {
        throw new BadRequestException(
          `Bộ cửa '${item.code}': cửa chia đố phải khai báo số cánh bằng componentPanels, không dùng numPanels chung.`,
        )
      }

      const panelEntries = item.componentPanels ?? []
      const normalizedPositions = panelEntries.map((entry) => entry.position.trim().toUpperCase())
      if (new Set(normalizedPositions).size !== normalizedPositions.length) {
        throw new BadRequestException(`Bộ cửa '${item.code}': position trong componentPanels bị trùng.`)
      }
      if (
        normalizedPositions.some((position) => !movingPositions.includes(position)) ||
        movingPositions.some((position) => !normalizedPositions.includes(position))
      ) {
        throw new BadRequestException(
          `Bộ cửa '${item.code}': componentPanels phải khai báo đúng các vị trí cửa mở: ${movingPositions.join(', ')}. Không khai báo component FIXED_WINDOW.`,
        )
      }
    }

    // 5. Lưu vào Database thông qua Transaction (mỗi object là 1 bộ cửa, quantity = 1)
    const createdDoors = await this.prisma.$transaction(async (tx) => {
      // Xóa các bộ cửa chưa đo trước đó nếu chủ xưởng nạp lại danh sách
      await tx.door.deleteMany({
        where: { projectId },
      })

      const doorsData = dto.doors.map((d) => {
        const matchedRule = ruleMap.get(d.variantKey.trim().toUpperCase())!
        return {
          projectId,
          code: d.code.trim().toUpperCase(),
          doorType: d.doorType,
          numPanels: d.componentPanels?.length
            ? null
            : d.doorType === DoorType.FIXED_WINDOW
              ? null
              : (d.numPanels ?? null),
          componentPanels: d.componentPanels?.length
            ? d.componentPanels.map((component) => ({
                position: component.position.trim().toUpperCase(),
                numPanels: component.numPanels,
              }))
            : undefined,
          variantRuleId: matchedRule.id,
          system: project.system,
          glassType: project.glassType,
          rawWidth: new Decimal(0), // Khởi tạo 0mm chờ thợ đo đến khảo sát
          rawHeight: new Decimal(0), // Khởi tạo 0mm chờ thợ đo đến khảo sát
          glassWidthTheory: new Decimal(0),
          glassHeightTheory: new Decimal(0),
          quantity: 1, // Mỗi object tương ứng đúng 1 bộ cửa
          wallNotes: d.wallNotes?.trim() ?? null,
        }
      })

      await tx.door.createMany({
        data: doorsData,
      })

      await tx.project.update({
        where: { id: projectId },
        data: {
          status: ProjectStatus.SURVEYING,
          totalAreaM2: new Decimal(0),
          totalQuoted: new Decimal(0),
        },
      })

      return tx.door.findMany({
        where: { projectId },
        include: {
          variantRule: {
            select: {
              variantKey: true,
              name: true,
              // XÓA DÒNG NÀY: doorType: true,
              ruleDescription: true,
              surveyorFormGuide: true,
              requiresMullionDimension: true,
              components: true,
            },
          },
        },
        orderBy: { code: 'asc' },
      })
    })

    // 6. Ghi AuditLog
    await this.prisma.auditLog.create({
      data: {
        userId: shopOwnerId,
        action: 'PRESET_DOORS_WITH_VARIANT_RULES',
        targetEntity: 'Project',
        targetId: projectId,
        metaData: {
          declaredTotalDoors: dto.totalDoors,
          createdDoorsCount: createdDoors.length,
          doors: createdDoors.map((d) => ({
            code: d.code,
            type: d.doorType,
            variantKey: d.variantRule?.variantKey,
          })),
        },
      },
    })

    return {
      message: `Đã thiết lập thành công ${createdDoors.length} bộ cửa kèm quy tắc đo cho thợ khảo sát`,
      projectId,
      totalDoors: createdDoors.length,
      doors: createdDoors,
    }
  }

  /**
   * [THỢ ĐO] Lấy chi tiết nhiệm vụ khảo sát của công trình:
   * Trả về thông tin công trình, hệ nhôm, loại kính, và toàn bộ danh mục bộ cửa cần đo kèm mô tả rule
   */
  private getCustomDeductions(
    system: AluminumSystem,
    customConfig: unknown,
    doorType: DoorType,
  ): CustomDeductions | undefined {
    if (system !== AluminumSystem.OTHER_SYSTEM || !customConfig || typeof customConfig !== 'object') {
      return undefined
    }

    const config = customConfig as {
      doorDeduction?: { doorWidthDeduction?: number; doorHeightDeduction?: number; glassDeduction?: number }
      windowDeduction?: { doorWidthDeduction?: number; doorHeightDeduction?: number; glassDeduction?: number }
      fixDeduction?: { glassDeduction?: number }
    }

    if (doorType === DoorType.CASEMENT_DOOR && config.doorDeduction) {
      return {
        doorWidthDeduction: config.doorDeduction.doorWidthDeduction,
        doorHeightDeduction: config.doorDeduction.doorHeightDeduction,
        glassWidthDeduction: config.doorDeduction.glassDeduction,
        glassHeightDeduction: config.doorDeduction.glassDeduction,
      }
    }

    if (doorType === DoorType.CASEMENT_WINDOW && config.windowDeduction) {
      return {
        doorWidthDeduction: config.windowDeduction.doorWidthDeduction,
        doorHeightDeduction: config.windowDeduction.doorHeightDeduction,
        glassWidthDeduction: config.windowDeduction.glassDeduction,
        glassHeightDeduction: config.windowDeduction.glassDeduction,
      }
    }

    if (doorType === DoorType.FIXED_WINDOW && config.fixDeduction) {
      return {
        glassWidthDeduction: config.fixDeduction.glassDeduction,
        glassHeightDeduction: config.fixDeduction.glassDeduction,
      }
    }

    return undefined
  }

  async getSurveyTaskDetail(projectId: string, surveyorId: string, userRole: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        assignedTo: {
          select: { id: true, fullName: true, phone: true },
        },
        doors: {
          include: {
            variantRule: {
              select: {
                id: true,
                variantKey: true,
                name: true,
                ruleDescription: true,
                surveyorFormGuide: true,
                requiresMullionDimension: true,
                components: true,
              },
            },
          },
          orderBy: { code: 'asc' },
        },
      },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (userRole === UserRole.SURVEYOR && project.assignedToId !== surveyorId) {
      throw new ForbiddenException('Bạn không được phân công khảo sát công trình này')
    }

    return {
      projectInfo: {
        id: project.id,
        code: project.code,
        name: project.name,
        clientName: project.clientName,
        clientPhone: project.clientPhone,
        clientAddress: project.clientAddress,
        status: project.status,
        canMeasure: project.status === ProjectStatus.SURVEYING || project.status === ProjectStatus.QUOTED,
        system: project.system,
        systemName: project.customSystemName || 'Khung bao 65 Xingfa',
        glassType: project.glassType,
        unitPricePerM2: Number(project.unitPricePerM2),
        assignedSurveyor: project.assignedTo,
      },
      summary: {
        totalDoors: project.doors.length,
        measuredDoors: project.doors.filter(isSurveyDoorMeasured).length,
        unmeasuredDoors: project.doors.filter((door) => !isSurveyDoorMeasured(door)).length,
        allDoorsMeasured: project.doors.length > 0 && project.doors.every(isSurveyDoorMeasured),
      },
      doorsToMeasure: project.doors.map((door) => ({
        doorId: door.id,
        code: door.code,
        doorType: door.doorType,
        quantity: door.quantity,
        isMeasured: isSurveyDoorMeasured(door),
        currentDimensions: {
          rawWidth: Number(door.rawWidth),
          rawHeight: Number(door.rawHeight),
        },
        currentComponentMeasurements: readComponentMeasurements(door.componentMeasurements),
        areaM2: Math.round(calculateDoorAreaM2(door) * 100) / 100,
        wallNotes: door.wallNotes,
        measurementGuidance: door.variantRule
          ? {
              variantKey: door.variantRule.variantKey,
              variantName: door.variantRule.name,
              instructions: door.variantRule.ruleDescription,
              formGuide: door.variantRule.surveyorFormGuide,
              requiresMullionDimension: door.variantRule.requiresMullionDimension,
              components: readDoorRuleComponents(door.variantRule.components).map((component) => ({
                ...component,
                allowsMultipleMeasurements: component.position.toUpperCase() === 'GRID',
                numPanels: getDoorComponentPanelCount(door, component.position, component.doorType),
              })),
            }
          : null,
      })),
    }
  }
}
