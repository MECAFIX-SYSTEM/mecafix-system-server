/* eslint-disable @typescript-eslint/restrict-template-expressions */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateDoorDto } from './dto/create-door.dto'
import { UpdateDoorDto } from './dto/update-door.dto'
import { VerifyGlassDto } from './dto/verify-glass.dto'
import { DoorCalculationEngine } from './door-calculation.engine'
import { AluminumSystem, Prisma, ProjectStatus } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'

@Injectable()
export class DoorsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Tạo bộ cửa mới, tự động chạy Engine bóc tách phôi & kính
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

    // [RÀNG BUỘC KỸ THUẬT] Nếu chọn hệ nhôm khác ngoài XINGFA_55, bắt buộc phải truyền thông số trừ hèm
    if (dto.system !== AluminumSystem.XINGFA_55) {
      if (
        !dto.customDeductions ||
        dto.customDeductions.doorWidthDeduction === undefined ||
        dto.customDeductions.doorHeightDeduction === undefined ||
        dto.customDeductions.glassWidthDeduction === undefined
      ) {
        throw new BadRequestException(
          `Hệ nhôm '${dto.system}' không dùng khung bao 65 mặc định. Bạn bắt buộc phải truyền đầy đủ 'customDeductions' (doorWidthDeduction, doorHeightDeduction, glassWidthDeduction)!`,
        )
      }
    }

    // Kiểm tra trùng mã cửa trong cùng công trình
    const existingDoor = await this.prisma.door.findFirst({
      where: { projectId: dto.projectId, code: dto.code },
    })
    if (existingDoor) {
      throw new ConflictException(`Mã cửa '${dto.code}' đã tồn tại trong công trình này`)
    }

    // 1. Chạy Engine tính toán
    const calc = DoorCalculationEngine.calculate(
      dto.doorType,
      dto.system,
      dto.rawWidth,
      dto.rawHeight,
      dto.numPanels || 1,
      dto.customDeductions,
    )

    // 2. Tìm hoặc khởi tạo AluminumProfile
    let profile = await this.prisma.aluminumProfile.findFirst({
      where: { system: dto.system },
    })

    if (!profile) {
      profile = await this.prisma.aluminumProfile.create({
        data: {
          code: dto.system === AluminumSystem.XINGFA_55 ? 'KB-65-XINGFA55' : `SYSTEM-${dto.system}`,
          name: dto.system === AluminumSystem.XINGFA_55 ? 'Khung bao 65 Xingfa 55' : `Hệ nhôm ${dto.system}`,
          system: dto.system,
          standardLengthMm: new Decimal(6000),
          weightPerMeter: new Decimal(1.25),
          costPricePerMeter: new Decimal(150000),
          deductionRules: dto.customDeductions ? (dto.customDeductions as any) : { base: 'KhungBao65' },
        },
      })
    }

    // 3. Tạo Door + DoorCutItem + Cập nhật m²
    const door = await this.prisma.$transaction(async (tx) => {
      const newDoor = await tx.door.create({
        data: {
          projectId: dto.projectId,
          code: dto.code,
          doorType: dto.doorType,
          system: dto.system,
          rawWidth: new Decimal(dto.rawWidth),
          rawHeight: new Decimal(dto.rawHeight),
          quantity: dto.quantity || 1,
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
              quantity: item.quantity * (dto.quantity || 1),
            })),
          },
        },
        include: {
          doorCutItems: true,
        },
      })

      const allDoors = await tx.door.findMany({
        where: { projectId: dto.projectId },
        select: { rawWidth: true, rawHeight: true, quantity: true },
      })

      const totalArea = allDoors.reduce((acc, curr) => {
        const areaPerDoor = (Number(curr.rawWidth) * Number(curr.rawHeight)) / 1000000
        return acc + areaPerDoor * curr.quantity
      }, 0)

      await tx.project.update({
        where: { id: dto.projectId },
        data: {
          totalAreaM2: new Decimal(Math.round(totalArea * 100) / 100),
        },
      })

      return newDoor
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'CREATE_DOOR_SPEC',
        targetEntity: 'Door',
        targetId: door.id,
        metaData: {
          code: door.code,
          projectId: dto.projectId,
          system: dto.system,
          isDefaultKhungBao65: dto.system === AluminumSystem.XINGFA_55,
          rawWidth: dto.rawWidth,
          rawHeight: dto.rawHeight,
          glassTheory: `${calc.glassWidthTheory} x ${calc.glassHeightTheory}`,
        },
      },
    })

    return door
  }

  /**
   * Lấy danh sách toàn bộ các bộ cửa của 1 công trình
   */
  async findByProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    return this.prisma.door.findMany({
      where: { projectId },
      include: {
        doorCutItems: true,
      },
      orderBy: { code: 'asc' },
    })
  }

  /**
   * Xem chi tiết 1 bộ cửa kèm bảng phôi cắt nhôm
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
          },
        },
      },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy thông tin bộ cửa')
    }

    return door
  }

  /**
   * Chỉnh sửa kích thước hoặc quy cách bộ cửa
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

    if (updatedSystem !== AluminumSystem.XINGFA_55) {
      if (!dto.customDeductions && (!door.system || door.system === AluminumSystem.XINGFA_55)) {
        throw new BadRequestException(
          `Khi chuyển sang hệ nhôm '${updatedSystem}', bắt buộc phải truyền 'customDeductions'!`,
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

    let profile = await this.prisma.aluminumProfile.findFirst({
      where: { system: updatedSystem },
    })

    if (!profile) {
      profile = await this.prisma.aluminumProfile.create({
        data: {
          code: updatedSystem === AluminumSystem.XINGFA_55 ? 'KB-65-XINGFA55' : `SYSTEM-${updatedSystem}`,
          name: updatedSystem === AluminumSystem.XINGFA_55 ? 'Khung bao 65 Xingfa 55' : `Hệ nhôm ${updatedSystem}`,
          system: updatedSystem,
          standardLengthMm: new Decimal(6000),
          weightPerMeter: new Decimal(1.25),
          costPricePerMeter: new Decimal(150000),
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

      const allDoors = await tx.door.findMany({
        where: { projectId: door.projectId },
        select: { rawWidth: true, rawHeight: true, quantity: true },
      })

      const totalArea = allDoors.reduce((acc, curr) => {
        const areaPerDoor = (Number(curr.rawWidth) * Number(curr.rawHeight)) / 1000000
        return acc + areaPerDoor * curr.quantity
      }, 0)

      await tx.project.update({
        where: { id: door.projectId },
        data: { totalAreaM2: new Decimal(Math.round(totalArea * 100) / 100) },
      })

      return result
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'UPDATE_DOOR_SPEC',
        targetEntity: 'Door',
        targetId: id,
        metaData: { ...dto } as Prisma.InputJsonValue,
      },
    })

    return updatedDoor
  }

  /**
   * [Khóa an toàn Luồng 2] Thợ xưởng ráp khung xong, đo thực tế và chốt kính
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
   * Xóa bộ cửa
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
        select: { rawWidth: true, rawHeight: true, quantity: true },
      })

      const totalArea = remainingDoors.reduce((acc, curr) => {
        const areaPerDoor = (Number(curr.rawWidth) * Number(curr.rawHeight)) / 1000000
        return acc + areaPerDoor * curr.quantity
      }, 0)

      await tx.project.update({
        where: { id: door.projectId },
        data: { totalAreaM2: new Decimal(Math.round(totalArea * 100) / 100) },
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
