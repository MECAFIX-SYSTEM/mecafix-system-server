/* eslint-disable @typescript-eslint/restrict-template-expressions */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateDoorDto } from './dto/create-door.dto'
import { UpdateDoorDto } from './dto/update-door.dto'
import { VerifyGlassDto } from './dto/verify-glass.dto'
import { DoorCalculationEngine } from './door-calculation.engine'
import { AluminumSystem, Prisma, ProjectStatus } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'

export const DEFAULT_UNIT_PRICE_XINGFA_65 = 2500000 // 2.500.000 VNĐ / m2

@Injectable()
export class DoorsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Tạo bộ cửa mới:
   * - XINGFA_65: Dùng công thức Khung Bao 65 mặc định & giá 2.500.000 đ/m2
   * - XINGFA_100: Bắt buộc truyền hèm (customDeductions) và giá tiền (customUnitPrice)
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

    // [VALIDATION XINGFA_100] Bắt buộc hèm và giá tiền
    if (dto.system === AluminumSystem.XINGFA_100) {
      if (
        !dto.customDeductions ||
        dto.customDeductions.doorWidthDeduction === undefined ||
        dto.customDeductions.doorHeightDeduction === undefined ||
        dto.customDeductions.glassWidthDeduction === undefined
      ) {
        throw new BadRequestException(
          'Hệ nhôm XINGFA_100 bắt buộc phải truyền đầy đủ thông số trừ hèm (doorWidthDeduction, doorHeightDeduction, glassWidthDeduction)!',
        )
      }

      if (!dto.customUnitPrice || dto.customUnitPrice <= 0) {
        throw new BadRequestException('Hệ nhôm XINGFA_100 bắt buộc phải truyền đơn giá theo m2 (customUnitPrice)!')
      }
    }

    // Kiểm tra trùng mã cửa trong công trình
    const existingDoor = await this.prisma.door.findFirst({
      where: { projectId: dto.projectId, code: dto.code },
    })
    if (existingDoor) {
      throw new ConflictException(`Mã cửa '${dto.code}' đã tồn tại trong công trình này`)
    }

    // 1. Chạy Engine tính toán kích thước phôi và kính
    const calc = DoorCalculationEngine.calculate(
      dto.doorType,
      dto.system,
      dto.rawWidth,
      dto.rawHeight,
      dto.numPanels || 1,
      dto.customDeductions,
    )

    // 2. Xác định đơn giá & diện tích
    const effectiveUnitPrice =
      dto.system === AluminumSystem.XINGFA_100
        ? dto.customUnitPrice!
        : dto.customUnitPrice || DEFAULT_UNIT_PRICE_XINGFA_65

    const qty = dto.quantity || 1
    const widthMeter = dto.rawWidth / 1000
    const heightMeter = dto.rawHeight / 1000
    const areaM2Single = Math.round(widthMeter * heightMeter * 100) / 100
    const singleDoorPrice = Math.round(areaM2Single * effectiveUnitPrice)
    const totalDoorPrice = singleDoorPrice * qty

    // 3. Tìm hoặc khởi tạo AluminumProfile
    let profile = await this.prisma.aluminumProfile.findFirst({
      where: { system: dto.system },
    })

    if (!profile) {
      profile = await this.prisma.aluminumProfile.create({
        data: {
          code: dto.system === AluminumSystem.XINGFA_65 ? 'KB-65-XINGFA' : 'HE-100-XINGFA',
          name: dto.system === AluminumSystem.XINGFA_65 ? 'Khung bao 65 Xingfa' : 'Hệ nhôm Xingfa 100',
          system: dto.system,
          standardLengthMm: new Decimal(6000),
          weightPerMeter: new Decimal(dto.system === AluminumSystem.XINGFA_65 ? 1.25 : 1.65),
          costPricePerMeter: new Decimal(effectiveUnitPrice),
          deductionRules: dto.customDeductions ? (dto.customDeductions as any) : { base: 'KhungBao65' },
        },
      })
    }

    // 4. Transaction: Tạo Door + DoorCutItem + Cập nhật Project
    const door = await this.prisma.$transaction(async (tx) => {
      const newDoor = await tx.door.create({
        data: {
          projectId: dto.projectId,
          code: dto.code,
          doorType: dto.doorType,
          openingDirection: dto.openingDirection,
          system: dto.system,
          rawWidth: new Decimal(dto.rawWidth),
          rawHeight: new Decimal(dto.rawHeight),
          quantity: qty,
          wallNotes: dto.wallNotes,
          glassType: dto.glassType,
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

      // Lấy toàn bộ cửa để cập nhật tổng diện tích và tổng tiền
      const allDoors = await tx.door.findMany({
        where: { projectId: dto.projectId },
        select: { rawWidth: true, rawHeight: true, quantity: true, system: true },
      })

      let totalProjectArea = 0
      let totalQuotedPrice = 0

      for (const d of allDoors) {
        const wM = Number(d.rawWidth) / 1000
        const hM = Number(d.rawHeight) / 1000
        const aM2 = Math.round(wM * hM * 100) / 100
        totalProjectArea += aM2 * d.quantity

        // Nếu là cửa đang tạo thì dùng effectiveUnitPrice, cửa khác tính theo quy tắc hệ
        const unitPriceForD = d.system === AluminumSystem.XINGFA_100 ? effectiveUnitPrice : DEFAULT_UNIT_PRICE_XINGFA_65

        totalQuotedPrice += Math.round(aM2 * unitPriceForD * d.quantity)
      }

      totalProjectArea = Math.round(totalProjectArea * 100) / 100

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

    // 5. Ghi AuditLog
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'CREATE_DOOR_SPEC_AND_PRICE',
        targetEntity: 'Door',
        targetId: door.id,
        metaData: {
          code: door.code,
          projectId: dto.projectId,
          system: dto.system,
          openingDirection: dto.openingDirection,
          areaM2: areaM2Single,
          unitPrice: effectiveUnitPrice,
          totalPrice: totalDoorPrice,
          glassTheory: `${calc.glassWidthTheory} x ${calc.glassHeightTheory}`,
        },
      },
    })

    return {
      message: 'Bóc tách kỹ thuật và tính giá thành công',
      door,
      costEstimation: {
        system: dto.system,
        rawDimensionsMm: `${dto.rawWidth} x ${dto.rawHeight}`,
        dimensionsMeter: `${widthMeter}m x ${heightMeter}m`,
        areaM2PerDoor: areaM2Single,
        quantity: qty,
        unitPricePerM2: effectiveUnitPrice,
        totalDoorPrice: totalDoorPrice,
      },
    }
  }

  /**
   * Lấy danh sách toàn bộ các bộ cửa của công trình kèm chiết tính giá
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

    return doors.map((d) => {
      const wM = Number(d.rawWidth) / 1000
      const hM = Number(d.rawHeight) / 1000
      const areaM2 = Math.round(wM * hM * 100) / 100
      const unitPrice = d.system === AluminumSystem.XINGFA_65 ? DEFAULT_UNIT_PRICE_XINGFA_65 : 3000000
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
    const unitPrice = door.system === AluminumSystem.XINGFA_65 ? DEFAULT_UNIT_PRICE_XINGFA_65 : 3000000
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
   * Cập nhật số đo cửa và tự động tính lại giá tiền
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
    const updatedSystem = dto.system ?? door.system
    const updatedQty = dto.quantity ?? door.quantity
    const updatedDirection = dto.openingDirection ?? door.openingDirection

    if (updatedSystem === AluminumSystem.XINGFA_100) {
      if (!dto.customDeductions && door.system !== AluminumSystem.XINGFA_100) {
        throw new BadRequestException(
          'Khi chuyển sang hệ nhôm XINGFA_100, bắt buộc phải truyền customDeductions và customUnitPrice!',
        )
      }
    }

    const calc = DoorCalculationEngine.calculate(
      updatedType,
      updatedSystem,
      updatedWidth,
      updatedHeight,
      dto.numPanels || 1,
      dto.customDeductions,
    )

    const effectiveUnitPrice =
      updatedSystem === AluminumSystem.XINGFA_100
        ? dto.customUnitPrice || 3000000
        : dto.customUnitPrice || DEFAULT_UNIT_PRICE_XINGFA_65

    let profile = await this.prisma.aluminumProfile.findFirst({
      where: { system: updatedSystem },
    })

    if (!profile) {
      profile = await this.prisma.aluminumProfile.create({
        data: {
          code: updatedSystem === AluminumSystem.XINGFA_65 ? 'KB-65-XINGFA' : 'HE-100-XINGFA',
          name: updatedSystem === AluminumSystem.XINGFA_65 ? 'Khung bao 65 Xingfa' : 'Hệ nhôm Xingfa 100',
          system: updatedSystem,
          standardLengthMm: new Decimal(6000),
          weightPerMeter: new Decimal(updatedSystem === AluminumSystem.XINGFA_65 ? 1.25 : 1.65),
          costPricePerMeter: new Decimal(effectiveUnitPrice),
          deductionRules: dto.customDeductions ? (dto.customDeductions as any) : { base: 'KhungBao65' },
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
          system: updatedSystem,
          rawWidth: new Decimal(updatedWidth),
          rawHeight: new Decimal(updatedHeight),
          quantity: updatedQty,
          ...(dto.wallNotes !== undefined && { wallNotes: dto.wallNotes }),
          ...(dto.glassType && { glassType: dto.glassType }),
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

      // Tính lại tổng diện tích và tổng tiền công trình
      const allDoors = await tx.door.findMany({
        where: { projectId: door.projectId },
        select: { rawWidth: true, rawHeight: true, quantity: true, system: true },
      })

      let totalProjectArea = 0
      let totalQuotedPrice = 0

      for (const d of allDoors) {
        const wM = Number(d.rawWidth) / 1000
        const hM = Number(d.rawHeight) / 1000
        const aM2 = Math.round(wM * hM * 100) / 100
        totalProjectArea += aM2 * d.quantity

        const unitPriceForD = d.system === AluminumSystem.XINGFA_100 ? effectiveUnitPrice : DEFAULT_UNIT_PRICE_XINGFA_65

        totalQuotedPrice += Math.round(aM2 * unitPriceForD * d.quantity)
      }

      totalProjectArea = Math.round(totalProjectArea * 100) / 100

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
        metaData: { ...dto } as Prisma.InputJsonValue,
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
   * Xóa bộ cửa (Tự động trừ lại diện tích & tiền công trình)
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

    await this.prisma.$transaction(async (tx) => {
      await tx.door.delete({ where: { id } })

      const remainingDoors = await tx.door.findMany({
        where: { projectId: door.projectId },
        select: { rawWidth: true, rawHeight: true, quantity: true, system: true },
      })

      let totalProjectArea = 0
      let totalQuotedPrice = 0

      for (const d of remainingDoors) {
        const wM = Number(d.rawWidth) / 1000
        const hM = Number(d.rawHeight) / 1000
        const aM2 = Math.round(wM * hM * 100) / 100
        totalProjectArea += aM2 * d.quantity

        const unitPriceForD = d.system === AluminumSystem.XINGFA_100 ? 3000000 : DEFAULT_UNIT_PRICE_XINGFA_65

        totalQuotedPrice += Math.round(aM2 * unitPriceForD * d.quantity)
      }

      totalProjectArea = Math.round(totalProjectArea * 100) / 100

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
}
