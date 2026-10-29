import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, isValidObjectId } from 'mongoose'
import { NotificationsGateway } from './notifications.gateway'
import { Notification, NotificationDocument } from './schemas/notification.schema'
import { CreateNotificationDto } from './dto/create-notification.dto'
import { QueryNotificationDto } from './dto/query-notification.dto'
import { UserRole } from '@prisma/client'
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
