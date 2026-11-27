/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */

/* eslint-disable @typescript-eslint/no-unsafe-member-access */

import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Optional,
} from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { QcEvidenceStorageService, type QcEvidenceFile } from '../qc/qc-evidence-storage.service'
import { QcEvidenceCategory } from '../qc/dto/qc-evidence-category.enum'
import { CreateDoorDto } from './dto/create-door.dto'
import { UpdateDoorDto } from './dto/update-door.dto'
import { UpdateDoorPricingConfigDto } from './dto/update-door-pricing-config.dto'
import { DoorCalculationEngine } from './door-calculation.engine'
import type { CustomDeductions } from './door-calculation.engine'
import { DoorType, Prisma, ProjectStatus, SurveyQcStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { PresetDoorsDto } from './dto/preset-doors.dto'
import { getStartGate } from '../door-assignments/door-task.constants'
import { fmtVn } from '../door-assignments/door-assignment-schedule.util'
import {
  calculateDoorPriceBreakdown,
  calculateDoorAreaM2,
  calculateProjectQuoted,
  DEFAULT_UNIT_PRICE_XINGFA_65,
  isSurveyDoorMeasured,
} from './door-measurement.utils'
import { XINGFA_65_FORMULA } from './pricing-catalog.defaults'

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
  sashWidth?: number
  sashHeight?: number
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
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly evidenceStorage?: QcEvidenceStorageService,
  ) {}

  /**
   * Tạo bộ cửa với hệ nhôm, loại kính, công thức và giá snapshot riêng cho cửa đó.
   */
  async create(dto: CreateDoorDto, userId: string, userRole: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    if (userRole === UserRole.SURVEYOR) {
      if (project.assignedToId !== userId) {
        throw new ForbiddenException('Bạn không được phân công khảo sát công trình này')
      }
      const activeSurveyTask = await this.prisma.task.findFirst({
        where: {
          projectId: dto.projectId,
          assignedToId: userId,
          taskType: TaskType.SURVEY,
          status: TaskStatus.IN_PROGRESS,
        },
        select: { id: true },
      })
      if (!activeSurveyTask) {
        throw new BadRequestException('Bạn cần bắt đầu task khảo sát trước khi khai báo cửa.')
      }
    }

    if (project.status !== ProjectStatus.SURVEYING) {
      throw new BadRequestException(
        `Chỉ được thêm bộ cửa khi project đang SURVEYING. Project hiện ở '${project.status}'; chủ xưởng cần giao khảo sát bổ sung trước.`,
      )
    }

    // Project fields remain defaults for older callers; explicit door choices override them.
    const system = dto.system
    const systemCatalog = await this.prisma.aluminumSystemCatalog.findUnique({ where: { system } })
    if (!systemCatalog?.isActive) {
      throw new BadRequestException('Hệ nhôm chưa được bật trong danh mục giá.')
    }
    const glassType = dto.glassType ?? systemCatalog.defaultGlassType
    const glassCatalog = await this.prisma.glassTypeCatalog.findUnique({ where: { glassType } })
    if (!glassCatalog?.isActive) {
      throw new BadRequestException('Loại kính chưa được cấu hình/đang ngưng sử dụng trong danh mục giá.')
    }
    const unitPrice = Number(systemCatalog.framePricePerM2)
    const formula = systemCatalog.calculationFormula ?? XINGFA_65_FORMULA
    const customDeductions = this.getCustomDeductions(system, formula, dto.doorType, dto.numPanels ?? 1)

    // Kiểm tra trùng mã cửa trong cùng công trình
    const existingDoor = await this.prisma.door.findFirst({
      where: { projectId: dto.projectId, code: dto.code },
    })
    if (existingDoor) {
      throw new ConflictException(`Mã cửa '${dto.code}' đã tồn tại trong công trình này`)
    }

    // 3. Tính kích thước cánh và kính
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

    // 5. Lưu cửa và cập nhật tổng diện tích, tổng tiền dự án
    const result = await this.prisma.$transaction(async (tx) => {
      const newDoor = await tx.door.create({
        data: {
          projectId: dto.projectId,
          code: dto.code,
          doorType: dto.doorType,
          numPanels: dto.doorType === DoorType.FIXED_WINDOW ? null : (dto.numPanels ?? 1),
          openingDirection: dto.openingDirection,
          system,
          systemNameSnapshot: systemCatalog.name,
          aluminumColor: dto.aluminumColor?.trim() || project.aluminumColor,
          framePriceSnapshot: systemCatalog.framePricePerM2,
          glassNameSnapshot: glassCatalog.name,
          glassPriceSnapshot: glassCatalog.pricePerM2,
          systemFormulaSnapshot: formula as Prisma.InputJsonValue,
          rawWidth: new Decimal(dto.rawWidth),
          rawHeight: new Decimal(dto.rawHeight),
          quantity: qty,
          wallNotes: dto.wallNotes,
          glassType,
          glassWidthTheory: new Decimal(calc.glassWidthTheory),
          glassHeightTheory: new Decimal(calc.glassHeightTheory),
          sashWidth: new Decimal(calc.sashWidth ?? 0), // cánh ngang (0 nếu là vách Fix)
          sashHeight: new Decimal(calc.sashHeight ?? 0), // cánh cao (0 nếu là vách Fix)
        },
      })

      // Lấy toàn bộ danh sách cửa của công trình để tính tổng
      const allDoors = await tx.door.findMany({
        where: { projectId: dto.projectId },
        include: { variantRule: true },
      })

      const totalProjectArea = allDoors.reduce((area, item) => area + calculateDoorAreaM2(item) * item.quantity, 0)
      const totalQuotedPrice = calculateProjectQuoted(allDoors, unitPrice)

      // Completing measurements is not enough to quote; every door must pass survey QC.
      await tx.project.update({
        where: { id: dto.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
          status: ProjectStatus.SURVEYING,
        },
      })

      return { newDoor }
    })

    const door = result.newDoor
    const priceBreakdown = calculateDoorPriceBreakdown(door, unitPrice)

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
          totalPrice: priceBreakdown.total,
          glassTheory: `${calc.glassWidthTheory} x ${calc.glassHeightTheory}`,
          sashSize: `${calc.sashWidth ?? 0} x ${calc.sashHeight ?? 0}`,
        },
      },
    })

    return {
      message: 'Bóc tách kỹ thuật và tính giá thành công',
      door,
      costEstimation: {
        system,
        systemName: door.systemNameSnapshot ?? systemCatalog.name,
        glassType,
        rawDimensionsMm: `${dto.rawWidth} x ${dto.rawHeight}`,
        dimensionsMeter: `${widthMeter}m x ${heightMeter}m`,
        areaM2PerDoor: areaM2Single,
        quantity: qty,
        ...priceBreakdown,
        totalDoorPrice: priceBreakdown.total,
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
        componentPanels: true,
        numPanels: true,
        framePriceSnapshot: true,
        glassPriceSnapshot: true,
        system: true,
        glassType: true,
        systemNameSnapshot: true,
        aluminumColor: true,
        glassNameSnapshot: true,
      },
      orderBy: { code: 'asc' },
    })

    const unitPrice = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65

    return doors.map((door) => {
      const priceBreakdown = calculateDoorPriceBreakdown(door, unitPrice)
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
        system: door.system,
        systemName: door.systemNameSnapshot,
        aluminumColor: door.aluminumColor,
        glassType: door.glassType,
        glassName: door.glassNameSnapshot,
        widthMm: Number(door.rawWidth),
        heightMm: Number(door.rawHeight),
        glassMeasurements,
        ...priceBreakdown,
        totalDoorPrice: priceBreakdown.total,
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
    const priceBreakdown = calculateDoorPriceBreakdown(door, unitPrice)

    return {
      ...door,
      costEstimation: {
        system: door.system,
        systemName: door.systemNameSnapshot,
        glassType: door.glassType,
        glassName: door.glassNameSnapshot,
        areaM2PerDoor: Math.round(exactAreaM2 * 10000) / 10000,
        quantity: door.quantity,
        ...priceBreakdown,
        totalDoorPrice: priceBreakdown.total,
      },
    }
  }

  async updatePricingConfig(id: string, dto: UpdateDoorPricingConfigDto, userId: string, userRole: UserRole) {
    if (
      dto.system === undefined &&
      dto.glassType === undefined &&
      dto.aluminumColor === undefined &&
      dto.variantKey === undefined &&
      dto.numPanels === undefined &&
      dto.componentPanels === undefined
    ) {
      throw new BadRequestException('Cần truyền màu, biến thể, hệ nhôm hoặc loại kính để cập nhật bộ cửa.')
    }

    return this.prisma.$transaction(async (tx) => {
      const door = await tx.door.findUnique({
        where: { id },
        include: { project: true, variantRule: true },
      })
      if (!door) throw new NotFoundException('Không tìm thấy bộ cửa')
      if (userRole === UserRole.SURVEYOR) {
        if (door.project.assignedToId !== userId) {
          throw new ForbiddenException('Bạn không được phân công khảo sát công trình này')
        }
        const activeSurveyTask = await tx.task.findFirst({
          where: {
            projectId: door.projectId,
            assignedToId: userId,
            taskType: TaskType.SURVEY,
            status: TaskStatus.IN_PROGRESS,
          },
          select: { id: true },
        })
        if (!activeSurveyTask) {
          throw new BadRequestException('Bạn cần bắt đầu task khảo sát trước khi cập nhật cấu hình bộ cửa.')
        }
      }
      if (door.project.status !== ProjectStatus.SURVEYING && door.project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ được cập nhật bộ cửa trước khi project được xác nhận sản xuất.')
      }
      if (dto.variantKey !== undefined && door.project.status === ProjectStatus.QUOTED) {
        throw new BadRequestException(
          'Đổi biến thể cần khảo sát và QC lại; chủ xưởng gọi POST /projects/{id}/request-additional-door-survey trước.',
        )
      }

      const system = dto.system ?? door.system
      const systemChanged = system !== door.system
      const systemCatalog = await tx.aluminumSystemCatalog.findUnique({ where: { system } })
      if (!systemCatalog || (systemChanged && !systemCatalog.isActive)) {
        throw new BadRequestException('Hệ nhôm chưa được bật trong danh mục.')
      }
      const glassType = dto.glassType ?? (systemChanged ? systemCatalog.defaultGlassType : door.glassType)
      const glassCatalog = await tx.glassTypeCatalog.findUnique({ where: { glassType } })
      if (!glassCatalog?.isActive) {
        throw new BadRequestException('Loại kính chưa được cấu hình hoặc đang ngưng sử dụng.')
      }

      const variantRule =
        dto.variantKey === undefined
          ? door.variantRule
          : await tx.doorVariantRule.findUnique({
              where: { variantKey: dto.variantKey.trim().toUpperCase() },
            })
      if (dto.variantKey !== undefined && (!variantRule || !variantRule.isActive)) {
        throw new BadRequestException('Biến thể chưa được cấu hình hoặc đang ngưng sử dụng.')
      }
      const variantComponents = readDoorRuleComponents(variantRule?.components)
      if (variantRule && !variantComponents.some((component) => component.doorType === door.doorType)) {
        throw new BadRequestException(`Loại cửa ${door.doorType} không phù hợp với biến thể ${variantRule.variantKey}.`)
      }
      if (!variantRule && (dto.numPanels !== undefined || dto.componentPanels !== undefined)) {
        throw new BadRequestException('Cần chọn biến thể trước khi cập nhật cấu hình số cánh.')
      }
      const components = variantComponents.length
        ? variantComponents
        : [{ position: 'SINGLE', doorType: door.doorType }]
      const variantChanged = variantRule !== null && variantRule.id !== door.variantRuleId
      const hasGridComponent = components.some((component) => component.position.toUpperCase() === 'GRID')
      const isSplitDoor = (variantRule?.requiresMullionDimension ?? false) || components.length > 1 || hasGridComponent
      const movingPositions = components
        .filter(
          (component) =>
            component.doorType === DoorType.CASEMENT_DOOR || component.doorType === DoorType.CASEMENT_WINDOW,
        )
        .map((component) => component.position.trim().toUpperCase())
      const requestedComponentPanels = dto.componentPanels?.map((panel) => ({
        position: panel.position.trim().toUpperCase(),
        numPanels: panel.numPanels,
      }))
      const previousComponentPanels = readComponentPanelCounts(door.componentPanels).map((panel) => ({
        position: panel.position.trim().toUpperCase(),
        numPanels: panel.numPanels,
      }))
      let numPanels: number | null = door.numPanels
      let componentPanels: ComponentPanelCount[] = previousComponentPanels

      if (movingPositions.length === 0) {
        if (dto.numPanels !== undefined || requestedComponentPanels?.length) {
          throw new BadRequestException('Biến thể chỉ có FIXED_WINDOW không được khai báo số cánh.')
        }
        numPanels = null
        componentPanels = []
      } else if (isSplitDoor) {
        if (dto.numPanels !== undefined) {
          throw new BadRequestException('Biến thể chia đố cần khai báo số cánh bằng componentPanels.')
        }
        componentPanels = requestedComponentPanels ?? (variantChanged ? [] : previousComponentPanels)
        const positions = componentPanels.map((panel) => panel.position)
        if (
          new Set(positions).size !== positions.length ||
          positions.length !== movingPositions.length ||
          movingPositions.some((position) => !positions.includes(position))
        ) {
          throw new BadRequestException(
            `componentPanels phải khai báo đúng các vị trí cửa mở: ${movingPositions.join(', ')}.`,
          )
        }
        numPanels = null
      } else {
        if (requestedComponentPanels?.length) {
          throw new BadRequestException('componentPanels chỉ dùng cho biến thể chia đố.')
        }
        const panelCount =
          dto.numPanels ??
          (variantChanged
            ? undefined
            : (door.numPanels ?? getComponentPanelCount(variantRule?.variantKey, 'SINGLE', door.doorType)))
        if (panelCount !== 1 && panelCount !== 2) {
          throw new BadRequestException('Biến thể cửa đơn cần khai báo numPanels là 1 hoặc 2.')
        }
        numPanels = panelCount
        componentPanels = []
      }
      const componentPanelsChanged =
        JSON.stringify(componentPanels) !== JSON.stringify(previousComponentPanels) || numPanels !== door.numPanels
      const hasVariantConfigInput =
        dto.variantKey !== undefined || dto.numPanels !== undefined || dto.componentPanels !== undefined
      const variantConfigChanged = variantChanged || (hasVariantConfigInput && componentPanelsChanged)

      const storedMeasurements = readComponentMeasurements(door.componentMeasurements)
      const measurements =
        storedMeasurements.length > 0
          ? storedMeasurements
          : Number(door.rawWidth) > 0 && Number(door.rawHeight) > 0
            ? [
                {
                  position: 'SINGLE',
                  doorType: door.doorType,
                  rawWidth: Number(door.rawWidth),
                  rawHeight: Number(door.rawHeight),
                  glassWidthTheory: Number(door.glassWidthTheory),
                  glassHeightTheory: Number(door.glassHeightTheory),
                },
              ]
            : []
      const formula = systemChanged
        ? systemCatalog.calculationFormula
        : (door.systemFormulaSnapshot ?? systemCatalog.calculationFormula)
      const recalculatedMeasurements =
        systemChanged && !variantConfigChanged
          ? measurements.map((measurement) => {
              const panelCount = getDoorComponentPanelCount(door, measurement.position, measurement.doorType)
              const calculation = DoorCalculationEngine.calculate(
                measurement.doorType,
                system,
                measurement.rawWidth,
                measurement.rawHeight,
                panelCount,
                this.getCustomDeductions(system, formula, measurement.doorType, panelCount),
              )
              if (calculation.glassWidthTheory <= 0 || calculation.glassHeightTheory <= 0) {
                throw new BadRequestException(
                  `Kích thước khoang ${measurement.position} không phù hợp với công thức hệ nhôm ${system}.`,
                )
              }
              return { ...measurement, ...calculation }
            })
          : measurements

      const firstMeasurement = recalculatedMeasurements[0]
      const measurementUpdate =
        systemChanged && !variantConfigChanged && firstMeasurement
          ? {
              componentMeasurements: recalculatedMeasurements.map((measurement): Prisma.InputJsonObject => ({
                position: measurement.position,
                doorType: measurement.doorType,
                rawWidth: measurement.rawWidth,
                rawHeight: measurement.rawHeight,
                glassWidthTheory: measurement.glassWidthTheory,
                glassHeightTheory: measurement.glassHeightTheory,
                sashWidth: measurement.sashWidth ?? 0,
                sashHeight: measurement.sashHeight ?? 0,
              })),
              glassWidthTheory: new Decimal(firstMeasurement.glassWidthTheory),
              glassHeightTheory: new Decimal(firstMeasurement.glassHeightTheory),
              sashWidth: new Decimal(firstMeasurement.sashWidth ?? 0),
              sashHeight: new Decimal(firstMeasurement.sashHeight ?? 0),
            }
          : {}
      const resetMeasurements = variantConfigChanged
        ? {
            rawWidth: new Decimal(0),
            rawHeight: new Decimal(0),
            componentMeasurements: Prisma.JsonNull,
            glassWidthTheory: new Decimal(0),
            glassHeightTheory: new Decimal(0),
            sashWidth: new Decimal(0),
            sashHeight: new Decimal(0),
            surveyQcStatus: SurveyQcStatus.NOT_SUBMITTED,
          }
        : {}
      const updatedDoor = await tx.door.update({
        where: { id },
        data: {
          system,
          ...(systemChanged && {
            systemNameSnapshot: systemCatalog.name,
            systemFormulaSnapshot: formula as Prisma.InputJsonValue,
            framePriceSnapshot: systemCatalog.framePricePerM2,
          }),
          glassType,
          glassNameSnapshot: glassCatalog.name,
          glassPriceSnapshot: glassCatalog.pricePerM2,
          ...(dto.aluminumColor !== undefined && { aluminumColor: dto.aluminumColor.trim() || null }),
          ...(variantRule && { variantRuleId: variantRule.id }),
          numPanels,
          componentPanels: componentPanels.length
            ? componentPanels.map((panel): Prisma.InputJsonObject => ({
                position: panel.position,
                numPanels: panel.numPanels,
              }))
            : Prisma.JsonNull,
          ...measurementUpdate,
          ...resetMeasurements,
        },
      })

      const doors = await tx.door.findMany({
        where: { projectId: door.projectId },
        include: { variantRule: true },
      })
      const totalAreaM2 = doors.reduce((sum, item) => sum + calculateDoorAreaM2(item) * item.quantity, 0)
      const totalQuoted = calculateProjectQuoted(doors, Number(door.project.unitPricePerM2))
      const projectUpdate = await tx.project.update({
        where: { id: door.projectId },
        data: {
          totalAreaM2: new Decimal(totalAreaM2),
          totalQuoted: new Decimal(totalQuoted),
          ...(variantConfigChanged && { status: ProjectStatus.SURVEYING }),
        },
      })
      await tx.auditLog.create({
        data: {
          userId,
          action: 'UPDATE_DOOR_PRICING_CONFIG',
          targetEntity: 'Door',
          targetId: id,
          metaData: {
            projectId: door.projectId,
            code: door.code,
            previousSystem: door.system,
            system,
            previousGlassType: door.glassType,
            glassType,
            previousAluminumColor: door.aluminumColor,
            aluminumColor: dto.aluminumColor === undefined ? door.aluminumColor : dto.aluminumColor.trim() || null,
            previousVariantKey: door.variantRule?.variantKey ?? null,
            variantKey: variantRule?.variantKey ?? null,
            measurementsReset: variantConfigChanged,
            framePricePerM2: Number(updatedDoor.framePriceSnapshot),
            glassPricePerM2: Number(glassCatalog.pricePerM2),
            totalQuoted,
          },
        },
      })

      return {
        door: updatedDoor,
        project: {
          id: projectUpdate.id,
          status: projectUpdate.status,
          totalAreaM2: Number(projectUpdate.totalAreaM2),
          totalQuoted: Number(projectUpdate.totalQuoted),
        },
        costEstimation: calculateDoorPriceBreakdown(updatedDoor, Number(door.project.unitPricePerM2)),
      }
    })
  }

  /**
   * Cập nhật số đo cửa
   */
  async update(id: string, dto: UpdateDoorDto, userId: string, userRole: UserRole, file?: QcEvidenceFile) {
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

    if (userRole === UserRole.SURVEYOR) {
      const activeSurveyTask = await this.prisma.task.findFirst({
        where: {
          projectId: door.projectId,
          assignedToId: userId,
          taskType: TaskType.SURVEY,
          status: TaskStatus.IN_PROGRESS,
        },
        select: { id: true },
      })
      if (!activeSurveyTask) {
        throw new BadRequestException('Bạn cần bắt đầu task khảo sát trước khi gửi số đo.')
      }
      if (!file && !dto.surveyImageKey && !door.surveyImageKey) {
        throw new BadRequestException(
          'Thợ đo phải chụp hoặc tải lên ảnh hiện trường của bộ cửa này khi gửi số đo (field file).',
        )
      }
    }

    if (door.surveyQcStatus !== SurveyQcStatus.NOT_SUBMITTED && door.surveyQcStatus !== SurveyQcStatus.REJECTED) {
      throw new ConflictException(
        door.surveyQcStatus === SurveyQcStatus.PENDING
          ? 'Bộ cửa đang chờ QC kiểm tra, không thể chỉnh sửa số đo.'
          : 'Bộ cửa đã được QC duyệt, không thể chỉnh sửa số đo.',
      )
    }

    if (door.project.status !== ProjectStatus.SURVEYING && door.project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Công trình đã chốt sản xuất, không được phép chỉnh sửa số đo cửa!')
    }
    if (door.project.status === ProjectStatus.QUOTED) {
      throw new BadRequestException(
        'Project đã báo giá; chủ xưởng cần giao khảo sát bổ sung trước khi thay đổi số đo cửa.',
      )
    }

    if (dto.system !== undefined && dto.system !== door.system) {
      throw new BadRequestException(
        'Không thể đổi hệ nhôm sau khi đã khai báo cửa; hãy khai báo lại bộ cửa trước khi đo.',
      )
    }
    if (dto.glassType !== undefined && dto.glassType !== door.glassType) {
      throw new BadRequestException(
        'Không thể đổi loại kính sau khi đã khai báo cửa; hãy khai báo lại bộ cửa trước khi đo.',
      )
    }

    const hasRawMeasurement = dto.rawWidth !== undefined || dto.rawHeight !== undefined
    if (
      dto.componentMeasurements === undefined &&
      (!hasRawMeasurement || dto.rawWidth === undefined || dto.rawHeight === undefined)
    ) {
      throw new BadRequestException(
        'Mỗi lần gửi phải có đủ số đo của bộ cửa: truyền cả rawWidth và rawHeight, hoặc componentMeasurements đầy đủ.',
      )
    }

    let updatedWidth = dto.rawWidth ?? Number(door.rawWidth)
    let updatedHeight = dto.rawHeight ?? Number(door.rawHeight)
    const updatedType = dto.doorType ?? door.doorType
    const updatedNumPanels =
      dto.numPanels ?? door.numPanels ?? getComponentPanelCount(door.variantRule?.variantKey, 'SINGLE', updatedType)
    const updatedQty = dto.quantity ?? door.quantity
    const updatedDirection = dto.openingDirection ?? door.openingDirection

    const system = door.system
    const unitPrice = Number(door.framePriceSnapshot ?? door.project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65

    const ruleComponents = readDoorRuleComponents(door.variantRule?.components)
    const components = ruleComponents.length > 0 ? ruleComponents : [{ position: 'SINGLE', doorType: updatedType }]
    const gridComponent = components.find((component) => component.position.toUpperCase() === 'GRID')
    const fixedComponents = components.filter((component) => component.position.toUpperCase() !== 'GRID')
    const usesMultipleComponents =
      (door.variantRule?.requiresMullionDimension ?? false) || components.length > 1 || gridComponent !== undefined
    if (usesMultipleComponents && dto.componentMeasurements === undefined) {
      throw new BadRequestException('Cửa chia đố cần gửi componentMeasurements đầy đủ cho từng khoang.')
    }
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
        this.getCustomDeductions(
          system,
          door.systemFormulaSnapshot ?? door.project.customConfig,
          component.doorType,
          usesMultipleComponents
            ? getDoorComponentPanelCount(door, component.position, component.doorType)
            : updatedNumPanels,
        ),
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
        sashWidth: componentCalc.sashWidth,
        sashHeight: componentCalc.sashHeight,
      }
    })
    const componentMeasurements = componentCalculations.map(
      ({ position, doorType, rawWidth, rawHeight, glassWidthTheory, glassHeightTheory, sashWidth, sashHeight }) => ({
        position,
        doorType,
        rawWidth,
        rawHeight,
        glassWidthTheory,
        glassHeightTheory,
        sashWidth,
        sashHeight,
      }),
    )

    const envelope = getComponentEnvelope(components, componentMeasurements)
    updatedWidth = envelope.rawWidth
    updatedHeight = envelope.rawHeight
    const glassWidthTheory = componentMeasurements[0].glassWidthTheory
    const glassHeightTheory = componentMeasurements[0].glassHeightTheory
    const sashWidth = componentMeasurements[0].sashWidth ?? 0
    const sashHeight = componentMeasurements[0].sashHeight ?? 0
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
        sashWidth: measurement.sashWidth ?? 0,
        sashHeight: measurement.sashHeight ?? 0,
      }),
    )

    let nextSurveyImageKey: string | undefined
    if (file) {
      if (!this.evidenceStorage) {
        throw new BadRequestException('Dịch vụ lưu trữ ảnh hiện chưa khả dụng.')
      }
      const uploaded = await this.evidenceStorage.upload(door.projectId, QcEvidenceCategory.SURVEY, file, userId)
      nextSurveyImageKey = uploaded.key
    } else if (dto.surveyImageKey !== undefined) {
      await this.evidenceStorage?.assertEvidenceKeys(door.projectId, QcEvidenceCategory.SURVEY, [dto.surveyImageKey])
      nextSurveyImageKey = dto.surveyImageKey
    }

    const updateResult = await this.prisma.$transaction(async (tx) => {
      const availableDoor = await tx.door.updateMany({
        where: {
          id,
          surveyQcStatus: { in: [SurveyQcStatus.NOT_SUBMITTED, SurveyQcStatus.REJECTED] },
        },
        data: { surveyQcStatus: SurveyQcStatus.PENDING },
      })
      if (availableDoor.count !== 1) {
        throw new ConflictException('Trạng thái QC của bộ cửa vừa thay đổi; hãy tải lại dữ liệu trước khi gửi số đo.')
      }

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
          ...(dto.aluminumColor !== undefined && { aluminumColor: dto.aluminumColor.trim() || null }),
          ...(dto.wallNotes !== undefined && { wallNotes: dto.wallNotes }),
          ...(componentMeasurementsJson && { componentMeasurements: componentMeasurementsJson }),
          glassWidthTheory: new Decimal(glassWidthTheory),
          glassHeightTheory: new Decimal(glassHeightTheory),
          sashWidth: new Decimal(sashWidth),
          sashHeight: new Decimal(sashHeight),
          surveyQcStatus: SurveyQcStatus.PENDING,
          ...(nextSurveyImageKey !== undefined && { surveyImageKey: nextSurveyImageKey }),
        },
      })

      const allDoors = await tx.door.findMany({
        where: { projectId: door.projectId },
        include: { variantRule: true },
      })

      const totalProjectArea = allDoors.reduce((area, item) => area + calculateDoorAreaM2(item) * item.quantity, 0)
      const totalQuotedPrice = calculateProjectQuoted(allDoors, unitPrice)
      await tx.project.update({
        where: { id: door.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
          status: ProjectStatus.SURVEYING,
        },
      })

      return { door: result, projectStatus: ProjectStatus.SURVEYING }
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
      ...(dto.aluminumColor !== undefined && { aluminumColor: dto.aluminumColor }),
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
    const priceBreakdown = calculateDoorPriceBreakdown(updatedDoor, unitPrice)
    const surveyImageUrl =
      updatedDoor.surveyImageKey && this.evidenceStorage
        ? await this.evidenceStorage.createDownloadUrl(door.projectId, updatedDoor.surveyImageKey)
        : null
    return {
      ...updatedDoor,
      surveyImageUrl,
      projectStatus: updateResult.projectStatus,
      costEstimation: {
        areaM2PerDoor: Math.round(exactAreaM2 * 10000) / 10000,
        quantity: updatedQty,
        ...priceBreakdown,
        totalDoorPrice: priceBreakdown.total,
      },
    }
  }

  /**
   * Xóa bộ cửa (Tự động trừ tiền và diện tích công trình)
   */
  async remove(id: string, userId: string, userRole: UserRole) {
    const door = await this.prisma.door.findUnique({
      where: { id },
      include: { project: true },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy bộ cửa')
    }

    if (userRole === UserRole.SURVEYOR) {
      if (door.project.assignedToId !== userId) {
        throw new ForbiddenException('Bạn không được phân công khảo sát công trình này')
      }
      const activeSurveyTask = await this.prisma.task.findFirst({
        where: {
          projectId: door.projectId,
          assignedToId: userId,
          taskType: TaskType.SURVEY,
          status: TaskStatus.IN_PROGRESS,
        },
        select: { id: true },
      })
      if (!activeSurveyTask) {
        throw new BadRequestException('Bạn cần bắt đầu task khảo sát trước khi xóa bộ cửa.')
      }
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
      const nextStatus =
        remainingDoors.length > 0 && remainingDoors.every((item) => item.surveyQcStatus === SurveyQcStatus.APPROVED)
          ? ProjectStatus.QUOTED
          : ProjectStatus.SURVEYING

      await tx.project.update({
        where: { id: door.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
          status: nextStatus,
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
  async presetDoors(projectId: string, dto: PresetDoorsDto, actorId: string, actorRole: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (project.status !== ProjectStatus.SURVEYING) {
      throw new BadRequestException(
        'Chỉ được khai báo/thêm bộ cửa khi project đang SURVEYING. Chủ xưởng cần giao khảo sát bổ sung nếu project đã QUOTED.',
      )
    }

    if (actorRole === UserRole.SURVEYOR) {
      if (project.assignedToId !== actorId) {
        throw new ForbiddenException('Bạn không được phân công khảo sát công trình này')
      }
      const activeSurveyTask = await this.prisma.task.findFirst({
        where: {
          projectId,
          assignedToId: actorId,
          taskType: TaskType.SURVEY,
          status: TaskStatus.IN_PROGRESS,
        },
        select: { id: true },
      })
      if (!activeSurveyTask) {
        throw new BadRequestException('Bạn cần bắt đầu task khảo sát trước khi khai báo biến thể cửa.')
      }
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
    const selectedSystems = [...new Set(dto.doors.map((door) => door.system))]
    const systemCatalogs = await this.prisma.aluminumSystemCatalog.findMany({
      where: { system: { in: selectedSystems } },
    })
    const systemCatalogMap = new Map(systemCatalogs.map((catalog) => [catalog.system, catalog]))
    const glassCatalogs = await this.prisma.glassTypeCatalog.findMany()
    const glassCatalogMap = new Map(glassCatalogs.map((catalog) => [catalog.glassType, catalog]))

    for (const item of dto.doors) {
      const system = item.system
      const systemCatalog = systemCatalogMap.get(system)
      if (!systemCatalog || !systemCatalog.isActive) {
        throw new BadRequestException(`Bộ cửa ${item.code}: hệ nhôm ${system} chưa được bật trong danh mục.`)
      }
      const glassType = item.glassType ?? systemCatalog.defaultGlassType
      const glassCatalog = glassCatalogMap.get(glassType)
      if (!glassCatalog || !glassCatalog.isActive) {
        throw new BadRequestException(`Bộ cửa ${item.code}: loại kính ${glassType} chưa được bật trong danh mục.`)
      }
    }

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
    const createdDoors = await this.prisma.$transaction(
      async (tx) => {
        const currentProject = await tx.project.findUnique({
          where: { id: projectId },
          select: { status: true, assignedToId: true, aluminumColor: true },
        })
        if (!currentProject || currentProject.status !== ProjectStatus.SURVEYING) {
          throw new ConflictException('Trạng thái project vừa thay đổi; hãy tải lại trước khi khai báo cửa.')
        }

        if (actorRole === UserRole.SURVEYOR) {
          if (currentProject.assignedToId !== actorId) {
            throw new ForbiddenException('Bạn không còn được phân công khảo sát công trình này')
          }
          const activeTask = await tx.task.findFirst({
            where: {
              projectId,
              assignedToId: actorId,
              taskType: TaskType.SURVEY,
              status: TaskStatus.IN_PROGRESS,
            },
            select: { id: true },
          })
          if (!activeTask) {
            throw new BadRequestException('Bạn cần bắt đầu task khảo sát trước khi khai báo biến thể cửa.')
          }
        } else if (await tx.door.count({ where: { projectId } })) {
          throw new ConflictException(
            'Project đã có bộ cửa; không được ghi đè danh sách. Hãy dùng API thêm bộ cửa mới hoặc cập nhật/xóa từng bộ cửa.',
          )
        }

        const existingCodes = await tx.door.findMany({
          where: { projectId, code: { in: codes } },
          select: { code: true },
        })
        if (existingCodes.length) {
          throw new ConflictException(
            `Mã bộ cửa đã tồn tại trong project: ${existingCodes.map((door) => door.code).join(', ')}.`,
          )
        }

        const doorsData = dto.doors.map((d) => {
          const matchedRule = ruleMap.get(d.variantKey.trim().toUpperCase())!
          const system = d.system
          const systemCatalog = systemCatalogMap.get(system)!
          const glassType = d.glassType ?? systemCatalog.defaultGlassType
          const glassCatalog = glassCatalogMap.get(glassType)
          if (!glassCatalog?.isActive) {
            throw new BadRequestException(`Bộ cửa ${d.code}: loại kính ${glassType} chưa được bật trong danh mục.`)
          }
          const formula = systemCatalog.calculationFormula
          return {
            projectId,
            code: d.code.trim().toUpperCase(),
            doorType: d.doorType,
            system,
            systemNameSnapshot: systemCatalog.name,
            aluminumColor: d.aluminumColor?.trim() || currentProject.aluminumColor,
            glassNameSnapshot: glassCatalog.name,
            framePriceSnapshot: systemCatalog.framePricePerM2,
            glassPriceSnapshot: glassCatalog.pricePerM2,
            systemFormulaSnapshot: formula as Prisma.InputJsonValue,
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
            glassType,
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

        const allDoors = await tx.door.findMany({
          where: { projectId },
          include: { variantRule: true },
        })
        const totalAreaM2 = allDoors.reduce((sum, door) => sum + calculateDoorAreaM2(door) * door.quantity, 0)
        const totalQuoted = calculateProjectQuoted(allDoors, Number(project.unitPricePerM2))
        await tx.project.update({
          where: { id: projectId },
          data: {
            status: ProjectStatus.SURVEYING,
            totalAreaM2: new Decimal(totalAreaM2),
            totalQuoted: new Decimal(totalQuoted),
          },
        })

        return tx.door.findMany({
          where: { projectId, code: { in: codes } },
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
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )

    // 6. Ghi AuditLog
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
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
      message: `Đã thiết lập thành công ${createdDoors.length} bộ cửa kèm quy tắc đo`,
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
    _system: string,
    formulaValue: unknown,
    doorType: DoorType,
    numPanels: number,
  ): CustomDeductions | undefined {
    if (!formulaValue || typeof formulaValue !== 'object') {
      return undefined
    }

    const config = formulaValue as Record<string, unknown>
    const asRecord = (value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
    const readNumber = (record: Record<string, unknown> | undefined, ...keys: string[]) => {
      for (const key of keys) {
        const value = record?.[key]
        if (typeof value === 'number' && Number.isFinite(value)) return value
      }
      return undefined
    }

    if (doorType === DoorType.CASEMENT_DOOR || doorType === DoorType.CASEMENT_WINDOW) {
      const section = asRecord(
        config[doorType === DoorType.CASEMENT_DOOR ? 'casementDoor' : 'casementWindow'] ??
          config[doorType === DoorType.CASEMENT_DOOR ? 'doorDeduction' : 'windowDeduction'],
      )
      const panel = asRecord(section?.[numPanels === 2 ? 'doublePanel' : 'singlePanel']) ?? section
      if (!panel) return undefined
      return {
        doorWidthDeduction: readNumber(panel, 'widthDeduction', 'doorWidthDeduction'),
        doorHeightDeduction: readNumber(panel, 'heightDeduction', 'doorHeightDeduction'),
        glassWidthDeduction: readNumber(panel, 'glassWidthDeduction', 'glassDeduction'),
        glassHeightDeduction: readNumber(panel, 'glassHeightDeduction', 'glassDeduction'),
      }
    }

    if (doorType === DoorType.FIXED_WINDOW) {
      const section = asRecord(config.fixedWindow ?? config.fixDeduction)
      if (!section) return undefined
      return {
        glassWidthDeduction: readNumber(section, 'glassWidthDeduction', 'glassDeduction'),
        glassHeightDeduction: readNumber(section, 'glassHeightDeduction', 'glassDeduction'),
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

    // Task khảo sát mới nhất (của thợ đo đang gọi, hoặc mới nhất của dự án nếu là chủ xưởng)
    const surveyTask = await this.prisma.task.findFirst({
      where: {
        projectId,
        taskType: TaskType.SURVEY,
        ...(userRole === UserRole.SURVEYOR && { assignedToId: surveyorId }),
      },
      orderBy: { assignedAt: 'desc' },
      select: { id: true, status: true, plannedStartAt: true, dueAt: true },
    })

    const gate = surveyTask
      ? getStartGate({
          status: surveyTask.status,
          plannedStartAt: surveyTask.plannedStartAt ?? project.surveyScheduledAt,
        })
      : getStartGate({ status: TaskStatus.IN_PROGRESS, plannedStartAt: null })

    // Thợ đo: chưa tới NGÀY hẹn đo thì chưa nhận được task, chặn luôn
    if (userRole === UserRole.SURVEYOR && gate.isBeforeStartDay) {
      const when = surveyTask?.plannedStartAt ?? project.surveyScheduledAt
      throw new ForbiddenException(
        `Chưa tới ngày hẹn đo${when ? ` (${fmtVn(when)})` : ''}, bạn chưa nhận được công trình này.`,
      )
    }
    // Đúng ngày nhưng chưa tới giờ: xem được công trình, cửa bị ẩn tới giờ hẹn
    const hideDoors = userRole === UserRole.SURVEYOR && !gate.canStartNow

    return {
      projectInfo: {
        id: project.id,
        code: project.code,
        name: project.name,
        clientName: project.clientName,
        clientPhone: project.clientPhone,
        clientAddress: project.clientAddress,
        aluminumColor: project.aluminumColor,
        expectedDeliveryAt: project.expectedDeliveryAt,
        surveyScheduledAt: project.surveyScheduledAt,
        status: project.status,
        canMeasure: project.status === ProjectStatus.SURVEYING && surveyTask?.status === TaskStatus.IN_PROGRESS,
        surveyTask: surveyTask ? { ...surveyTask, ...gate } : null,
        systemSuggestion: project.system,
        systemSelectionScope: 'PER_DOOR',
        system: project.system,
        systemName: project.customSystemName || project.system,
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
      doorsToMeasure: (hideDoors ? [] : project.doors).map((door) => ({
        doorId: door.id,
        code: door.code,
        doorType: door.doorType,
        system: door.system,
        systemName: door.systemNameSnapshot,
        glassType: door.glassType,
        aluminumColor: door.aluminumColor,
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
