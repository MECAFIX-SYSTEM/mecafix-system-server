/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/restrict-template-expressions */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateDoorDto } from './dto/create-door.dto'
import { UpdateDoorDto } from './dto/update-door.dto'
import { VerifyGlassDto } from './dto/verify-glass.dto'
import { DoorCalculationEngine } from './door-calculation.engine'
import { AluminumSystem, DoorType, ProjectStatus } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { PresetDoorsDto } from './dto/preset-doors.dto'

export const DEFAULT_UNIT_PRICE_XINGFA_65 = 2500000 // 2.500.000 VNĐ / m2

@Injectable()
export class DoorsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Tạo bộ cửa mới:
   * - Tự động kế thừa hệ nhôm, loại kính, công thức hèm và đơn giá từ công trình (Project)
   * - Bóc tách danh sách phôi cắt (DoorCutItem) và kính lý thuyết
   * - Tự động tính giá: (W/1000) * (H/1000) * unitPricePerM2 * quantity
   * - Tự động cập nhật totalAreaM2, totalQuoted vào Project và đổi trạng thái sang QUOTED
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
      dto.numPanels || 1,
      customDeductions,
    )

    // 4. Tính toán diện tích & thành tiền
    const qty = dto.quantity || 1
    const widthMeter = dto.rawWidth / 1000
    const heightMeter = dto.rawHeight / 1000
    const areaM2Single = Math.round(widthMeter * heightMeter * 100) / 100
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
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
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
        select: { rawWidth: true, rawHeight: true, quantity: true },
      })

      let totalProjectArea = 0
      for (const d of allDoors) {
        const wM = Number(d.rawWidth) / 1000
        const hM = Number(d.rawHeight) / 1000
        const aM2 = Math.round(wM * hM * 100) / 100
        totalProjectArea += aM2 * d.quantity
      }

      totalProjectArea = Math.round(totalProjectArea * 100) / 100
      const totalQuotedPrice = Math.round(totalProjectArea * unitPrice)

      // Cập nhật thông tin cho Project và chuyển sang trạng thái QUOTED
      await tx.project.update({
        where: { id: dto.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
          status: project.status === ProjectStatus.SURVEYING ? ProjectStatus.QUOTED : project.status,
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
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    const doors = await this.prisma.door.findMany({
      where: { projectId },
      include: {
        doorCutItems: true,
      },
      orderBy: { code: 'asc' },
    })

    const unitPrice = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65

    return doors.map((d) => {
      const wM = Number(d.rawWidth) / 1000
      const hM = Number(d.rawHeight) / 1000
      const areaM2 = Math.round(wM * hM * 100) / 100
      const totalPrice = Math.round(areaM2 * unitPrice * d.quantity)

      return {
        ...d,
        areaM2,
        unitPrice,
        totalPrice,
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

    const wM = Number(door.rawWidth) / 1000
    const hM = Number(door.rawHeight) / 1000
    const areaM2 = Math.round(wM * hM * 100) / 100
    const unitPrice = Number(door.project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
    const totalPrice = Math.round(areaM2 * unitPrice * door.quantity)

    return {
      ...door,
      costEstimation: {
        system: door.system,
        areaM2PerDoor: areaM2,
        quantity: door.quantity,
        unitPricePerM2: unitPrice,
        totalDoorPrice: totalPrice,
      },
    }
  }

  /**
   * Cập nhật số đo cửa
   */
  async update(id: string, dto: UpdateDoorDto, userId: string) {
    const door = await this.prisma.door.findUnique({
      where: { id },
      include: { project: true },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy bộ cửa')
    }

    if (door.project.status !== ProjectStatus.SURVEYING && door.project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Công trình đã chốt sản xuất, không được phép chỉnh sửa số đo cửa!')
    }

    const updatedWidth = dto.rawWidth ?? Number(door.rawWidth)
    const updatedHeight = dto.rawHeight ?? Number(door.rawHeight)
    const updatedType = dto.doorType ?? door.doorType
    const updatedQty = dto.quantity ?? door.quantity
    const updatedDirection = dto.openingDirection ?? door.openingDirection

    const system = door.system
    const unitPrice = Number(door.project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65

    let customDeductions: any = undefined
    if (system === AluminumSystem.OTHER_SYSTEM && door.project.customConfig) {
      const cfg = door.project.customConfig as any
      if (updatedType === DoorType.CASEMENT_DOOR && cfg.doorDeduction) {
        customDeductions = {
          doorWidthDeduction: cfg.doorDeduction.doorWidthDeduction,
          doorHeightDeduction: cfg.doorDeduction.doorHeightDeduction,
          glassWidthDeduction: cfg.doorDeduction.glassDeduction,
          glassHeightDeduction: cfg.doorDeduction.glassDeduction,
        }
      } else if (updatedType === DoorType.CASEMENT_WINDOW && cfg.windowDeduction) {
        customDeductions = {
          doorWidthDeduction: cfg.windowDeduction.doorWidthDeduction,
          doorHeightDeduction: cfg.windowDeduction.doorHeightDeduction,
          glassWidthDeduction: cfg.windowDeduction.glassDeduction,
          glassHeightDeduction: cfg.windowDeduction.glassDeduction,
        }
      } else if (updatedType === DoorType.FIXED_WINDOW && cfg.fixDeduction) {
        customDeductions = {
          glassWidthDeduction: cfg.fixDeduction.glassDeduction,
          glassHeightDeduction: cfg.fixDeduction.glassDeduction,
        }
      }
    }

    const calc = DoorCalculationEngine.calculate(
      updatedType,
      system,
      updatedWidth,
      updatedHeight,
      dto.numPanels || 1,
      customDeductions,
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

    const updatedDoor = await this.prisma.$transaction(async (tx) => {
      await tx.doorCutItem.deleteMany({ where: { doorId: id } })

      const result = await tx.door.update({
        where: { id },
        data: {
          ...(dto.code && { code: dto.code }),
          doorType: updatedType,
          openingDirection: updatedDirection,
          rawWidth: new Decimal(updatedWidth),
          rawHeight: new Decimal(updatedHeight),
          quantity: updatedQty,
          ...(dto.wallNotes !== undefined && { wallNotes: dto.wallNotes }),
          glassWidthTheory: new Decimal(calc.glassWidthTheory),
          glassHeightTheory: new Decimal(calc.glassHeightTheory),
          doorCutItems: {
            create: calc.cutItems.map((item) => ({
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
        select: { rawWidth: true, rawHeight: true, quantity: true },
      })

      let totalProjectArea = 0
      for (const d of allDoors) {
        const wM = Number(d.rawWidth) / 1000
        const hM = Number(d.rawHeight) / 1000
        const aM2 = Math.round(wM * hM * 100) / 100
        totalProjectArea += aM2 * d.quantity
      }

      totalProjectArea = Math.round(totalProjectArea * 100) / 100
      const totalQuotedPrice = Math.round(totalProjectArea * unitPrice)

      await tx.project.update({
        where: { id: door.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
        },
      })

      return result
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'UPDATE_DOOR_SPEC_AND_PRICE',
        targetEntity: 'Door',
        targetId: id,
        metaData: { ...dto },
      },
    })

    return updatedDoor
  }

  /**
   * Chốt chặn lọt lòng kính thực tế
   */
  async verifyGlass(id: string, dto: VerifyGlassDto, userId: string) {
    const door = await this.prisma.door.findUnique({
      where: { id },
      include: { project: true },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy bộ cửa')
    }

    const diffW = Math.abs(dto.glassActualW - Number(door.glassWidthTheory))
    const diffH = Math.abs(dto.glassActualH - Number(door.glassHeightTheory))
    let warning: string | undefined

    if (diffW > 5 || diffH > 5) {
      warning = `Cảnh báo: Kích thước đo thực tế lệch W=${diffW}mm, H=${diffH}mm so với lý thuyết (Nguy cơ ép khung bị lệch)!`
    }

    const updated = await this.prisma.door.update({
      where: { id },
      data: {
        glassActualW: new Decimal(dto.glassActualW),
        glassActualH: new Decimal(dto.glassActualH),
        isGlassVerified: true,
        glassVerifiedAt: new Date(),
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'VERIFY_GLASS_MEASUREMENT',
        targetEntity: 'Door',
        targetId: id,
        metaData: {
          theory: `${door.glassWidthTheory} x ${door.glassHeightTheory}`,
          actual: `${dto.glassActualW} x ${dto.glassActualH}`,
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
        select: { rawWidth: true, rawHeight: true, quantity: true },
      })

      let totalProjectArea = 0
      for (const d of remainingDoors) {
        const wM = Number(d.rawWidth) / 1000
        const hM = Number(d.rawHeight) / 1000
        const aM2 = Math.round(wM * hM * 100) / 100
        totalProjectArea += aM2 * d.quantity
      }

      totalProjectArea = Math.round(totalProjectArea * 100) / 100
      const totalQuotedPrice = Math.round(totalProjectArea * unitPrice)

      await tx.project.update({
        where: { id: door.projectId },
        data: {
          totalAreaM2: new Decimal(totalProjectArea),
          totalQuoted: new Decimal(totalQuotedPrice),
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
      const componentTypes = Array.isArray(rule.components)
        ? (rule.components as Array<{ doorType: string }>).map((c) => c.doorType)
        : []

      if (!componentTypes.includes(item.doorType)) {
        throw new BadRequestException(
          `Bộ cửa '${item.code}': Loại cửa '${item.doorType}' không tồn tại trong cấu trúc thành phần của biến thể '${rule.name}'!`,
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
  async getSurveyTaskDetail(projectId: string, surveyorId: string) {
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
                // doorType: true,
                ruleDescription: true,
                surveyorFormGuide: true,
                requiresMullionDimension: true,
                components: true, // <--- Bổ sung field này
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

    return {
      projectInfo: {
        id: project.id,
        code: project.code,
        name: project.name,
        clientName: project.clientName,
        clientPhone: project.clientPhone,
        clientAddress: project.clientAddress,
        status: project.status,
        system: project.system,
        systemName: project.customSystemName || 'Khung bao 65 Xingfa',
        glassType: project.glassType,
        assignedSurveyor: project.assignedTo,
      },
      summary: {
        totalDoors: project.doors.length,
        measuredDoors: project.doors.filter((d) => Number(d.rawWidth) > 0).length,
        unmeasuredDoors: project.doors.filter((d) => Number(d.rawWidth) === 0).length,
      },
      doorsToMeasure: project.doors.map((door) => ({
        doorId: door.id,
        code: door.code,
        doorType: door.doorType,
        quantity: door.quantity,
        isMeasured: Number(door.rawWidth) > 0,
        currentDimensions: {
          rawWidth: Number(door.rawWidth),
          rawHeight: Number(door.rawHeight),
        },
        wallNotes: door.wallNotes,
        measurementGuidance: door.variantRule
          ? {
              variantKey: door.variantRule.variantKey,
              variantName: door.variantRule.name,
              instructions: door.variantRule.ruleDescription,
              formGuide: door.variantRule.surveyorFormGuide,
              requiresMullionDimension: door.variantRule.requiresMullionDimension,
              components: door.variantRule.components ?? [], // <--- Trả mảng components về cho thợ
            }
          : null,
      })),
    }
  }
}
