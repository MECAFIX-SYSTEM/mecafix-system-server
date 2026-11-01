import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { HydratedDocument } from 'mongoose'

export type NotificationDocument = HydratedDocument<Notification>

export enum NotificationType {
  PROJECT_ASSIGNED = 'PROJECT_ASSIGNED',
  STATUS_CHANGED = 'STATUS_CHANGED',
  SURVEY_COMPLETED = 'SURVEY_COMPLETED',
  CUT_LIST_READY = 'CUT_LIST_READY',
  CUTTING_COMPLETED = 'CUTTING_COMPLETED',
  TASK_OVERDUE = 'TASK_OVERDUE',
  QC_REJECTED = 'QC_REJECTED',
  QC_PASSED = 'QC_PASSED',
  FRAME_ASSEMBLED = 'FRAME_ASSEMBLED',
  GLASS_ORDER_READY = 'GLASS_ORDER_READY',
  GLASS_DELIVERED = 'GLASS_DELIVERED',
  READY_TO_SHIP = 'READY_TO_SHIP',
  GENERAL = 'GENERAL',
}

@Schema({ timestamps: true, collection: 'notifications' })
export class Notification {
  @Prop({ required: true, index: true })
  userId: string // Khớp với ID dạng UUID của User trên Supabase Postgres

  @Prop({ required: true })
  title: string

  @Prop({ required: true })
  content: string

  @Prop({ required: true, enum: NotificationType, default: NotificationType.GENERAL })
  type: NotificationType

  @Prop({ default: null })
  referenceType?: string // Tên bảng liên quan: "Project" | "QcTicket" | "DoorCutItem"...

  @Prop({ default: null })
  referenceId?: string // ID của entity để client click mở chi tiết

  @Prop({ type: Object, default: {} })
  metadata?: Record<string, any>

  @Prop({ default: false, index: true })
  isRead: boolean

  @Prop({ default: null })
  readAt?: Date

  createdAt?: Date
  updatedAt?: Date
}

export const NotificationSchema = SchemaFactory.createForClass(Notification)

// Compound Index: Tối ưu cho query lấy danh sách chưa đọc & phân trang theo thời gian
NotificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 })
NotificationSchema.index({ userId: 1, createdAt: -1 })
