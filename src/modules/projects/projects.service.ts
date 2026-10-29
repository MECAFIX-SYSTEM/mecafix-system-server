/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Inject,
  forwardRef,
  Optional,
} from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateProjectDto } from './dto/create-project.dto'
import { UpdateProjectDto } from './dto/update-project.dto'
import { AssignSurveyorDto } from './dto/assign-surveyor.dto'
import { UpdateProjectUnitPriceDto } from './dto/update-project-unit-price.dto'
import { AssignFabricatorDto } from './dto/assign-fabricator.dto'
import { AssignInstallersDto } from './dto/assign-installers.dto'
import {
  AluminumSystem,
  GlassOrderStatus,
  GlassType,
  Prisma,
  ProjectStatus,
  QcItemStatus,
  QcStage,
  UserRole,
} from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { SubmitWorkshopQcDto } from './dto/submit-workshop-qc.dto'
import { SubmitGlassQcDto } from './dto/submit-glass-qc.dto'
import { QcEvidenceCategory } from '../qc/dto/qc-evidence-category.enum'
import { QcEvidenceStorageService } from '../qc/qc-evidence-storage.service'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationType } from '../notifications/schemas/notification.schema'
import {
  calculateDoorAreaM2,
  calculateProjectAreaM2,
  calculateProjectQuoted,
  DEFAULT_UNIT_PRICE_XINGFA_65,
  isSurveyDoorMeasured,
  isSurveyProjectComplete,
} from '../doors/door-measurement.utils'

/**
 * Giao thợ cắt được từ QUOTED (thợ cắt kiểm tra cây nhôm trong kho, nhập phần hỏng theo từng loại cây
 * trước khi chủ xưởng chốt) đến PRODUCTION_CONFIRMED (cắt).
 * Cũng là các trạng thái mà thợ cắt được tính là "đang bận" với dự án đó.
 */
const FABRICATOR_ASSIGNABLE_STATUSES: ProjectStatus[] = [ProjectStatus.QUOTED, ProjectStatus.PRODUCTION_CONFIRMED]

/** Số mã thanh / bộ cửa tối đa hiện trong thông báo lỗi */
const MAX_LABELS_IN_MESSAGE = 10

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => QcEvidenceStorageService))
    private readonly evidenceStorage: QcEvidenceStorageService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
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

    const allowedStatuses: ProjectStatus[] = [
      ProjectStatus.QUOTED,
      ProjectStatus.PRODUCTION_CONFIRMED,
      ProjectStatus.MANUFACTURING,
    ]
    if (!allowedStatuses.includes(project.status)) {
      throw new BadRequestException(
        `Chỉ được upload ảnh QC ${category} khi project ở trạng thái ${allowedStatuses.join(', ')}.`,
      )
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
   * [Thợ đo / Thợ cắt / Thợ lắp] Lấy danh sách công trình được chủ xưởng phân công trực tiếp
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

    void this.notificationsService
      ?.sendToUser(dto.surveyorId, {
        title: 'Được phân công khảo sát công trình',
        content: `Bạn đã được phân công khảo sát đo đạc cho công trình ${project.code}.`,
        type: NotificationType.PROJECT_ASSIGNED,
        referenceType: 'Project',
        referenceId: id,
      })
      .catch(() => undefined)

    return {
      message: 'Phân công thợ đo và cấu hình hệ nhôm công trình thành công',
      project: updatedProject,
    }
  }

  /**
   * [CHỦ XƯỞNG] Giao một dự án cho một thợ cắt.
   * Cho phép từ QUOTED (thợ cắt kiểm tra cây nhôm trong kho, nhập phần hỏng theo từng loại cây
   * trước khi chủ xưởng chốt) đến PRODUCTION_CONFIRMED (cắt).
   */
  async assignFabricator(id: string, dto: AssignFabricatorDto, shopOwnerId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }

      if (!FABRICATOR_ASSIGNABLE_STATUSES.includes(project.status)) {
        throw new BadRequestException('Chỉ được giao thợ cắt khi dự án ở trạng thái QUOTED hoặc PRODUCTION_CONFIRMED.')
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
            projectStatus: project.status,
          },
        },
      })

      return { message: 'Đã giao dự án cho thợ cắt', project: updatedProject }
    })

    void this.notificationsService
      ?.sendToUser(dto.fabricatorId, {
        title: 'Được phân công gia công xưởng',
        content: `Bạn được phân công phụ trách gia công cho dự án ${result.project.code}.`,
        type: NotificationType.PROJECT_ASSIGNED,
        referenceType: 'Project',
        referenceId: id,
      })
      .catch(() => undefined)

    return result
  }

  /**
   * [CHỦ XƯỞNG] Giao một dự án cho một nhóm thợ lắp.
   */
  async assignInstallers(id: string, dto: AssignInstallersDto, shopOwnerId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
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

    for (const installerId of dto.installerIds) {
      void this.notificationsService
        ?.sendToUser(installerId, {
          title: 'Được phân công lắp đặt hiện trường',
          content: `Bạn được phân công vào đội lắp đặt công trình ${result.project.code}.`,
          type: NotificationType.PROJECT_ASSIGNED,
          referenceType: 'Project',
          referenceId: id,
        })
        .catch(() => undefined)
    }

    return result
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

  // ===========================================================================
  // QC SẢN XUẤT
  // ===========================================================================

  /** Mọi dòng DoorCutItem phải đã cắt (isCut) và QC duyệt đạt (PASSED) */
  private async assertAllCutItemsQcPassed(db: Prisma.TransactionClient, projectId: string) {
    const total = await db.doorCutItem.count({ where: { projectId } })
    if (total === 0) throw new BadRequestException('Dự án chưa có chi tiết cắt nhôm nào để QC.')

    const notPassedWhere: Prisma.DoorCutItemWhereInput = {
      projectId,
      OR: [{ isCut: false }, { qcStatus: { not: QcItemStatus.PASSED } }],
    }
    const notPassedCount = await db.doorCutItem.count({ where: notPassedWhere })
    if (notPassedCount > 0) {
      const rows = await db.doorCutItem.findMany({
        where: notPassedWhere,
        select: { pieceLabel: true },
        orderBy: { pieceLabel: 'asc' },
        take: MAX_LABELS_IN_MESSAGE,
      })
      const more = notPassedCount > rows.length ? ` và ${notPassedCount - rows.length} thanh khác` : ''
      throw new BadRequestException(
        `Còn ${notPassedCount} dòng thanh chưa cắt xong hoặc chưa được QC duyệt đạt: ${rows
          .map((r) => r.pieceLabel)
          .join(', ')}${more}`,
      )
    }
  }

  /** Mọi thanh đã ráp (isAssembled) và mọi bộ cửa QC khung đạt (Door.frameQcStatus = PASSED) */
  private async assertAllFramesReady(db: Prisma.TransactionClient, projectId: string) {
    const [totalItems, unassembled] = await Promise.all([
      db.doorCutItem.count({ where: { projectId } }),
      db.doorCutItem.count({ where: { projectId, isAssembled: false } }),
    ])
    if (totalItems === 0) throw new BadRequestException('Dự án chưa có chi tiết cắt nhôm nào.')
    if (unassembled > 0) {
      throw new BadRequestException(`Còn ${unassembled} dòng thanh nhôm chưa được thợ lắp ráp xong.`)
    }

    const doorsNotPassed = await db.door.findMany({
      where: { projectId, frameQcStatus: { not: QcItemStatus.PASSED } },
      select: { code: true },
      orderBy: { code: 'asc' },
    })
    if (doorsNotPassed.length > 0) {
      const shown = doorsNotPassed
        .slice(0, MAX_LABELS_IN_MESSAGE)
        .map((d) => d.code)
        .join(', ')
      throw new BadRequestException(
        `Còn ${doorsNotPassed.length} bộ cửa chưa QC khung đạt: ${shown}${
          doorsNotPassed.length > MAX_LABELS_IN_MESSAGE ? '...' : ''
        }`,
      )
    }
  }

  /**
   * QC chốt công đoạn cắt của cả project.
   *   - Đạt: bắt buộc MỌI dòng thanh đã cắt và QC từng thanh PASSED (qua API cut-list/items/.../qc), rồi chuyển MANUFACTURING.
   *   - Không đạt: ghi biên bản lỗi cấp project (lý do + ảnh), project giữ PRODUCTION_CONFIRMED.
   */
  async submitCuttingQc(id: string, dto: SubmitWorkshopQcDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(id, QcEvidenceCategory.CUTTING, dto.evidenceKeys ?? [])
    const result = await this.prisma.$transaction(async (tx) => {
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

      // Chỉ cho đạt khi MỌI thanh nhôm đã cắt xong và được QC duyệt đạt từng thanh
      if (dto.isPassed) await this.assertAllCutItemsQcPassed(tx, id)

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
        projectCode: project.code,
      }
    })

    if (dto.isPassed) {
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'QC cắt nhôm đạt',
          content: `Công đoạn cắt nhôm dự án ${result.projectCode} đã đạt kiểm định. Trạng thái chuyển sang MANUFACTURING.`,
          type: NotificationType.QC_PASSED,
          referenceType: 'Project',
          referenceId: id,
        })
        .catch(() => undefined)
    } else {
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR], {
          title: 'QC cắt nhôm chưa đạt',
          content: `Công đoạn cắt nhôm dự án ${result.projectCode} không đạt: ${dto.failReason || 'Có thanh nhôm sai kích thước'}.`,
          type: NotificationType.QC_REJECTED,
          referenceType: 'Project',
          referenceId: id,
        })
        .catch(() => undefined)
    }

    return {
      message: result.message,
      qcTicket: result.qcTicket,
      projectStatus: result.projectStatus,
    }
  }

  /**
   * QC kiểm tra khung của MỘT bộ cửa sau khi thợ lắp ráp xong.
   *   - Đạt: Door.frameQcStatus = PASSED.
   *   - Lỗi: Door.frameQcStatus = REJECTED (+ lý do), mọi thanh của bộ về isAssembled = false để thợ lắp ráp lại.
   * Mỗi lần ghi 1 QcTicket (doorId). Mọi bộ PASSED là một điều kiện để READY_TO_SHIP.
   */
  async submitDoorFrameQc(projectId: string, doorId: string, dto: SubmitWorkshopQcDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(
      projectId,
      QcEvidenceCategory.FRAME_INSTALLATION,
      dto.evidenceKeys ?? [],
    )
    const result = await this.prisma.$transaction(async (tx) => {
      const door = await tx.door.findFirst({
        where: { id: doorId, projectId },
        select: { id: true, code: true, project: { select: { code: true, status: true } } },
      })
      if (!door) {
        throw new NotFoundException('Không tìm thấy bộ cửa trong công trình')
      }
      if (door.project.status !== ProjectStatus.MANUFACTURING) {
        throw new BadRequestException('Chỉ kiểm tra khung sau lắp ráp khi project ở trạng thái MANUFACTURING.')
      }

      const [totalLines, unassembledLines] = await Promise.all([
        tx.doorCutItem.count({ where: { projectId, doorId } }),
        tx.doorCutItem.count({ where: { projectId, doorId, isAssembled: false } }),
      ])
      if (totalLines === 0) {
        throw new BadRequestException(`Bộ cửa ${door.code} chưa có thanh nhôm nào.`)
      }
      if (unassembledLines > 0) {
        throw new BadRequestException(
          `Bộ cửa ${door.code} còn ${unassembledLines} dòng thanh chưa được thợ lắp báo ráp xong.`,
        )
      }

      await tx.door.update({
        where: { id: doorId },
        data: {
          frameQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
          frameQcCheckedAt: new Date(),
          frameQcCheckedById: inspectorId,
          frameQcFailReason: dto.isPassed ? null : dto.failReason,
        },
      })
      if (!dto.isPassed) {
        // Trả về cho thợ lắp ráp lại
        await tx.doorCutItem.updateMany({
          where: { projectId, doorId },
          data: { isAssembled: false, assembledAt: null, assembledById: null },
        })
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          doorId,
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
          metaData: { projectId, projectCode: door.project.code, doorId, doorCode: door.code },
        },
      })

      const doorsNotPassed = await tx.door.count({
        where: { projectId, frameQcStatus: { not: QcItemStatus.PASSED } },
      })
      return {
        message: dto.isPassed
          ? `QC khung bộ cửa ${door.code} đạt.`
          : `QC khung bộ cửa ${door.code} chưa đạt; đã ghi nhận lỗi và trả thợ lắp ráp lại.`,
        doorId,
        doorCode: door.code,
        frameQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
        qcTicketId: ticket.id,
        remainingDoorsNotPassed: doorsNotPassed,
        allFramesPassed: doorsNotPassed === 0,
        projectCode: door.project.code,
      }
    })

    if (dto.isPassed) {
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'QC khung bộ cửa đạt',
          content: `Khung bộ cửa ${result.doorCode} của công trình ${result.projectCode} đã đạt QC.`,
          type: NotificationType.QC_PASSED,
          referenceType: 'Door',
          referenceId: doorId,
        })
        .catch(() => undefined)
    } else {
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR], {
          title: 'QC khung bộ cửa chưa đạt',
          content: `Khung bộ cửa ${result.doorCode} của công trình ${result.projectCode} chưa đạt: ${dto.failReason || 'Cần kiểm tra lại lắp ghép'}.`,
          type: NotificationType.QC_REJECTED,
          referenceType: 'Door',
          referenceId: doorId,
        })
        .catch(() => undefined)
    }

    return {
      message: result.message,
      doorId: result.doorId,
      doorCode: result.doorCode,
      frameQcStatus: result.frameQcStatus,
      qcTicketId: result.qcTicketId,
      remainingDoorsNotPassed: result.remainingDoorsNotPassed,
      allFramesPassed: result.allFramesPassed,
    }
  }

  /** Tiến độ ráp và QC khung theo từng bộ cửa */
  async getFrameStatus(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, code: true, status: true },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const [doors, items] = await Promise.all([
      this.prisma.door.findMany({
        where: { projectId: id },
        orderBy: { code: 'asc' },
        select: {
          id: true,
          code: true,
          doorType: true,
          frameQcStatus: true,
          frameQcCheckedAt: true,
          frameQcFailReason: true,
        },
      }),
      this.prisma.doorCutItem.findMany({
        where: { projectId: id },
        select: { doorId: true, isAssembled: true },
      }),
    ])

    const linesByDoor = new Map<string, { total: number; assembled: number }>()
    for (const item of items) {
      const stat = linesByDoor.get(item.doorId) ?? { total: 0, assembled: 0 }
      stat.total += 1
      if (item.isAssembled) stat.assembled += 1
      linesByDoor.set(item.doorId, stat)
    }

    const doorRows = doors.map((door) => {
      const stat = linesByDoor.get(door.id) ?? { total: 0, assembled: 0 }
      return {
        doorId: door.id,
        doorCode: door.code,
        doorType: door.doorType,
        totalLines: stat.total,
        assembledLines: stat.assembled,
        isAssembled: stat.total > 0 && stat.assembled === stat.total,
        frameQcStatus: door.frameQcStatus,
        frameQcCheckedAt: door.frameQcCheckedAt,
        frameQcFailReason: door.frameQcFailReason,
      }
    })

    return {
      project,
      summary: {
        totalDoors: doorRows.length,
        assembledDoors: doorRows.filter((d) => d.isAssembled).length,
        framePassedDoors: doorRows.filter((d) => d.frameQcStatus === QcItemStatus.PASSED).length,
        frameRejectedDoors: doorRows.filter((d) => d.frameQcStatus === QcItemStatus.REJECTED).length,
        allFramesPassed: doorRows.length > 0 && doorRows.every((d) => d.frameQcStatus === QcItemStatus.PASSED),
      },
      doors: doorRows,
    }
  }

  /**
   * QC duyệt kính theo glassItemId (projectId lấy từ URL).
   * - glassItemIds: tấm đạt, ORDERED -> DELIVERED.
   * - failedGlasses: tấm lỗi kèm lý do + ảnh minh chứng (key B2 từ module QC), giữ ORDERED.
   * Trạng thái chỉ dựa trên DoorGlassItem.status.
   */
  async submitGlassQc(id: string, dto: SubmitGlassQcDto, inspectorId: string) {
    const passedIds = dto.glassItemIds ?? []
    const failedGlasses = dto.failedGlasses ?? []
    if (passedIds.length === 0 && failedGlasses.length === 0) {
      throw new BadRequestException('Phải gửi ít nhất một tấm kính đạt (glassItemIds) hoặc không đạt (failedGlasses).')
    }

    const failedIds = failedGlasses.map((glass) => glass.glassItemId)
    const overlappedIds = failedIds.filter((glassItemId) => passedIds.includes(glassItemId))
    if (overlappedIds.length > 0) {
      throw new BadRequestException(
        `Tấm kính không thể vừa đạt vừa không đạt trong cùng một lần gửi: ${overlappedIds.join(', ')}`,
      )
    }

    const evidenceKeys = failedGlasses.flatMap((glass) => glass.evidenceKeys)
    await this.evidenceStorage.assertEvidenceKeys(id, QcEvidenceCategory.GLASS, evidenceKeys)

    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })
      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }
      const glassQcAllowedStatuses: ProjectStatus[] = [
        ProjectStatus.QUOTED,
        ProjectStatus.PRODUCTION_CONFIRMED,
        ProjectStatus.MANUFACTURING,
      ]
      if (!glassQcAllowedStatuses.includes(project.status)) {
        throw new BadRequestException(
          'Chỉ được QC kính khi project đang ở trạng thái QUOTED, PRODUCTION_CONFIRMED hoặc MANUFACTURING.',
        )
      }

      const allIds = [...passedIds, ...failedIds]
      const items = await tx.doorGlassItem.findMany({
        where: { id: { in: allIds }, projectId: id },
        select: {
          id: true,
          doorId: true,
          autoDoorLabel: true,
          glassLabel: true,
          componentPosition: true,
          glassType: true,
          widthMm: true,
          heightMm: true,
          quantity: true,
          status: true,
        },
      })

      const itemById = new Map(items.map((item) => [item.id, item]))
      const notInProject = allIds.filter((glassItemId) => !itemById.has(glassItemId))
      if (notInProject.length > 0) {
        throw new BadRequestException(`Các tấm kính sau không thuộc project: ${notInProject.join(', ')}`)
      }

      const notOrdered = items.filter((item) => item.status !== GlassOrderStatus.ORDERED)
      if (notOrdered.length > 0) {
        throw new BadRequestException(
          `Các tấm kính sau không ở trạng thái ORDERED: ${notOrdered.map((item) => item.glassLabel).join(', ')}`,
        )
      }

      // Tấm đạt: ORDERED -> DELIVERED
      if (passedIds.length > 0) {
        const updateResult = await tx.doorGlassItem.updateMany({
          where: { id: { in: passedIds }, projectId: id, status: GlassOrderStatus.ORDERED },
          data: { status: GlassOrderStatus.DELIVERED },
        })
        if (updateResult.count !== passedIds.length) {
          throw new BadRequestException('Trạng thái kính vừa thay đổi; hãy tải lại và thử lại.')
        }
      }

      type GlassItemRow = (typeof items)[number]
      const baseCheckItem = (item: GlassItemRow, isPassed: boolean): Prisma.InputJsonObject => ({
        glassItemId: item.id,
        glassLabel: item.glassLabel,
        position: item.componentPosition ?? 'SINGLE',
        glassType: item.glassType,
        quantity: item.quantity,
        expectedWidthMm: Number(item.widthMm),
        expectedHeightMm: Number(item.heightMm),
        isPassed,
      })
      const groupByDoor = <T extends { glassItemId: string }>(list: T[]) => {
        const map = new Map<string, T[]>()
        for (const entry of list) {
          const doorId = itemById.get(entry.glassItemId).doorId
          const group = map.get(doorId) ?? []
          group.push(entry)
          map.set(doorId, group)
        }
        return map
      }

      const passedDoors: {
        doorId: string
        doorCode: string
        qcTicketId: string
        glasses: { glassItemId: string; status: GlassOrderStatus }[]
      }[] = []
      const failedDoors: {
        doorId: string
        doorCode: string
        qcTicketId: string
        glasses: { glassItemId: string; status: GlassOrderStatus; failReason: string; evidenceKeys: string[] }[]
      }[] = []

      // Biên bản đạt: 1 QcTicket / bộ cửa
      for (const [doorId, entries] of groupByDoor(passedIds.map((glassItemId) => ({ glassItemId })))) {
        const doorItems = entries.map((entry) => itemById.get(entry.glassItemId))
        const ticket = await tx.qcTicket.create({
          data: {
            projectId: id,
            doorId,
            inspectorId,
            stage: QcStage.GLASS_INSPECTION,
            isPassed: true,
            checkItems: { glasses: doorItems.map((item) => baseCheckItem(item, true)) },
            evidenceImages: [],
          },
        })
        passedDoors.push({
          doorId,
          doorCode: doorItems[0].autoDoorLabel,
          qcTicketId: ticket.id,
          glasses: doorItems.map((item) => ({ glassItemId: item.id, status: GlassOrderStatus.DELIVERED })),
        })
      }

      // Biên bản lỗi: 1 QcTicket / bộ cửa, kèm lý do + ảnh minh chứng, kính giữ ORDERED
      for (const [doorId, entries] of groupByDoor(failedGlasses)) {
        const doorItems = entries.map((entry) => itemById.get(entry.glassItemId))
        const ticket = await tx.qcTicket.create({
          data: {
            projectId: id,
            doorId,
            inspectorId,
            stage: QcStage.GLASS_INSPECTION,
            isPassed: false,
            failReason: entries
              .map((entry) => `${itemById.get(entry.glassItemId).glassLabel}: ${entry.failReason}`)
              .join('; '),
            checkItems: {
              glasses: entries.map((entry): Prisma.InputJsonObject => ({
                ...baseCheckItem(itemById.get(entry.glassItemId), false),
                failReason: entry.failReason,
                evidenceKeys: entry.evidenceKeys,
              })),
            },
            evidenceImages: entries.flatMap((entry) => entry.evidenceKeys),
          },
        })
        failedDoors.push({
          doorId,
          doorCode: doorItems[0].autoDoorLabel,
          qcTicketId: ticket.id,
          glasses: entries.map((entry) => ({
            glassItemId: entry.glassItemId,
            status: GlassOrderStatus.ORDERED,
            failReason: entry.failReason,
            evidenceKeys: entry.evidenceKeys,
          })),
        })
      }

      const remaining = await tx.doorGlassItem.count({
        where: { projectId: id, status: { not: GlassOrderStatus.DELIVERED } },
      })
      const allGlassDelivered = remaining === 0

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: allGlassDelivered
            ? 'QC_ALL_PROJECT_GLASS_ACCEPTED'
            : failedIds.length > 0
              ? 'QC_PROJECT_GLASS_REJECTED'
              : 'QC_PROJECT_GLASS_INSPECTED',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            projectCode: project.code,
            passedGlassItemIds: passedIds,
            failedGlassItemIds: failedIds,
            allGlassDelivered,
          },
        },
      })

      return {
        message: allGlassDelivered
          ? 'Tất cả tấm kính đã được QC duyệt; toàn bộ kính đã chuyển sang DELIVERED.'
          : `Đã duyệt ${passedIds.length} tấm kính đạt (ORDERED -> DELIVERED), ghi nhận ${failedIds.length} tấm lỗi (vẫn ORDERED); còn ${remaining} tấm chưa DELIVERED.`,
        passedDoors,
        failedDoors,
        remainingGlassCount: remaining,
        allGlassDelivered,
      }
    })
  }

  /**
   * Chỉ cho sang READY_TO_SHIP khi có kính và mọi tấm kính (DoorGlassItem.status) đã DELIVERED.
   */
  private async assertGlassDelivered(db: Prisma.TransactionClient, projectId: string) {
    const [totalGlass, undeliveredGlass] = await Promise.all([
      db.doorGlassItem.count({ where: { projectId } }),
      db.doorGlassItem.count({ where: { projectId, status: { not: GlassOrderStatus.DELIVERED } } }),
    ])

    if (totalGlass === 0) {
      throw new BadRequestException('Dự án chưa có kính nào được đặt.')
    }
    if (undeliveredGlass > 0) {
      throw new BadRequestException(`Còn ${undeliveredGlass} tấm kính chưa DELIVERED, chưa thể chuyển READY_TO_SHIP.`)
    }
  }

  /**
   * Chuyển project sang READY_TO_SHIP sau khi mọi bộ cửa QC khung đạt và toàn bộ kính đã DELIVERED.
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

      await this.assertAllFramesReady(tx, id)
      await this.assertGlassDelivered(tx, id)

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
        select: { id: true, updatedAt: true },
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
      await this.assertAllCutItemsQcPassed(this.prisma, id)
    }

    if (nextStatus === ProjectStatus.READY_TO_SHIP) {
      await this.assertAllFramesReady(this.prisma, id)
      await this.assertGlassDelivered(this.prisma, id)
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

    void this.notificationsService
      ?.sendToRoles([UserRole.SHOP_OWNER], {
        title: 'Cập nhật trạng thái dự án',
        content: `Dự án ${project.code} đã chuyển trạng thái sang ${nextStatus}.`,
        type: NotificationType.STATUS_CHANGED,
        referenceType: 'Project',
        referenceId: id,
      })
      .catch(() => undefined)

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
   * Thợ cắt được xem là bận khi còn dự án ở QUOTED (đang kiểm tra cây nhôm) hoặc PRODUCTION_CONFIRMED (đang cắt).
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
          where: { status: { in: FABRICATOR_ASSIGNABLE_STATUSES } },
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
