import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, isValidObjectId } from 'mongoose'
import { NotificationsGateway } from './notifications.gateway'
import { Notification, NotificationDocument, NotificationType } from './schemas/notification.schema'
import { CreateNotificationDto } from './dto/create-notification.dto'
import { QueryNotificationDto } from './dto/query-notification.dto'
import { ProjectStatus, QcStage, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'

@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    private readonly prisma: PrismaService,
    private readonly gateway: NotificationsGateway,
  ) {}

  /**
   * Tạo 1 thông báo vào MongoDB và emit real-time tới riêng user đó
   */
  async sendToUser(userId: string, dto: CreateNotificationDto) {
    const doc = await this.notificationModel.create({
      userId,
      title: dto.title,
      content: dto.content,
      type: dto.type,
      referenceType: dto.referenceType,
      referenceId: dto.referenceId,
      metadata: dto.metadata || {},
      isRead: false,
    })

    const result = {
      ...doc.toObject(),
      _id: doc._id.toString(),
      id: doc._id.toString(),
    }
    this.gateway.emitToUser(userId, result)
    return result
  }

  /**
   * Tra cứu danh sách User từ Supabase Postgres theo Role, lưu batch vào MongoDB và bắn socket
   */
  async sendToRoles(roles: UserRole[], dto: CreateNotificationDto) {
    const users = await this.prisma.user.findMany({
      where: {
        role: { in: roles },
        isActive: true,
      },
      select: { id: true },
    })

    if (users.length === 0) return []

    const documents = users.map((u) => ({
      userId: u.id,
      title: dto.title,
      content: dto.content,
      type: dto.type,
      referenceType: dto.referenceType,
      referenceId: dto.referenceId,
      metadata: dto.metadata || {},
      isRead: false,
    }))

    const insertedDocs = await this.notificationModel.insertMany(documents)

    const mappedDocs = insertedDocs.map((doc) => ({
      ...doc.toObject(),
      _id: doc._id.toString(),
      id: doc._id.toString(),
    }))

    mappedDocs.forEach((doc) => {
      this.gateway.emitToUser(doc.userId, doc)
    })

    return mappedDocs
  }

  // ===========================================================================
  // DOMAIN NOTIFICATIONS (Role-based Workflows)
  // ===========================================================================

  /**
   * Phân công công trình theo vai trò (SURVEYOR, WORKSHOP_FABRICATOR, ON_SITE_INSTALLER)
   */
  async notifyProjectAssigned(params: { userId: string; role: UserRole; projectCode: string; projectId: string }) {
    let title = 'Được phân công công trình'
    let content = `Bạn được phân công vào dự án ${params.projectCode}.`
    let stage = 'PROJECT'
    if (params.role === UserRole.SURVEYOR) {
      title = 'Được phân công khảo sát đo đạc'
      content = `Bạn đã được phân công khảo sát đo đạc cho công trình ${params.projectCode}.`
      stage = 'SURVEY'
    } else if (params.role === UserRole.WORKSHOP_FABRICATOR) {
      title = 'Được phân công gia công xưởng'
      content = `Bạn được phân công phụ trách gia công cho dự án ${params.projectCode}.`
      stage = 'CUTTING_INSPECTION'
    } else if (params.role === UserRole.ON_SITE_INSTALLER) {
      title = 'Được phân công lắp đặt hiện trường'
      content = `Bạn được phân công vào đội lắp đặt công trình ${params.projectCode}.`
      stage = 'ON_SITE_INSPECTION'
    }

    return this.sendToUser(params.userId, {
      title,
      content,
      type: NotificationType.PROJECT_ASSIGNED,
      referenceType: 'Project',
      referenceId: params.projectId,
      metadata: {
        projectId: params.projectId,
        projectCode: params.projectCode,
        stage,
        role: params.role,
      },
    })
  }

  /**
   * Kỹ thuật đo hoàn tất khảo sát -> Thông báo cho Chủ xưởng (SHOP_OWNER)
   */
  async notifySurveyCompleted(projectCode: string, projectId: string) {
    return this.sendToRoles([UserRole.SHOP_OWNER], {
      title: 'Khảo sát hoàn thành',
      content: `Kỹ thuật đo đã hoàn tất đo đạc công trình ${projectCode}. Dự án sẵn sàng để bóc tách và báo giá.`,
      type: NotificationType.SURVEY_COMPLETED,
      referenceType: 'Project',
      referenceId: projectId,
      metadata: {
        projectId,
        projectCode,
        stage: 'SURVEY',
      },
    })
  }

  /**
   * Chủ xưởng chốt sản xuất -> Thông báo cho Thợ xưởng (fabricator) & QC_INSPECTOR
   */
  async notifyCutListReady(params: { fabricatorId?: string | null; projectCode: string; projectId: string }) {
    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      stage: QcStage.CUTTING_INSPECTION,
      stageKind: 'cutting',
    }

    if (params.fabricatorId) {
      void this.sendToUser(params.fabricatorId, {
        title: 'Sơ đồ cắt nhôm đã sẵn sàng',
        content: `Chủ xưởng đã chốt sản xuất dự án ${params.projectCode}. Sơ đồ cắt nhôm đã sẵn sàng, bạn có thể tiến hành cắt.`,
        type: NotificationType.CUT_LIST_READY,
        referenceType: 'Project',
        referenceId: params.projectId,
        metadata,
      }).catch(() => undefined)
    }

    return this.sendToRoles([UserRole.QC_INSPECTOR], {
      title: 'Dự án đã chốt sản xuất',
      content: `Dự án ${params.projectCode} đã chốt sản xuất (PRODUCTION_CONFIRMED), chuẩn bị tiến hành cắt nhôm.`,
      type: NotificationType.CUT_LIST_READY,
      referenceType: 'Project',
      referenceId: params.projectId,
      metadata,
    })
  }

  /**
   * Thợ cắt hoàn tất cắt tất cả thanh nhôm -> Thông báo cho QC_INSPECTOR & SHOP_OWNER
   */
  async notifyCuttingCompleted(projectCode: string, projectId: string) {
    return this.sendToRoles([UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER], {
      title: 'Hoàn thành cắt nhôm dự án',
      content: `Thợ cắt đã hoàn thành cắt toàn bộ các thanh nhôm cho dự án ${projectCode}. Sẵn sàng kiểm định QC cắt.`,
      type: NotificationType.CUTTING_COMPLETED,
      referenceType: 'Project',
      referenceId: projectId,
      metadata: {
        projectId,
        projectCode,
        stage: QcStage.CUTTING_INSPECTION,
        stageKind: 'cutting',
      },
    })
  }

  /**
   * QC đánh lỗi thanh nhôm -> Thông báo cho Thợ cắt (fabricator) & SHOP_OWNER
   */
  async notifyCutItemRejected(params: {
    fabricatorId?: string | null
    projectCode: string
    pieceLabel: string
    failReason: string
    itemId: string
    projectId: string
  }) {
    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      stage: QcStage.CUTTING_INSPECTION,
      stageKind: 'cutting',
      itemId: params.itemId,
      pieceLabel: params.pieceLabel,
      failReason: params.failReason,
    }

    if (params.fabricatorId) {
      void this.sendToUser(params.fabricatorId, {
        title: 'Thanh nhôm không đạt QC',
        content: `Thanh ${params.pieceLabel} thuộc dự án ${params.projectCode} không đạt QC: ${params.failReason}. Cần cắt lại.`,
        type: NotificationType.QC_REJECTED,
        referenceType: 'DoorCutItem',
        referenceId: params.itemId,
        metadata,
      }).catch(() => undefined)
    }

    return this.sendToRoles([UserRole.SHOP_OWNER], {
      title: 'Phát hiện lỗi cắt nhôm',
      content: `Thanh ${params.pieceLabel} thuộc dự án ${params.projectCode} bị QC từ chối: ${params.failReason}.`,
      type: NotificationType.QC_REJECTED,
      referenceType: 'DoorCutItem',
      referenceId: params.itemId,
      metadata,
    })
  }

  /**
   * Kết quả QC công đoạn cắt (CUTTING_INSPECTION) -> Thông báo cho SHOP_OWNER & WORKSHOP_FABRICATOR
   */
  async notifyCuttingQcResult(params: {
    isPassed: boolean
    projectCode: string
    projectId: string
    failReason?: string
  }) {
    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      stage: QcStage.CUTTING_INSPECTION,
      stageKind: 'cutting',
      isPassed: params.isPassed,
      failReason: params.failReason,
    }

    if (params.isPassed) {
      return this.sendToRoles([UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR], {
        title: 'QC cắt nhôm đạt',
        content: `Công đoạn cắt nhôm dự án ${params.projectCode} đã đạt kiểm định. Trạng thái chuyển sang MANUFACTURING.`,
        type: NotificationType.QC_PASSED,
        referenceType: 'Project',
        referenceId: params.projectId,
        metadata,
      })
    }

    return this.sendToRoles([UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR], {
      title: 'QC cắt nhôm chưa đạt',
      content: `Công đoạn cắt nhôm dự án ${params.projectCode} không đạt: ${params.failReason || 'Có thanh nhôm sai kích thước'}.`,
      type: NotificationType.QC_REJECTED,
      referenceType: 'Project',
      referenceId: params.projectId,
      metadata,
    })
  }

  /**
   * Thợ ráp xong khung 1 bộ cửa -> Thông báo cho QC_INSPECTOR & SHOP_OWNER
   */
  async notifyDoorFrameAssembled(params: { projectCode: string; doorCode: string; doorId: string; projectId: string }) {
    return this.sendToRoles([UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER], {
      title: 'Bộ cửa đã ráp xong khung',
      content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} đã ráp xong khung, sẵn sàng kiểm định QC khung.`,
      type: NotificationType.FRAME_ASSEMBLED,
      referenceType: 'Door',
      referenceId: params.doorId,
      metadata: {
        projectId: params.projectId,
        projectCode: params.projectCode,
        stage: QcStage.FRAME_INSTALLATION_INSPECTION,
        stageKind: 'frame',
        doorId: params.doorId,
        doorCode: params.doorCode,
      },
    })
  }

  /**
   * Kết quả QC khung bộ cửa -> Thông báo cho SHOP_OWNER & WORKSHOP_FABRICATOR
   */
  async notifyDoorFrameQcResult(params: {
    isPassed: boolean
    projectCode: string
    projectId: string
    doorCode: string
    doorId: string
    failReason?: string
  }) {
    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      stage: QcStage.FRAME_INSTALLATION_INSPECTION,
      stageKind: 'frame',
      doorId: params.doorId,
      doorCode: params.doorCode,
      isPassed: params.isPassed,
      failReason: params.failReason,
    }

    if (params.isPassed) {
      return this.sendToRoles([UserRole.SHOP_OWNER], {
        title: 'QC khung bộ cửa đạt',
        content: `Khung bộ cửa ${params.doorCode} của công trình ${params.projectCode} đã đạt QC.`,
        type: NotificationType.QC_PASSED,
        referenceType: 'Door',
        referenceId: params.doorId,
        metadata,
      })
    }

    return this.sendToRoles([UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR], {
      title: 'QC khung bộ cửa chưa đạt',
      content: `Khung bộ cửa ${params.doorCode} của công trình ${params.projectCode} chưa đạt: ${params.failReason || 'Cần kiểm tra lại lắp ghép'}.`,
      type: NotificationType.QC_REJECTED,
      referenceType: 'Door',
      referenceId: params.doorId,
      metadata,
    })
  }

  /**
   * Kết quả QC lắp đặt hiện trường từng bộ cửa (Luồng 4) -> Thông báo SHOP_OWNER & thợ lắp ON_SITE_INSTALLER
   */
  async notifySiteQcResult(params: {
    isPassed: boolean
    projectCode: string
    projectId: string
    doorCode: string
    doorId: string
    installerIds?: string[]
    failReason?: string
    allDoorsPassed?: boolean
  }) {
    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      stage: QcStage.ON_SITE_INSPECTION,
      stageKind: 'site-installation',
      doorId: params.doorId,
      doorCode: params.doorCode,
      isPassed: params.isPassed,
      failReason: params.failReason,
      allDoorsPassed: params.allDoorsPassed,
    }

    const promises: Promise<unknown>[] = []

    if (params.isPassed) {
      promises.push(
        this.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'QC lắp đặt bộ cửa đạt chuẩn',
          content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} đã nghiệm thu lắp đặt đạt chuẩn 4 tiêu chí. Có thể tiến hành vệ sinh hoàn thiện.`,
          type: NotificationType.QC_PASSED,
          referenceType: 'Door',
          referenceId: params.doorId,
          metadata,
        }),
      )

      if (params.installerIds?.length) {
        for (const installerId of params.installerIds) {
          promises.push(
            this.sendToUser(installerId, {
              title: 'QC lắp đặt bộ cửa đạt chuẩn',
              content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} đã nghiệm thu đạt chuẩn. Bạn có thể tiến hành vệ sinh bộ cửa này.`,
              type: NotificationType.QC_PASSED,
              referenceType: 'Door',
              referenceId: params.doorId,
              metadata,
            }),
          )
        }
      }

      if (params.allDoorsPassed) {
        promises.push(
          this.sendToRoles([UserRole.SHOP_OWNER], {
            title: 'Nghiệm thu lắp đặt toàn bộ công trình',
            content: `Tất cả các bộ cửa thuộc công trình ${params.projectCode} đã hoàn tất kiểm định lắp đặt đạt chuẩn. Trạng thái chuyển sang QC_PASSED.`,
            type: NotificationType.STATUS_CHANGED,
            referenceType: 'Project',
            referenceId: params.projectId,
            metadata: {
              ...metadata,
              nextStatus: ProjectStatus.QC_PASSED,
            },
          }),
        )

        if (params.installerIds?.length) {
          for (const installerId of params.installerIds) {
            promises.push(
              this.sendToUser(installerId, {
                title: 'Hoàn tất nghiệm thu lắp đặt công trình',
                content: `Tất cả các bộ cửa thuộc công trình ${params.projectCode} đã nghiệm thu đạt chuẩn (QC_PASSED). Cảm ơn đội thợ đã hoàn thành tốt công tác lắp đặt.`,
                type: NotificationType.STATUS_CHANGED,
                referenceType: 'Project',
                referenceId: params.projectId,
                metadata: {
                  ...metadata,
                  nextStatus: ProjectStatus.QC_PASSED,
                },
              }),
            )
          }
        }
      }
    } else {
      promises.push(
        this.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'QC lắp đặt bộ cửa chưa đạt',
          content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} chưa đạt: ${params.failReason || 'Có tiêu chí lắp đặt chưa đúng kỹ thuật'}.`,
          type: NotificationType.QC_REJECTED,
          referenceType: 'Door',
          referenceId: params.doorId,
          metadata,
        }),
      )

      if (params.installerIds?.length) {
        for (const installerId of params.installerIds) {
          promises.push(
            this.sendToUser(installerId, {
              title: 'QC lắp đặt bộ cửa chưa đạt',
              content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} bị QC từ chối: ${params.failReason || 'Cần kiểm tra và căn chỉnh lại'}.`,
              type: NotificationType.QC_REJECTED,
              referenceType: 'Door',
              referenceId: params.doorId,
              metadata,
            }),
          )
        }
      }
    }

    await Promise.allSettled(promises)
  }

  /**
   * Kết quả QC vệ sinh & phụ kiện bàn giao từng bộ cửa (Luồng 5) -> Thông báo SHOP_OWNER & thợ lắp ON_SITE_INSTALLER
   */
  async notifyHandoverQcResult(params: {
    isPassed: boolean
    projectCode: string
    projectId: string
    doorCode: string
    doorId: string
    installerIds?: string[]
    failReason?: string
    allDoorsHandoverPassed?: boolean
  }) {
    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      stage: QcStage.FINAL_HANDOVER,
      stageKind: 'final-handover',
      doorId: params.doorId,
      doorCode: params.doorCode,
      isPassed: params.isPassed,
      failReason: params.failReason,
      allDoorsHandoverPassed: params.allDoorsHandoverPassed,
    }

    const promises: Promise<unknown>[] = []

    if (params.isPassed) {
      promises.push(
        this.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'QC vệ sinh bộ cửa đạt chuẩn',
          content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} đã hoàn tất vệ sinh & rà soát phụ kiện đạt chuẩn bàn giao.`,
          type: NotificationType.QC_PASSED,
          referenceType: 'Door',
          referenceId: params.doorId,
          metadata,
        }),
      )

      if (params.installerIds?.length) {
        for (const installerId of params.installerIds) {
          promises.push(
            this.sendToUser(installerId, {
              title: 'QC vệ sinh bộ cửa đạt chuẩn',
              content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} đã được QC nghiệm thu vệ sinh & phụ kiện đạt chuẩn.`,
              type: NotificationType.QC_PASSED,
              referenceType: 'Door',
              referenceId: params.doorId,
              metadata,
            }),
          )
        }
      }

      if (params.allDoorsHandoverPassed) {
        promises.push(
          this.sendToRoles([UserRole.SHOP_OWNER], {
            title: 'Tất cả cửa đã vệ sinh đạt chuẩn',
            content: `100% các bộ cửa thuộc công trình ${params.projectCode} đã hoàn tất vệ sinh & phụ kiện. Sẵn sàng để Chủ xưởng bấm xác nhận hoàn thành bàn giao công trình.`,
            type: NotificationType.STATUS_CHANGED,
            referenceType: 'Project',
            referenceId: params.projectId,
            metadata: {
              ...metadata,
              readyForHandover: true,
            },
          }),
        )
      }
    } else {
      promises.push(
        this.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'QC vệ sinh bộ cửa chưa đạt',
          content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} chưa đạt vệ sinh/phụ kiện: ${params.failReason || 'Cần kiểm tra và làm sạch lại'}.`,
          type: NotificationType.QC_REJECTED,
          referenceType: 'Door',
          referenceId: params.doorId,
          metadata,
        }),
      )

      if (params.installerIds?.length) {
        for (const installerId of params.installerIds) {
          promises.push(
            this.sendToUser(installerId, {
              title: 'QC vệ sinh bộ cửa chưa đạt',
              content: `Bộ cửa ${params.doorCode} thuộc công trình ${params.projectCode} chưa đạt vệ sinh/phụ kiện: ${params.failReason || 'Cần vệ sinh và bổ sung phụ kiện lại'}.`,
              type: NotificationType.QC_REJECTED,
              referenceType: 'Door',
              referenceId: params.doorId,
              metadata,
            }),
          )
        }
      }
    }

    await Promise.allSettled(promises)
  }

  /**
   * Chủ xưởng xác nhận hoàn thành bàn giao công trình -> Thông báo toàn đội ngũ
   */
  async notifyProjectHandoverCompleted(params: { projectCode: string; projectId: string; installerIds?: string[] }) {
    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      status: ProjectStatus.HANDED_OVER,
      stage: QcStage.FINAL_HANDOVER,
    }

    const promises: Promise<unknown>[] = [
      this.sendToRoles([UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR], {
        title: 'Công trình đã hoàn thành bàn giao',
        content: `Công trình ${params.projectCode} đã chính thức hoàn tất thi công & nghiệm thu bàn giao (HANDED_OVER).`,
        type: NotificationType.STATUS_CHANGED,
        referenceType: 'Project',
        referenceId: params.projectId,
        metadata,
      }),
    ]

    if (params.installerIds?.length) {
      for (const installerId of params.installerIds) {
        promises.push(
          this.sendToUser(installerId, {
            title: 'Công trình đã hoàn thành bàn giao',
            content: `Công trình ${params.projectCode} đã chính thức hoàn thành bàn giao (HANDED_OVER). Chúc mừng đội ngũ đã hoàn thành công tác!`,
            type: NotificationType.STATUS_CHANGED,
            referenceType: 'Project',
            referenceId: params.projectId,
            metadata,
          }),
        )
      }
    }

    await Promise.allSettled(promises)
  }

  /**
   * Chốt đơn đặt kính gửi nhà máy -> Thông báo cho Thợ xưởng & QC_INSPECTOR
   */
  async notifyGlassOrderConfirmed(projectCode: string, projectId: string) {
    return this.sendToRoles([UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR], {
      title: 'Đơn đặt kính đã được chốt',
      content: `Đơn kính dự án ${projectCode} đã được chốt và gửi đặt nhà máy.`,
      type: NotificationType.GLASS_ORDER_READY,
      referenceType: 'Project',
      referenceId: projectId,
      metadata: {
        projectId,
        projectCode,
        stage: QcStage.GLASS_INSPECTION,
        stageKind: 'glass',
      },
    })
  }

  /**
   * Kết quả QC kiểm tra kính về xưởng
   */
  async notifyGlassQcResult(params: {
    allGlassDelivered: boolean
    projectCode: string
    projectId: string
    passedCount: number
    failedCount: number
  }) {
    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      stage: QcStage.GLASS_INSPECTION,
      stageKind: 'glass',
      allGlassDelivered: params.allGlassDelivered,
      passedCount: params.passedCount,
      failedCount: params.failedCount,
    }

    if (params.allGlassDelivered) {
      return this.sendToRoles([UserRole.WORKSHOP_FABRICATOR, UserRole.SHOP_OWNER], {
        title: 'Kính dự án đã về xưởng đầy đủ',
        content: `Toàn bộ kính của dự án ${params.projectCode} đã được QC duyệt nhận về xưởng (DELIVERED). Sẵn sàng vào kính hoàn thiện.`,
        type: NotificationType.GLASS_DELIVERED,
        referenceType: 'Project',
        referenceId: params.projectId,
        metadata,
      })
    }

    if (params.failedCount > 0) {
      return this.sendToRoles([UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR], {
        title: 'Kính giao về xưởng không đạt QC',
        content: `Phát hiện ${params.failedCount} tấm kính lỗi tại dự án ${params.projectCode}. Cần khiếu nại nhà máy kính để cấp lại.`,
        type: NotificationType.QC_REJECTED,
        referenceType: 'Project',
        referenceId: params.projectId,
        metadata,
      })
    }

    if (params.passedCount > 0) {
      return this.sendToRoles([UserRole.SHOP_OWNER], {
        title: 'QC nhận kính về xưởng một phần',
        content: `Đã duyệt nhận ${params.passedCount} tấm kính đạt về xưởng cho dự án ${params.projectCode}.`,
        type: NotificationType.QC_PASSED,
        referenceType: 'Project',
        referenceId: params.projectId,
        metadata,
      })
    }

    return []
  }

  /**
   * Dự án đạt QC xưởng và sẵn sàng xuất xưởng (READY_TO_SHIP) -> Thông báo cho Đội thợ lắp & SHOP_OWNER
   */
  async notifyReadyToShip(projectCode: string, projectId: string, installerIds: string[] = []) {
    const metadata = {
      projectId,
      projectCode,
      stage: 'READY_TO_SHIP',
      status: ProjectStatus.READY_TO_SHIP,
    }

    for (const installerId of installerIds) {
      void this.sendToUser(installerId, {
        title: 'Công trình sẵn sàng xuất xưởng',
        content: `Công trình ${projectCode} đã hoàn tất QC xưởng và sẵn sàng xuất xưởng (READY_TO_SHIP). Chuẩn bị thi công lắp đặt tại hiện trường.`,
        type: NotificationType.READY_TO_SHIP,
        referenceType: 'Project',
        referenceId: projectId,
        metadata,
      }).catch(() => undefined)
    }

    return this.sendToRoles([UserRole.SHOP_OWNER], {
      title: 'Công trình sẵn sàng xuất xưởng',
      content: `Công trình ${projectCode} đã hoàn tất kiểm định xưởng, chuyển sang trạng thái READY_TO_SHIP.`,
      type: NotificationType.READY_TO_SHIP,
      referenceType: 'Project',
      referenceId: projectId,
      metadata,
    })
  }

  /**
   * Chuyển trạng thái dự án (StateMachine) -> Thông báo các role liên quan
   */
  async notifyProjectStatusChanged(params: {
    projectCode: string
    projectId: string
    nextStatus: ProjectStatus
    installerIds?: string[]
  }) {
    const promises: Promise<unknown>[] = []

    const stage =
      params.nextStatus === ProjectStatus.INSTALLING
        ? QcStage.ON_SITE_INSPECTION
        : params.nextStatus === ProjectStatus.QC_PASSED
          ? QcStage.ON_SITE_INSPECTION
          : params.nextStatus === ProjectStatus.HANDED_OVER
            ? QcStage.FINAL_HANDOVER
            : params.nextStatus

    const stageKind =
      params.nextStatus === ProjectStatus.INSTALLING
        ? 'installation'
        : params.nextStatus === ProjectStatus.QC_PASSED
          ? 'installation'
          : params.nextStatus === ProjectStatus.HANDED_OVER
            ? 'handover'
            : undefined

    const metadata = {
      projectId: params.projectId,
      projectCode: params.projectCode,
      stage,
      stageKind,
      nextStatus: params.nextStatus,
    }

    // Luôn thông báo cho Chủ xưởng
    promises.push(
      this.sendToRoles([UserRole.SHOP_OWNER], {
        title:
          params.nextStatus === ProjectStatus.INSTALLING
            ? 'Công trình bắt đầu thi công lắp đặt'
            : 'Cập nhật trạng thái dự án',
        content:
          params.nextStatus === ProjectStatus.INSTALLING
            ? `Công trình ${params.projectCode} đã chuyển sang giai đoạn thi công lắp đặt tại hiện trường (INSTALLING).`
            : `Dự án ${params.projectCode} đã chuyển trạng thái sang ${params.nextStatus}.`,
        type: NotificationType.STATUS_CHANGED,
        referenceType: 'Project',
        referenceId: params.projectId,
        metadata,
      }),
    )

    // Nếu chuyển sang INSTALLING -> thông báo cho đội thợ lắp và QC
    if (params.nextStatus === ProjectStatus.INSTALLING) {
      if (params.installerIds?.length) {
        for (const installerId of params.installerIds) {
          promises.push(
            this.sendToUser(installerId, {
              title: 'Bắt đầu lắp đặt công trình',
              content: `Công trình ${params.projectCode} bắt đầu giai đoạn thi công lắp đặt tại hiện trường. Vui lòng kiểm tra danh sách cửa và tiến hành lắp đặt.`,
              type: NotificationType.STATUS_CHANGED,
              referenceType: 'Project',
              referenceId: params.projectId,
              metadata,
            }),
          )
        }
      }

      promises.push(
        this.sendToRoles([UserRole.QC_INSPECTOR], {
          title: 'Công trình bắt đầu lắp đặt hiện trường',
          content: `Công trình ${params.projectCode} đã bắt đầu thi công lắp đặt tại hiện trường. Sẵn sàng cho công tác kiểm định kỹ thuật 4 tiêu chí.`,
          type: NotificationType.STATUS_CHANGED,
          referenceType: 'Project',
          referenceId: params.projectId,
          metadata,
        }),
      )
    }

    // Nếu chuyển sang QC_PASSED (Nghiệm thu hiện trường đạt) -> thông báo cho thợ lắp
    if (params.nextStatus === ProjectStatus.QC_PASSED && params.installerIds?.length) {
      for (const installerId of params.installerIds) {
        promises.push(
          this.sendToUser(installerId, {
            title: 'Nghiệm thu hiện trường đạt',
            content: `Công trình ${params.projectCode} đã được QC nghiệm thu kỹ thuật hiện trường đạt chuẩn.`,
            type: NotificationType.QC_PASSED,
            referenceType: 'Project',
            referenceId: params.projectId,
            metadata,
          }),
        )
      }
    }

    // Nếu chuyển sang HANDED_OVER -> thông báo cho đội thợ lắp
    if (params.nextStatus === ProjectStatus.HANDED_OVER && params.installerIds?.length) {
      for (const installerId of params.installerIds) {
        promises.push(
          this.sendToUser(installerId, {
            title: 'Công trình đã bàn giao',
            content: `Công trình ${params.projectCode} đã được khách hàng nghiệm thu và ký biên bản bàn giao.`,
            type: NotificationType.STATUS_CHANGED,
            referenceType: 'Project',
            referenceId: params.projectId,
            metadata,
          }),
        )
      }
    }

    await Promise.allSettled(promises)
  }

  /**
   * Lấy danh sách thông báo phân trang của user hiện tại
   */
  async findAllForUser(userId: string, query: QueryNotificationDto) {
    const { page = 1, limit = 20, isRead } = query
    const skip = (page - 1) * limit

    const filter: { userId: string; isRead?: boolean } = { userId }
    if (typeof isRead === 'boolean') {
      filter.isRead = isRead
    }

    const [items, total, unreadCount] = await Promise.all([
      this.notificationModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean().exec(),
      this.notificationModel.countDocuments(filter).exec(),
      this.notificationModel.countDocuments({ userId, isRead: false }).exec(),
    ])

    const mappedItems = items.map((item) => ({
      ...item,
      _id: item._id.toString(),
      id: item._id.toString(),
    }))

    return {
      items: mappedItems,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        unreadCount,
      },
    }
  }

  /**
   * Đếm tổng số thông báo chưa đọc
   */
  async getUnreadCount(userId: string): Promise<{ unreadCount: number }> {
    const count = await this.notificationModel.countDocuments({ userId, isRead: false }).exec()
    return { unreadCount: count }
  }

  /**
   * Đánh dấu 1 thông báo là đã đọc bằng MongoDB ObjectId
   */
  async markAsRead(id: string, userId: string) {
    if (!isValidObjectId(id)) {
      throw new NotFoundException('ID thông báo không đúng định dạng ObjectId')
    }

    const updated = await this.notificationModel
      .findOneAndUpdate({ _id: id, userId }, { isRead: true, readAt: new Date() }, { new: true })
      .lean()
      .exec()

    if (!updated) {
      throw new NotFoundException('Thông báo không tồn tại hoặc không thuộc quyền sở hữu')
    }

    return {
      ...updated,
      _id: updated._id.toString(),
      id: updated._id.toString(),
    }
  }

  /**
   * Đánh dấu toàn bộ thông báo của user là đã đọc
   */
  async markAllAsRead(userId: string): Promise<{ updatedCount: number }> {
    const res = await this.notificationModel
      .updateMany({ userId, isRead: false }, { isRead: true, readAt: new Date() })
      .exec()

    return { updatedCount: res.modifiedCount }
  }
}
