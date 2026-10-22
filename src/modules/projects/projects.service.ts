/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Inject,
  forwardRef,
} from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateProjectDto } from './dto/create-project.dto'
import { UpdateProjectDto } from './dto/update-project.dto'
import { AssignSurveyorDto } from './dto/assign-surveyor.dto'
import { UpdateProjectUnitPriceDto } from './dto/update-project-unit-price.dto'
import { AssignFabricatorDto } from './dto/assign-fabricator.dto'
import { AssignInstallersDto } from './dto/assign-installers.dto'
import { AluminumSystem, GlassOrderStatus, GlassType, ProjectStatus, QcStage, UserRole } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { SubmitWorkshopQcDto } from './dto/submit-workshop-qc.dto'
import { QcEvidenceCategory } from '../qc/dto/qc-evidence-category.enum'
import { QcEvidenceStorageService } from '../qc/qc-evidence-storage.service'
import {
  calculateDoorAreaM2,
  calculateProjectAreaM2,
  calculateProjectQuoted,
  DEFAULT_UNIT_PRICE_XINGFA_65,
  isSurveyDoorMeasured,
  isSurveyProjectComplete,
} from '../doors/door-measurement.utils'

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => QcEvidenceStorageService))
    private readonly evidenceStorage: QcEvidenceStorageService,
  ) {}

  async ensureProjectExists(id: string) {
    const project = await this.prisma.project.findUnique({ where: { id }, select: { id: true } })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }
  }

  async getQcEvidenceUploadProject(id: string, category: QcEvidenceCategory) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, status: true },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const requiredStatus =
      category === QcEvidenceCategory.CUTTING ? ProjectStatus.PRODUCTION_CONFIRMED : ProjectStatus.MANUFACTURING
    if (project.status !== requiredStatus) {
      throw new BadRequestException(`Chỉ được upload ảnh QC ${category} khi project ở trạng thái ${requiredStatus}.`)
    }
    return project
  }

  /**
   * [Luồng 1 - Bước 1] Khởi tạo hồ sơ công trình
   */
  async create(dto: CreateProjectDto, userId: string) {
    const existing = await this.prisma.project.findUnique({
      where: { code: dto.code },
    })

    if (existing) {
      throw new ConflictException(`Mã công trình '${dto.code}' đã tồn tại trong hệ thống`)
    }

    const project = await this.prisma.project.create({
      data: {
        code: dto.code,
        name: dto.name,
        clientName: dto.clientName,
        clientPhone: dto.clientPhone,
        clientAddress: dto.clientAddress,
        status: ProjectStatus.SURVEYING,
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'CREATE_PROJECT',
        targetEntity: 'Project',
        targetId: project.id,
        metaData: { code: project.code, name: project.name },
      },
    })

    return project
  }

  /**
   * Lấy danh sách công trình theo dõi tiến độ
   */
  async findAll(status?: ProjectStatus) {
    const projects = await this.prisma.project.findMany({
      where: status ? { status } : undefined,
      include: {
        doors: {
          select: {
            rawWidth: true,
            rawHeight: true,
            quantity: true,
            componentMeasurements: true,
            variantRule: {
              select: {
                requiresMullionDimension: true,
                components: true,
              },
            },
          },
        },
        _count: {
          select: { doors: true, tasks: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    return Promise.all(
      projects.map(async (project) => {
        const { doors, ...projectData } = project
        const totalAreaM2 = calculateProjectAreaM2(doors)
        const unitPricePerM2 = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
        const totalQuoted = calculateProjectQuoted(doors, unitPricePerM2)
        const status =
          project.status === ProjectStatus.SURVEYING && isSurveyProjectComplete(doors)
            ? ProjectStatus.QUOTED
            : project.status

        const needsQuoteSync = project.status === ProjectStatus.SURVEYING || project.status === ProjectStatus.QUOTED
        if (
          needsQuoteSync &&
          (status !== project.status ||
            Number(project.totalAreaM2) !== totalAreaM2 ||
            Number(project.totalQuoted) !== totalQuoted)
        ) {
          await this.prisma.project.update({
            where: { id: project.id },
            data: {
              status,
              totalAreaM2: new Decimal(totalAreaM2),
              totalQuoted: new Decimal(totalQuoted),
            },
          })
        }

        return {
          ...projectData,
          status,
          totalAreaM2,
          totalQuoted,
        }
      }),
    )
  }

  /**
   * [Thợ đo] Lấy danh sách công trình được chủ xưởng phân công trực tiếp
   */
  async findMyAssignedProjects(userId: string, userRole: UserRole) {
    const assignmentFilter =
      userRole === UserRole.SURVEYOR
        ? { assignedToId: userId }
        : userRole === UserRole.WORKSHOP_FABRICATOR
          ? { assignedFabricatorId: userId }
          : { assignedInstallers: { some: { id: userId } } }

    const projects = await this.prisma.project.findMany({
      where: assignmentFilter,
      include: {
        assignedTo: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            role: true,
          },
        },
        assignedFabricator: {
          select: { id: true, fullName: true, phone: true, role: true },
        },
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true, role: true },
          orderBy: { fullName: 'asc' },
        },
        doors: {
          select: {
            id: true,
            code: true,
            doorType: true,
            rawWidth: true,
            rawHeight: true,
            quantity: true,
            componentMeasurements: true,
            wallNotes: true,
            variantRule: {
              select: {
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
        _count: {
          select: { doors: true, tasks: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
    })

    return projects.map((project) => {
      const doors = project.doors.map((door) => {
        const isMeasured = isSurveyDoorMeasured(door)
        return {
          ...door,
          rawWidth: Number(door.rawWidth),
          rawHeight: Number(door.rawHeight),
          isMeasured,
          measurementStatus: isMeasured ? 'MEASURED' : 'PENDING',
        }
      })
      const measuredDoors = doors.filter((door) => door.isMeasured).length

      return {
        ...project,
        doors,
        totalAreaM2: calculateProjectAreaM2(doors),
        totalQuoted: calculateProjectQuoted(
          project.doors,
          Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65,
        ),
        surveyProgress: {
          totalDoors: doors.length,
          measuredDoors,
          unmeasuredDoors: doors.length - measuredDoors,
          canContinueSurvey: userRole === UserRole.SURVEYOR && project.status === ProjectStatus.SURVEYING,
          readyForTechnicalApproval:
            userRole === UserRole.SURVEYOR &&
            project.status === ProjectStatus.QUOTED &&
            doors.length > 0 &&
            measuredDoors === doors.length,
        },
      }
    })
  }

  /**
   * [CHỦ XƯỞNG] Xem trạng thái project, số đo và giá từng cửa, cùng tổng giá project
   */
  async findOne(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        clientName: true,
        clientPhone: true,
        clientAddress: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        totalAreaM2: true,
        totalQuoted: true,
        unitPricePerM2: true,
        assignedTo: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            role: true,
          },
        },
        assignedFabricator: {
          select: { id: true, fullName: true, phone: true, role: true },
        },
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true, role: true },
          orderBy: { fullName: 'asc' },
        },
        doors: {
          select: {
            id: true,
            code: true,
            doorType: true,
            rawWidth: true,
            rawHeight: true,
            glassWidthTheory: true,
            glassHeightTheory: true,
            quantity: true,
            componentMeasurements: true,
            variantRule: {
              select: {
                variantKey: true,
                name: true,
                ruleDescription: true,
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

    const unitPricePerM2 = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
    const surveyComplete = isSurveyProjectComplete(project.doors)
    const status = project.status === ProjectStatus.SURVEYING && surveyComplete ? ProjectStatus.QUOTED : project.status
    const totalAreaM2 = calculateProjectAreaM2(project.doors)
    const totalProjectPrice = calculateProjectQuoted(project.doors, unitPricePerM2)
    if (
      (project.status === ProjectStatus.SURVEYING || project.status === ProjectStatus.QUOTED) &&
      (status !== project.status ||
        Number(project.totalAreaM2) !== totalAreaM2 ||
        Number(project.totalQuoted) !== totalProjectPrice)
    ) {
      await this.prisma.project.update({
        where: { id: project.id },
        data: {
          status,
          totalAreaM2: new Decimal(totalAreaM2),
          totalQuoted: new Decimal(totalProjectPrice),
        },
      })
    }
    const doors = project.doors.map((door) => {
      const areaM2PerDoor = calculateDoorAreaM2(door)
      const storedMeasurements: unknown = door.componentMeasurements
      const componentMeasurements: unknown[] = Array.isArray(storedMeasurements)
        ? storedMeasurements.map((measurement: unknown) => measurement)
        : []
      const glassMeasurements =
        componentMeasurements.length > 0
          ? componentMeasurements.map((measurement) => {
              const item = measurement as {
                position?: string
                doorType?: string
                rawWidth?: number
                rawHeight?: number
                glassWidthTheory?: number
                glassHeightTheory?: number
              }
              return {
                position: item.position,
                doorType: item.doorType,
                rawWidthMm: item.rawWidth ?? 0,
                rawHeightMm: item.rawHeight ?? 0,
                glassWidthMm: item.glassWidthTheory ?? 0,
                glassHeightMm: item.glassHeightTheory ?? 0,
              }
            })
          : [
              {
                position: 'SINGLE',
                doorType: door.doorType,
                rawWidthMm: Number(door.rawWidth),
                rawHeightMm: Number(door.rawHeight),
                glassWidthMm: Number(door.glassWidthTheory),
                glassHeightMm: Number(door.glassHeightTheory),
              },
            ]

      return {
        id: door.id,
        code: door.code,
        doorType: door.doorType,
        rawWidthMm: Number(door.rawWidth),
        rawHeightMm: Number(door.rawHeight),
        glassMeasurements,
        totalDoorPrice: Math.round(areaM2PerDoor * unitPricePerM2 * door.quantity),
        variant: door.variantRule
          ? {
              variantKey: door.variantRule.variantKey,
              name: door.variantRule.name,
              ruleDescription: door.variantRule.ruleDescription,
              requiresMullionDimension: door.variantRule.requiresMullionDimension,
              components: door.variantRule.components,
            }
          : null,
      }
    })

    return {
      id: project.id,
      code: project.code,
      name: project.name,
      clientName: project.clientName,
      clientPhone: project.clientPhone,
      clientAddress: project.clientAddress,
      status,
      assignedSurveyor: project.assignedTo,
      assignedFabricator: project.assignedFabricator,
      assignedInstallers: project.assignedInstallers,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      doors,
      totalAreaM2,
      totalQuoted: totalProjectPrice,
      totalProjectPrice: doors.reduce((total, door) => total + door.totalDoorPrice, 0),
    }
  }

  /**
   * [CHỦ XƯỞNG] Giao việc cho thợ đo & Lưu cấu hình hệ nhôm, giá tiền cho công trình
   */
  async assignSurveyor(id: string, dto: AssignSurveyorDto, shopOwnerId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (project.status !== ProjectStatus.SURVEYING && project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Công trình đã duyệt sản xuất, không thể thay đổi thông tin phân công!')
    }

    // 1. Kiểm tra tài khoản thợ đo
    const surveyor = await this.prisma.user.findFirst({
      where: { id: dto.surveyorId, role: UserRole.SURVEYOR, isActive: true },
    })

    if (!surveyor) {
      throw new BadRequestException('Thợ đo không tồn tại hoặc tài khoản đang bị vô hiệu hóa')
    }

    // 2. Kiểm tra điều kiện theo system
    let finalSystemName: string | null = null
    let finalGlassType: GlassType = GlassType.TEMPERED_8MM
    let finalUnitPrice = 2500000
    let finalConfig: any = null

    if (dto.system === AluminumSystem.XINGFA_65) {
      // Trường hợp 1: XINGFA_65 chuẩn xưởng
      finalSystemName = 'Khung bao 65 Xingfa'
      finalGlassType = GlassType.TEMPERED_8MM
      finalUnitPrice = 2500000
      finalConfig = {
        base: 'KhungBao65',
        note: 'Công thức trừ hèm, kính 8 ly và đơn giá mặc định Khung Bao 65 chuẩn xưởng',
      }
    } else {
      // Trường hợp 2: OTHER_SYSTEM -> Bắt buộc kiểm tra đầy đủ các trường
      if (!dto.customSystemName || dto.customSystemName.trim() === '') {
        throw new BadRequestException(
          'Khi system là OTHER_SYSTEM, bắt buộc phải truyền tên loại nhôm (customSystemName)!',
        )
      }

      if (!dto.glassType) {
        throw new BadRequestException('Khi system là OTHER_SYSTEM, bắt buộc phải truyền loại kính (glassType)!')
      }

      if (!dto.unitPricePerM2 || dto.unitPricePerM2 <= 0) {
        throw new BadRequestException(
          'Khi system là OTHER_SYSTEM, bắt buộc phải truyền đơn giá theo m2 (unitPricePerM2)!',
        )
      }

      const formula = dto.customFormula
      const hasDoor = formula?.casementDoor && (formula.casementDoor.singlePanel || formula.casementDoor.doublePanel)
      const hasWindow =
        formula?.casementWindow && (formula.casementWindow.singlePanel || formula.casementWindow.doublePanel)
      const hasFix =
        formula?.fixedWindow && formula.fixedWindow.glassWidthDeduction && formula.fixedWindow.glassHeightDeduction

      if (!formula || (!hasDoor && !hasWindow && !hasFix)) {
        throw new BadRequestException(
          'Khi system là OTHER_SYSTEM, customFormula bắt buộc phải truyền ít nhất 1 loại công thức (casementDoor, casementWindow hoặc fixedWindow)!',
        )
      }

      finalSystemName = dto.customSystemName.trim()
      finalGlassType = dto.glassType
      finalUnitPrice = dto.unitPricePerM2
      finalConfig = dto.customFormula
    }

    // 3. Cập nhật hồ sơ công trình & include thông tin Thợ đo được giao
    const updatedProject = await this.prisma.project.update({
      where: { id },
      data: {
        assignedToId: surveyor.id,
        clientName: dto.clientName,
        clientPhone: dto.clientPhone,
        clientAddress: dto.clientAddress,
        system: dto.system,
        customSystemName: finalSystemName,
        glassType: finalGlassType,
        unitPricePerM2: new Decimal(finalUnitPrice),
        customConfig: finalConfig,
      },
      include: {
        assignedTo: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            role: true,
          },
        },
      },
    })

    // 4. Ghi Audit Log
    await this.prisma.auditLog.create({
      data: {
        userId: shopOwnerId,
        action: 'ASSIGN_SURVEYOR_WITH_SYSTEM_CONFIG',
        targetEntity: 'Project',
        targetId: id,
        metaData: {
          surveyorId: surveyor.id,
          surveyorName: surveyor.fullName,
          surveyorPhone: surveyor.phone,
          clientPhone: dto.clientPhone,
          clientAddress: dto.clientAddress,
          system: dto.system,
          systemName: finalSystemName,
          glassType: finalGlassType,
          unitPricePerM2: finalUnitPrice,
        },
      },
    })

    return {
      message: 'Phân công thợ đo và cấu hình hệ nhôm công trình thành công',
      project: updatedProject,
    }
  }

  /**
   * [CHỦ XƯỞNG] Giao một dự án cho một thợ cắt.
   */
  async assignFabricator(id: string, dto: AssignFabricatorDto, shopOwnerId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }

      if (project.status !== ProjectStatus.PRODUCTION_CONFIRMED) {
        throw new BadRequestException('Chỉ được giao thợ cắt khi dự án ở trạng thái PRODUCTION_CONFIRMED.')
      }

      const fabricator = await tx.user.findFirst({
        where: { id: dto.fabricatorId, role: UserRole.WORKSHOP_FABRICATOR, isActive: true },
        select: { id: true, fullName: true, phone: true, role: true },
      })

      if (!fabricator) {
        throw new BadRequestException('Thợ cắt không tồn tại, không hoạt động hoặc không có role WORKSHOP_FABRICATOR.')
      }

      const updatedProject = await tx.project.update({
        where: { id },
        data: { assignedFabricatorId: fabricator.id },
        select: {
          id: true,
          code: true,
          status: true,
          assignedFabricator: {
            select: { id: true, fullName: true, phone: true, role: true },
          },
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'ASSIGN_PROJECT_FABRICATOR',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            fabricatorId: fabricator.id,
            fabricatorName: fabricator.fullName,
          },
        },
      })

      return { message: 'Đã giao dự án cho thợ cắt', project: updatedProject }
    })
  }

  /**
   * [CHỦ XƯỞNG] Giao một dự án cho một nhóm thợ lắp.
   */
  async assignInstallers(id: string, dto: AssignInstallersDto, shopOwnerId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }

      if (project.status !== ProjectStatus.MANUFACTURING) {
        throw new BadRequestException('Chỉ được giao thợ lắp khi dự án ở trạng thái MANUFACTURING.')
      }

      const uniqueInstallerIds = [...new Set(dto.installerIds)]
      if (uniqueInstallerIds.length !== dto.installerIds.length) {
        throw new BadRequestException('Danh sách installerIds không được chứa ID trùng lặp.')
      }

      const installers = await tx.user.findMany({
        where: {
          id: { in: uniqueInstallerIds },
          role: UserRole.ON_SITE_INSTALLER,
          isActive: true,
        },
        select: { id: true, fullName: true, phone: true, role: true },
      })

      if (installers.length !== uniqueInstallerIds.length) {
        throw new BadRequestException(
          'Một hoặc nhiều thợ lắp không tồn tại, không hoạt động hoặc không có role ON_SITE_INSTALLER.',
        )
      }

      const updatedProject = await tx.project.update({
        where: { id },
        data: {
          assignedInstallers: {
            set: uniqueInstallerIds.map((installerId) => ({ id: installerId })),
          },
        },
        select: {
          id: true,
          code: true,
          status: true,
          assignedInstallers: {
            select: { id: true, fullName: true, phone: true, role: true },
            orderBy: { fullName: 'asc' },
          },
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'ASSIGN_PROJECT_INSTALLERS',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            installerIds: uniqueInstallerIds,
            installerNames: installers.map((installer) => installer.fullName),
          },
        },
      })

      return { message: 'Đã giao dự án cho nhóm thợ lắp', project: updatedProject }
    })
  }

  /**
   * [CHỦ XƯỞNG] Chốt đơn giá riêng cho dự án sau khi khảo sát hoàn tất.
   */
  async updateUnitPrice(id: string, dto: UpdateProjectUnitPriceDto, shopOwnerId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          unitPricePerM2: true,
          doors: {
            select: {
              rawWidth: true,
              rawHeight: true,
              componentMeasurements: true,
              quantity: true,
              variantRule: {
                select: {
                  requiresMullionDimension: true,
                  components: true,
                },
              },
            },
          },
        },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }

      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException(
          'Chỉ được điều chỉnh đơn giá sau khi toàn bộ bộ cửa đã khảo sát và dự án ở trạng thái QUOTED.',
        )
      }

      if (!isSurveyProjectComplete(project.doors)) {
        throw new BadRequestException('Không thể chốt đơn giá khi còn bộ cửa chưa nhập đủ số đo.')
      }

      const totalAreaM2 = calculateProjectAreaM2(project.doors)
      const totalQuoted = calculateProjectQuoted(project.doors, dto.unitPricePerM2)
      const oldUnitPricePerM2 = Number(project.unitPricePerM2)

      const updatedProject = await tx.project.update({
        where: { id },
        data: {
          unitPricePerM2: new Decimal(dto.unitPricePerM2),
          totalAreaM2: new Decimal(totalAreaM2),
          totalQuoted: new Decimal(totalQuoted),
        },
        select: {
          id: true,
          code: true,
          status: true,
          unitPricePerM2: true,
          totalAreaM2: true,
          totalQuoted: true,
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'UPDATE_PROJECT_UNIT_PRICE',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            oldUnitPricePerM2,
            newUnitPricePerM2: dto.unitPricePerM2,
            totalAreaM2,
            totalQuoted,
          },
        },
      })

      return {
        message: 'Đã cập nhật đơn giá và tính lại báo giá cho dự án',
        project: {
          ...updatedProject,
          unitPricePerM2: Number(updatedProject.unitPricePerM2),
          totalAreaM2: Number(updatedProject.totalAreaM2),
          totalQuoted: Number(updatedProject.totalQuoted),
        },
      }
    })
  }

  /**
   * QC kiểm tra kích thước các thanh nhôm sau khi thợ cắt hoàn tất.
   */
  async submitCuttingQc(id: string, dto: SubmitWorkshopQcDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(id, QcEvidenceCategory.CUTTING, dto.evidenceKeys ?? [])
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }
      if (project.status !== ProjectStatus.PRODUCTION_CONFIRMED) {
        throw new BadRequestException('Chỉ kiểm tra công đoạn cắt khi project ở trạng thái PRODUCTION_CONFIRMED.')
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId: id,
          inspectorId,
          stage: QcStage.CUTTING_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.failReason,
          checkItems: dto.checkItems,
          evidenceImages: dto.evidenceKeys ?? [],
        },
      })

      let projectStatus: ProjectStatus = project.status
      if (dto.isPassed) {
        const transition = await tx.project.updateMany({
          where: { id, status: ProjectStatus.PRODUCTION_CONFIRMED },
          data: { status: ProjectStatus.MANUFACTURING },
        })
        if (transition.count !== 1) {
          throw new BadRequestException('Trạng thái project đã thay đổi; hãy tải lại và gửi kết quả QC lần nữa.')
        }
        projectStatus = ProjectStatus.MANUFACTURING
      }

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: dto.isPassed ? 'QC_CUTTING_PASSED' : 'QC_CUTTING_REJECTED',
          targetEntity: 'QcTicket',
          targetId: ticket.id,
          metaData: { projectId: id, projectCode: project.code, projectStatus },
        },
      })

      return {
        message: dto.isPassed
          ? 'QC phần cắt đạt; project đã chuyển sang MANUFACTURING.'
          : 'QC phần cắt chưa đạt; đã ghi nhận lỗi và ảnh minh chứng, project vẫn ở PRODUCTION_CONFIRMED.',
        qcTicket: ticket,
        projectStatus,
      }
    })
  }

  /**
   * QC lưu kết quả kiểm tra khung sau khi thợ lắp hoàn thành.
   */
  async submitFrameQc(id: string, dto: SubmitWorkshopQcDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(id, QcEvidenceCategory.FRAME_INSTALLATION, dto.evidenceKeys ?? [])
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }
      if (project.status !== ProjectStatus.MANUFACTURING) {
        throw new BadRequestException('Chỉ kiểm tra khung sau lắp ráp khi project ở trạng thái MANUFACTURING.')
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId: id,
          inspectorId,
          stage: QcStage.FRAME_INSTALLATION_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.failReason,
          checkItems: dto.checkItems,
          evidenceImages: dto.evidenceKeys ?? [],
        },
      })

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: dto.isPassed ? 'QC_FRAME_INSTALLATION_PASSED' : 'QC_FRAME_INSTALLATION_REJECTED',
          targetEntity: 'QcTicket',
          targetId: ticket.id,
          metaData: { projectId: id, projectCode: project.code },
        },
      })

      return {
        message: dto.isPassed
          ? 'QC khung đạt; project đủ điều kiện xét READY_TO_SHIP sau khi kính được kiểm tra đạt.'
          : 'QC khung chưa đạt; đã ghi nhận lỗi và ảnh minh chứng, cần yêu cầu thợ lắp sửa lại.',
        qcTicket: ticket,
        projectStatus: project.status,
      }
    })
  }

  /**
   * QC kiểm tra kính theo từng bộ cửa; chỉ bộ đạt mới được chuyển sang DELIVERED.
   */
  // async submitGlassQc(id: string, dto: SubmitGlassQcDto, inspectorId: string) {
  //   const evidenceKeys = dto.doors.flatMap((door) => door.glasses.flatMap((glass) => glass.evidenceKeys ?? []))
  //   await this.evidenceStorage.assertEvidenceKeys(id, QcEvidenceCategory.GLASS, evidenceKeys)

  //   return this.prisma.$transaction(async (tx) => {
  //     const project = await tx.project.findUnique({
  //       where: { id },
  //       select: { id: true, code: true, status: true },
  //     })
  //     if (!project) {
  //       throw new NotFoundException('Không tìm thấy hồ sơ công trình')
  //     }
  //     if (project.status !== ProjectStatus.MANUFACTURING) {
  //       throw new BadRequestException('Chỉ được QC kính khi project đang ở trạng thái MANUFACTURING.')
  //     }

  //     const [glassOrder, projectDoors] = await Promise.all([
  //       tx.glassOrder.findUnique({
  //         where: { projectId: id },
  //         select: { id: true, status: true },
  //       }),
  //       tx.door.findMany({
  //         where: { projectId: id },
  //         select: { id: true, code: true, glassStatus: true },
  //         orderBy: { code: 'asc' },
  //       }),
  //     ])
  //     if (!glassOrder || glassOrder.status !== GlassOrderStatus.ORDERED) {
  //       throw new BadRequestException('Đơn kính của project chưa ở trạng thái ORDERED.')
  //     }

  //     const orderedDoors = projectDoors.filter((door) => door.glassStatus === GlassOrderStatus.ORDERED)
  //     const submittedDoorIds = dto.doors.map((door) => door.doorId)
  //     if (orderedDoors.length === 0) {
  //       throw new BadRequestException('Project không còn bộ cửa nào đang chờ QC kính.')
  //     }

  //     const orderedDoorIds = new Set(orderedDoors.map((door) => door.id))
  //     const invalidDoorIds = submittedDoorIds.filter((doorId) => !orderedDoorIds.has(doorId))
  //     if (invalidDoorIds.length > 0) {
  //       throw new BadRequestException(
  //         `Các bộ cửa sau không thuộc project hoặc không còn ở trạng thái ORDERED: ${invalidDoorIds.join(', ')}`,
  //       )
  //     }

  //     const expectedGlassItems = await tx.doorGlassItem.findMany({
  //       where: {
  //         projectId: id,
  //         doorId: { in: submittedDoorIds },
  //         quantity: { gt: 0 },
  //       },
  //       select: {
  //         id: true,
  //         doorId: true,
  //         glassLabel: true,
  //         componentPosition: true,
  //         glassType: true,
  //         widthMm: true,
  //         heightMm: true,
  //         quantity: true,
  //       },
  //     })
  //     const expectedItemsByDoor = new Map<string, typeof expectedGlassItems>()
  //     for (const item of expectedGlassItems) {
  //       const items = expectedItemsByDoor.get(item.doorId) ?? []
  //       items.push(item)
  //       expectedItemsByDoor.set(item.doorId, items)
  //     }

  //     const doorById = new Map(orderedDoors.map((door) => [door.id, door]))
  //     const qcTicketIds: string[] = []
  //     const doorResults: {
  //       doorId: string
  //       doorCode: string
  //       glassStatus: GlassOrderStatus
  //       isPassed: boolean
  //       qcTicketId: string
  //     }[] = []

  //     for (const submittedDoor of dto.doors) {
  //       const door = doorById.get(submittedDoor.doorId)
  //       if (!door) {
  //         throw new BadRequestException(`Bộ cửa ${submittedDoor.doorId} không thuộc danh sách đang chờ QC.`)
  //       }
  //       const expectedItems = expectedItemsByDoor.get(door.id) ?? []
  //       const submittedItemIds = submittedDoor.glasses.map((glass) => glass.glassItemId)
  //       if (
  //         expectedItems.length === 0 ||
  //         submittedItemIds.length !== expectedItems.length ||
  //         expectedItems.some((item) => !submittedItemIds.includes(item.id))
  //       ) {
  //         throw new BadRequestException(
  //           `Danh sách kính gửi lên của bộ cửa ${door.code} không khớp đầy đủ với danh sách kính đã đặt.`,
  //         )
  //       }

  //       const expectedItemById = new Map(expectedItems.map((item) => [item.id, item]))
  //       const checkItems: Prisma.InputJsonObject = {
  //         glasses: submittedDoor.glasses.map((glass): Prisma.InputJsonObject => {
  //           const expected = expectedItemById.get(glass.glassItemId)
  //           if (!expected) {
  //             throw new BadRequestException(`Tấm kính ${glass.glassItemId} không thuộc bộ cửa ${door.code}.`)
  //           }
  //           return {
  //             glassItemId: expected.id,
  //             glassLabel: expected.glassLabel,
  //             position: expected.componentPosition ?? 'SINGLE',
  //             glassType: expected.glassType,
  //             quantity: expected.quantity,
  //             expectedWidthMm: Number(expected.widthMm),
  //             expectedHeightMm: Number(expected.heightMm),
  //             actualWidthMm: glass.actualWidthMm,
  //             actualHeightMm: glass.actualHeightMm,
  //             isPassed: glass.isPassed,
  //             ...(glass.failReason !== undefined ? { failReason: glass.failReason } : {}),
  //             evidenceKeys: glass.evidenceKeys ?? [],
  //           }
  //         }),
  //       }
  //       const isDoorPassed = submittedDoor.glasses.every((glass) => glass.isPassed)
  //       const failReason = isDoorPassed
  //         ? null
  //         : submittedDoor.glasses
  //             .filter((glass) => !glass.isPassed)
  //             .map((glass) => {
  //               const expected = expectedItemById.get(glass.glassItemId)
  //               return `${expected?.glassLabel ?? glass.glassItemId}: ${glass.failReason}`
  //             })
  //             .join('; ')
  //       const doorEvidenceKeys = submittedDoor.glasses.flatMap((glass) => glass.evidenceKeys ?? [])
  //       const ticket = await tx.qcTicket.create({
  //         data: {
  //           projectId: id,
  //           doorId: door.id,
  //           inspectorId,
  //           stage: QcStage.GLASS_INSPECTION,
  //           isPassed: isDoorPassed,
  //           failReason,
  //           checkItems,
  //           evidenceImages: doorEvidenceKeys,
  //         },
  //       })
  //       qcTicketIds.push(ticket.id)

  //       let nextDoorStatus: GlassOrderStatus = GlassOrderStatus.ORDERED
  //       if (isDoorPassed) {
  //         const updateResult = await tx.door.updateMany({
  //           where: { id: door.id, projectId: id, glassStatus: GlassOrderStatus.ORDERED },
  //           data: { glassStatus: GlassOrderStatus.DELIVERED },
  //         })
  //         if (updateResult.count !== 1) {
  //           throw new BadRequestException(`Trạng thái kính của bộ cửa ${door.code} vừa thay đổi; hãy tải lại.`)
  //         }
  //         nextDoorStatus = GlassOrderStatus.DELIVERED
  //       }

  //       doorResults.push({
  //         doorId: door.id,
  //         doorCode: door.code,
  //         glassStatus: nextDoorStatus,
  //         isPassed: isDoorPassed,
  //         qcTicketId: ticket.id,
  //       })
  //     }

  //     const remainingOrderedDoors = projectDoors.filter((door) => {
  //       const result = doorResults.find((item) => item.doorId === door.id)
  //       return (result?.glassStatus ?? door.glassStatus) !== GlassOrderStatus.DELIVERED
  //     })
  //     const allDoorsDelivered = projectDoors.length > 0 && remainingOrderedDoors.length === 0
  //     const updatedGlassOrder = allDoorsDelivered
  //       ? await tx.glassOrder.update({
  //           where: { id: glassOrder.id, status: GlassOrderStatus.ORDERED },
  //           data: { status: GlassOrderStatus.DELIVERED },
  //         })
  //       : glassOrder

  //     await tx.auditLog.create({
  //       data: {
  //         userId: inspectorId,
  //         action: allDoorsDelivered ? 'QC_ALL_PROJECT_GLASS_ACCEPTED' : 'QC_PROJECT_GLASS_INSPECTED',
  //         targetEntity: 'Project',
  //         targetId: id,
  //         metaData: {
  //           projectCode: project.code,
  //           glassOrderId: glassOrder.id,
  //           glassOrderStatus: updatedGlassOrder.status,
  //           doors: doorResults,
  //         },
  //       },
  //     })

  //     return {
  //       message: allDoorsDelivered
  //         ? 'Tất cả bộ cửa đã được QC kính đạt; trạng thái kính từng bộ và đơn kính đã chuyển sang DELIVERED.'
  //         : 'Đã ghi nhận QC theo từng bộ cửa; bộ đạt chuyển DELIVERED, bộ chưa đạt vẫn ORDERED kèm minh chứng để chủ xưởng xử lý.',
  //       doors: doorResults,
  //       glassOrder: updatedGlassOrder,
  //       qcTicketIds,
  //     }
  //   })
  // }

  /**
   * Chuyển project sang READY_TO_SHIP sau khi QC khung và toàn bộ kính đều đạt.
   */
  async markReadyToShip(id: string, inspectorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })
      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }
      if (project.status !== ProjectStatus.MANUFACTURING) {
        throw new BadRequestException('Chỉ chuyển READY_TO_SHIP khi project đang ở trạng thái MANUFACTURING.')
      }

      const [frameInspection, undeliveredDoorCount, glassOrder] = await Promise.all([
        tx.qcTicket.findFirst({
          where: { projectId: id, stage: QcStage.FRAME_INSTALLATION_INSPECTION },
          orderBy: { createdAt: 'desc' },
          select: { isPassed: true },
        }),
        tx.door.count({
          where: { projectId: id, glassStatus: { not: GlassOrderStatus.DELIVERED } },
        }),
        tx.glassOrder.findUnique({
          where: { projectId: id },
          select: { status: true },
        }),
      ])

      if (!frameInspection?.isPassed) {
        throw new BadRequestException('Khung chưa có kết quả QC gần nhất là đạt; cần kiểm tra/sửa lại trước.')
      }
      if (undeliveredDoorCount > 0) {
        throw new BadRequestException('Còn bộ cửa có kính chưa được QC đạt và chuyển sang DELIVERED.')
      }
      if (!glassOrder || glassOrder.status !== GlassOrderStatus.DELIVERED) {
        throw new BadRequestException('Đơn kính chưa được QC đạt và chuyển sang DELIVERED.')
      }

      const transition = await tx.project.updateMany({
        where: { id, status: ProjectStatus.MANUFACTURING },
        data: { status: ProjectStatus.READY_TO_SHIP },
      })
      if (transition.count !== 1) {
        throw new BadRequestException('Trạng thái project đã thay đổi; hãy tải lại trước khi thử lại.')
      }

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: 'QC_PROJECT_READY_TO_SHIP',
          targetEntity: 'Project',
          targetId: id,
          metaData: { projectCode: project.code, status: ProjectStatus.READY_TO_SHIP },
        },
      })

      return {
        message: 'QC khung và kính đều đạt; project đã chuyển sang READY_TO_SHIP.',
        project: { id, code: project.code, status: ProjectStatus.READY_TO_SHIP },
      }
    })
  }

  async getProductionQcHistory(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, code: true, status: true },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const [qcTickets, glassOrder] = await Promise.all([
      this.prisma.qcTicket.findMany({
        where: {
          projectId: id,
          stage: {
            in: [QcStage.CUTTING_INSPECTION, QcStage.FRAME_INSTALLATION_INSPECTION, QcStage.GLASS_INSPECTION],
          },
        },
        include: {
          inspector: { select: { id: true, fullName: true, phone: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.glassOrder.findUnique({
        where: { projectId: id },
        select: { id: true, status: true, updatedAt: true },
      }),
    ])

    return { project, glassOrder, qcTickets }
  }

  /**
   * Chuyển trạng thái dự án (Có State Machine Validation & Chốt chặn QC)
   */
  async updateStatus(id: string, nextStatus: ProjectStatus, userRole: UserRole, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { qcTickets: true },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    // 1. Ma trận chuyển trạng thái hợp lệ theo enum ProjectStatus
    const VALID_TRANSITIONS: Partial<Record<ProjectStatus, ProjectStatus[]>> = {
      [ProjectStatus.SURVEYING]: [],
      [ProjectStatus.QUOTED]: [],
      [ProjectStatus.PRODUCTION_CONFIRMED]: [ProjectStatus.MANUFACTURING],
      [ProjectStatus.MANUFACTURING]: [ProjectStatus.READY_TO_SHIP],
      [ProjectStatus.READY_TO_SHIP]: [ProjectStatus.INSTALLING],
      [ProjectStatus.INSTALLING]: [ProjectStatus.QC_PASSED],
      [ProjectStatus.QC_PASSED]: [ProjectStatus.HANDED_OVER],
      [ProjectStatus.HANDED_OVER]: [ProjectStatus.SETTLED],
    }

    const allowedStatuses = VALID_TRANSITIONS[project.status] || []
    if (!allowedStatuses.includes(nextStatus)) {
      throw new BadRequestException(
        `Không thể chuyển từ trạng thái '${project.status}' sang '${nextStatus}'. Sai luồng quy trình!`,
      )
    }

    if (nextStatus === ProjectStatus.MANUFACTURING) {
      const latestCuttingInspection = await this.prisma.qcTicket.findFirst({
        where: { projectId: id, stage: QcStage.CUTTING_INSPECTION },
        orderBy: { createdAt: 'desc' },
        select: { isPassed: true },
      })
      if (!latestCuttingInspection?.isPassed) {
        throw new BadRequestException('QC cắt chưa có kết quả kiểm tra gần nhất là đạt.')
      }
    }

    if (nextStatus === ProjectStatus.READY_TO_SHIP) {
      const [latestFrameInspection, undeliveredDoorCount, glassOrder] = await Promise.all([
        this.prisma.qcTicket.findFirst({
          where: { projectId: id, stage: QcStage.FRAME_INSTALLATION_INSPECTION },
          orderBy: { createdAt: 'desc' },
          select: { isPassed: true },
        }),
        this.prisma.door.count({
          where: { projectId: id, glassStatus: { not: GlassOrderStatus.DELIVERED } },
        }),
        this.prisma.glassOrder.findUnique({
          where: { projectId: id },
          select: { status: true },
        }),
      ])
      if (!latestFrameInspection?.isPassed) {
        throw new BadRequestException('QC khung chưa có kết quả kiểm tra gần nhất là đạt.')
      }
      if (undeliveredDoorCount > 0) {
        throw new BadRequestException('Còn bộ cửa có kính chưa được QC đạt và chuyển sang DELIVERED.')
      }
      if (!glassOrder || glassOrder.status !== GlassOrderStatus.DELIVERED) {
        throw new BadRequestException('Đơn kính chưa được QC đạt và chuyển sang DELIVERED.')
      }
    }

    // 3. Chốt chặn QC Hiện trường: Phải có biên bản QC hiện trường ĐẠT trước khi chuyển sang QC_PASSED
    if (nextStatus === ProjectStatus.QC_PASSED) {
      const hasSiteQcPassed = project.qcTickets.some(
        (ticket) => ticket.stage === 'ON_SITE_INSPECTION' && ticket.isPassed === true,
      )
      if (!hasSiteQcPassed) {
        throw new BadRequestException('Công trình chưa được QC hiện trường nghiệm thu đạt chuẩn kỹ thuật lắp đặt!')
      }
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: { status: nextStatus },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: `TRANSITION_TO_${nextStatus}`,
        targetEntity: 'Project',
        targetId: id,
      },
    })

    return updated
  }

  /**
   * Cập nhật thông tin công trình
   */
  async update(id: string, dto: UpdateProjectDto, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (dto.code && dto.code !== project.code) {
      const existing = await this.prisma.project.findUnique({
        where: { code: dto.code },
      })
      if (existing) {
        throw new ConflictException(`Mã công trình '${dto.code}' đã được sử dụng`)
      }
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.code && { code: dto.code }),
        ...(dto.name && { name: dto.name }),
        ...(dto.clientName && { clientName: dto.clientName }),
        ...(dto.clientPhone && { clientPhone: dto.clientPhone }),
        ...(dto.clientAddress && { clientAddress: dto.clientAddress }),
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'UPDATE_PROJECT',
        targetEntity: 'Project',
        targetId: id,
        metaData: { ...dto },
      },
    })

    return updated
  }

  /**
   * [Chủ xưởng] Xóa hồ sơ công trình
   */
  async remove(id: string, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { doors: true },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (project.status !== ProjectStatus.SURVEYING) {
      throw new BadRequestException('Công trình đã qua bước khảo sát / đã duyệt sản xuất. Không được phép xóa hồ sơ!')
    }

    await this.prisma.project.delete({
      where: { id },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'DELETE_PROJECT',
        targetEntity: 'Project',
        targetId: id,
        metaData: { code: project.code, name: project.name },
      },
    })

    return { message: `Đã xóa thành công hồ sơ công trình ${project.code}` }
  }

  /**
   * Lấy danh sách thợ đo (SURVEYOR) khả dụng để chủ xưởng phân công
   */
  async findAvailableSurveyors() {
    return this.prisma.user.findMany({
      where: {
        role: UserRole.SURVEYOR,
        isActive: true,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        isActive: true,
      },
      orderBy: { fullName: 'asc' },
    })
  }

  /**
   * Chủ xưởng xem tình trạng phân công của các thợ cắt đang hoạt động.
   */
  async findAvailableFabricators() {
    const fabricators = await this.prisma.user.findMany({
      where: {
        role: UserRole.WORKSHOP_FABRICATOR,
        isActive: true,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        fabricationProjects: {
          where: { status: ProjectStatus.PRODUCTION_CONFIRMED },
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            clientName: true,
          },
          orderBy: { updatedAt: 'desc' },
        },
      },
      orderBy: { fullName: 'asc' },
    })

    return fabricators.map(({ fabricationProjects, ...fabricator }) => ({
      ...fabricator,
      isAvailable: fabricationProjects.length === 0,
      activeProjects: fabricationProjects,
    }))
  }

  /**
   * Chủ xưởng xem tình trạng phân công của các thợ lắp đang hoạt động.
   */
  async findAvailableInstallers() {
    const installers = await this.prisma.user.findMany({
      where: {
        role: UserRole.ON_SITE_INSTALLER,
        isActive: true,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        installationProjects: {
          where: { status: ProjectStatus.MANUFACTURING },
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            clientName: true,
          },
          orderBy: { updatedAt: 'desc' },
        },
      },
      orderBy: { fullName: 'asc' },
    })

    return installers.map(({ installationProjects, ...installer }) => ({
      ...installer,
      isAvailable: installationProjects.length === 0,
      activeProjects: installationProjects,
    }))
  }
}
