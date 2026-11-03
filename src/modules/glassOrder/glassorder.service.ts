import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common'
import { GlassOrderStatus, GlassType, Prisma, ProjectStatus, QcItemStatus, QcStage, UserRole } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { PrismaService } from '../../database/prisma.service'
import { UpdateDoorGlassQuantityDto } from './dto/update-quantity-glass.dto'
import { NotificationsService } from '../notifications/notifications.service'

const DOOR_SELECT = {
  id: true,
  code: true,
  glassType: true,
  glassWidthTheory: true,
  glassHeightTheory: true,
  componentMeasurements: true,
} satisfies Prisma.DoorSelect

type DoorRow = Prisma.DoorGetPayload<{ select: typeof DOOR_SELECT }>

interface GlassComponent {
  position: string
  glassWidthTheory: number
  glassHeightTheory: number
}

interface ExpectedGlass {
  doorId: string
  doorCode: string
  componentPosition: string
  glassType: GlassType
  widthMm: number
  heightMm: number
  glassLabel: string
}

/** 1 thay đổi số lượng đã áp dụng (dùng cho audit log) */
interface QuantityChange {
  glassItemId: string
  glassLabel: string
  status: GlassOrderStatus
  quantityBefore: number
  quantityAfter: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readGlassComponents(value: unknown): GlassComponent[] {
  if (!Array.isArray(value)) return []
  const items: unknown[] = value

  return items.filter(
    (item): item is GlassComponent =>
      isRecord(item) &&
      typeof item.position === 'string' &&
      typeof item.glassWidthTheory === 'number' &&
      item.glassWidthTheory > 0 &&
      typeof item.glassHeightTheory === 'number' &&
      item.glassHeightTheory > 0,
  )
}

const round2 = (n: number) => Math.round(n * 100) / 100
const itemKey = (doorId: string, position: string | null) => `${doorId}::${position ?? ''}`

type GlassQcTicket = {
  id: string
  isPassed: boolean
  failReason: string | null
  checkItems: Prisma.JsonValue
  evidenceImages: Prisma.JsonValue
  createdAt: Date
  inspector: { id: string; fullName: string; phone: string | null }
}

type GlassQcState = {
  qcStatus: QcItemStatus
  failReason: string | null
  qcTickets: Array<
    Omit<GlassQcTicket, 'checkItems' | 'evidenceImages'> & { checkItems: unknown; evidenceImages: unknown }
  >
}

function buildLatestGlassQcStates(tickets: GlassQcTicket[]): Map<string, GlassQcState> {
  const states = new Map<string, GlassQcState>()

  for (const ticket of tickets) {
    if (!isRecord(ticket.checkItems) || !Array.isArray(ticket.checkItems.glasses)) continue
    const glassEntries = ticket.checkItems.glasses
    for (const value of glassEntries) {
      if (!isRecord(value)) continue
      const glassItemId = value.glassItemId
      const isPassed = value.isPassed
      if (typeof glassItemId !== 'string' || typeof isPassed !== 'boolean') continue
      const itemFailReason = typeof value.failReason === 'string' ? value.failReason : null
      const state = states.get(glassItemId)
      const evidenceKeys = Array.isArray(value.evidenceKeys)
        ? value.evidenceKeys.filter((key): key is string => typeof key === 'string')
        : null
      const evidenceImages = evidenceKeys ?? (glassEntries.length === 1 ? ticket.evidenceImages : [])
      const qcTicket = {
        id: ticket.id,
        isPassed: ticket.isPassed,
        failReason: isPassed ? null : (itemFailReason ?? (glassEntries.length === 1 ? ticket.failReason : null)),
        checkItems: { glasses: [value] },
        evidenceImages,
        createdAt: ticket.createdAt,
        inspector: ticket.inspector,
      }

      if (state) {
        state.qcTickets.push(qcTicket)
        continue
      }

      states.set(glassItemId, {
        qcStatus: isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
        failReason: isPassed ? null : qcTicket.failReason,
        qcTickets: [qcTicket],
      })
    }
  }

  return states
}

@Injectable()
export class GlassService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // PUBLIC API
  // ---------------------------------------------------------------------------

  /**
   * Danh sách kích thước + số lượng kính theo từng bộ cửa (FE dùng để xuất Excel).
   * Trạng thái lấy từ DoorGlassItem.status.
   * - SHOP_OWNER: xem tất cả trạng thái (PENDING, ORDERED, DELIVERED), có đồng bộ kích thước.
   * - QC_INSPECTOR: chỉ xem tấm kính ORDERED và DELIVERED, chỉ đọc (không ghi DB).
   */
  async getProjectGlass(projectId: string, role?: UserRole) {
    const project = await this.assertProjectReady(projectId)
    const isQc = role === UserRole.QC_INSPECTOR

    // QC chỉ xem dữ liệu đã chốt nên không kích hoạt đồng bộ ghi vào DB.
    if (!isQc) {
      await this.prisma.$transaction((tx) => this.syncItems(tx, projectId))
    }

    return this.buildView(project, { hidePending: isQc })
  }

  /**
   * Cập nhật số lượng kính cho 1 bộ cửa.
   *   - PENDING: sửa được; khi cả bộ đủ số lượng thì chuyển ORDERED.
   *   - ORDERED: sửa được, GIỮ NGUYÊN trạng thái ORDERED (chỉ đổi số lượng).
   *   - DELIVERED: không cho sửa.
   */
  async updateDoorQuantities(doorId: string, dto: UpdateDoorGlassQuantityDto, userId: string) {
    const door = await this.prisma.door.findUnique({ where: { id: doorId }, select: { id: true, projectId: true } })
    if (!door) throw new NotFoundException('Không tìm thấy bộ cửa')

    const ids = dto.glasses.map((g) => g.glassItemId)
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('glassItemId bị trùng lặp trong danh sách')
    }

    return this.applyUpdates(
      door.projectId,
      door.id,
      dto.glasses.map(({ glassItemId, quantity }) => ({ glassItemId, quantity })),
      userId,
    )
  }

  // ---------------------------------------------------------------------------
  // CORE
  // ---------------------------------------------------------------------------

  private async applyUpdates(
    projectId: string,
    doorId: string,
    updates: { glassItemId: string; quantity: number }[],
    userId: string,
  ) {
    const project = await this.assertProjectReady(projectId)

    const outcome = await this.prisma.$transaction(async (tx) => {
      const door = await tx.door.findUnique({ where: { id: doorId }, select: { code: true } })
      if (!door) throw new NotFoundException('Không tìm thấy bộ cửa')

      // Đồng bộ kích thước mới nhất (bộ cửa đã có tấm ORDERED/DELIVERED được bỏ qua nên kích thước đã đặt giữ nguyên)
      await this.syncItems(tx, projectId)

      const current = await tx.doorGlassItem.findMany({ where: { projectId, doorId } })
      const currentById = new Map(current.map((i) => [i.id, i]))
      const invalid = updates.filter((u) => !currentById.has(u.glassItemId))
      if (invalid.length > 0) {
        throw new BadRequestException(
          `Tấm kính không thuộc bộ cửa này hoặc không còn tồn tại: ${invalid.map((i) => i.glassItemId).join(', ')}`,
        )
      }

      // DELIVERED thì khóa: không cho sửa số lượng. Có 1 tấm DELIVERED trong request là từ chối cả request
      const deliveredItems = updates
        .map((u) => currentById.get(u.glassItemId))
        .filter((i): i is NonNullable<typeof i> => !!i && i.status === GlassOrderStatus.DELIVERED)
      if (deliveredItems.length > 0) {
        throw new ConflictException(
          `Các tấm kính đã DELIVERED, không thể thay đổi số lượng nữa: ${deliveredItems
            .map((i) => i.glassLabel)
            .join(', ')}`,
        )
      }

      // Chỉ đổi số lượng, KHÔNG đổi status (PENDING giữ PENDING, ORDERED giữ ORDERED)
      const changes: QuantityChange[] = []
      for (const u of updates) {
        const item = currentById.get(u.glassItemId)
        // Điều kiện status != DELIVERED: nếu QC vừa duyệt giao xong giữa chừng thì báo xung đột, rollback
        const result = await tx.doorGlassItem.updateMany({
          where: { id: u.glassItemId, projectId, doorId, status: { not: GlassOrderStatus.DELIVERED } },
          data: { quantity: u.quantity },
        })
        if (result.count !== 1) {
          throw new ConflictException(
            `Tấm kính ${item.glassLabel} vừa đổi trạng thái (đã DELIVERED), hãy tải lại và thử lại`,
          )
        }
        changes.push({
          glassItemId: u.glassItemId,
          glassLabel: item.glassLabel,
          status: item.status,
          quantityBefore: item.quantity,
          quantityAfter: u.quantity,
        })
      }

      // Tất cả tấm kính của bộ cửa đã có số lượng -> các tấm PENDING của bộ chuyển PENDING -> ORDERED.
      // Tấm ORDERED không bị đụng tới (updateMany chỉ lọc status PENDING).
      const afterUpdate = await tx.doorGlassItem.findMany({
        where: { projectId, doorId },
        select: { quantity: true },
      })
      const doorFilled = afterUpdate.length > 0 && afterUpdate.every((i) => i.quantity > 0)
      if (doorFilled) {
        await tx.doorGlassItem.updateMany({
          where: { projectId, doorId, status: GlassOrderStatus.PENDING },
          data: { status: GlassOrderStatus.ORDERED },
        })
      }

      // Toàn dự án: mọi bộ cửa đã có kính và không còn tấm PENDING -> chốt snapshot đơn kính
      const [doorCount, items, existingOrder] = await Promise.all([
        tx.door.count({ where: { projectId } }),
        tx.doorGlassItem.findMany({
          where: { projectId },
          orderBy: [{ autoDoorLabel: 'asc' }, { componentPosition: 'asc' }],
        }),
        tx.glassOrder.findUnique({ where: { projectId }, select: { id: true } }),
      ])
      const doorsWithItems = new Set(items.map((i) => i.doorId)).size
      const isComplete =
        doorCount > 0 && doorsWithItems === doorCount && items.every((i) => i.status !== GlassOrderStatus.PENDING)

      // Đã có đơn kính rồi mà số lượng đổi thì phải cập nhật lại snapshot (không chờ isComplete)
      if (isComplete || existingOrder) {
        const snapshotItems = items.filter((i) => i.status !== GlassOrderStatus.PENDING)
        const totalArea = snapshotItems.reduce(
          (sum, i) => sum + (Number(i.widthMm) * Number(i.heightMm) * i.quantity) / 1_000_000,
          0,
        )

        const snapshot: Prisma.InputJsonArray = snapshotItems.map((i): Prisma.InputJsonObject => ({
          id: i.id,
          doorId: i.doorId,
          autoDoorLabel: i.autoDoorLabel,
          glassLabel: i.glassLabel,
          componentPosition: i.componentPosition,
          glassType: i.glassType,
          widthMm: Number(i.widthMm),
          heightMm: Number(i.heightMm),
          quantity: i.quantity,
        }))

        await tx.glassOrder.upsert({
          where: { projectId },
          update: { totalAreaM2: new Decimal(round2(totalArea)), glassSpecsJson: snapshot },
          create: { projectId, totalAreaM2: new Decimal(round2(totalArea)), glassSpecsJson: snapshot },
        })
      }

      const orderedChanged = changes.some(
        (c) => c.status === GlassOrderStatus.ORDERED && c.quantityBefore !== c.quantityAfter,
      )

      return {
        isComplete,
        // Chỉ "chốt đơn" ở lần đầu (chưa có GlassOrder); các lần sửa số lượng sau đó thì không
        newlyConfirmed: isComplete && !existingOrder,
        doorFilled,
        orderedChanged,
        changes,
      }
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: outcome.newlyConfirmed
          ? 'GLASS_ORDER_CONFIRMED'
          : outcome.orderedChanged
            ? 'UPDATE_ORDERED_GLASS_QUANTITY'
            : 'UPDATE_GLASS_QUANTITY',
        targetEntity: 'Project',
        targetId: projectId,
        metaData: {
          doorId,
          updates: outcome.changes.map((c) => ({
            glassItemId: c.glassItemId,
            glassLabel: c.glassLabel,
            status: c.status,
            quantityBefore: c.quantityBefore,
            quantityAfter: c.quantityAfter,
          })),
          doorOrdered: outcome.doorFilled,
          orderConfirmed: outcome.isComplete,
        },
      },
    })

    // Chỉ thông báo lần đầu chốt đơn kính, sửa số lượng kính ORDERED không bắn lại
    if (outcome.newlyConfirmed) {
      void this.notificationsService?.notifyGlassOrderConfirmed(project.code, projectId).catch(() => undefined)
    }

    // Người gọi PATCH luôn là SHOP_OWNER nên xem đầy đủ, không lọc
    const view = await this.buildView(project)
    return {
      message: outcome.newlyConfirmed
        ? 'Tất cả bộ cửa đã nhập đủ số lượng kính, đơn kính chuyển sang ORDERED'
        : outcome.orderedChanged
          ? 'Đã cập nhật số lượng kính (kính đã đặt vẫn giữ trạng thái ORDERED)'
          : outcome.doorFilled
            ? 'Bộ cửa đã nhập đủ số lượng kính, chuyển sang ORDERED'
            : 'Cập nhật số lượng kính thành công',
      ...view,
    }
  }

  /**
   * Đồng bộ DoorGlassItem theo số đo hiện tại của các bộ cửa CHƯA khóa:
   * - Bộ cửa có tấm kính ORDERED/DELIVERED (DoorGlassItem.status) = đã chốt kích thước, giữ nguyên
   *   (số lượng của tấm ORDERED vẫn sửa được qua applyUpdates, nhưng kích thước/nhãn không đổi).
   * - Thêm tấm kính mới (status PENDING, quantity = 0)
   * - Cập nhật kích thước nếu số đo đổi (giữ nguyên quantity)
   * - Xóa tấm kính PENDING không còn tồn tại (kể cả của bộ cửa đã bị xóa)
   */
  private async syncItems(tx: Prisma.TransactionClient, projectId: string) {
    const [doors, allItems] = await Promise.all([
      tx.door.findMany({ where: { projectId }, select: DOOR_SELECT, orderBy: { code: 'asc' } }),
      tx.doorGlassItem.findMany({ where: { projectId } }),
    ])

    const doorIds = new Set(doors.map((d) => d.id))
    const lockedDoorIds = new Set(allItems.filter((i) => i.status !== GlassOrderStatus.PENDING).map((i) => i.doorId))

    const syncDoors = doors.filter((d) => !lockedDoorIds.has(d.id))
    const syncDoorIds = new Set(syncDoors.map((d) => d.id))

    // Tấm PENDING của bộ cửa cần sync, hoặc của bộ cửa đã bị xóa
    const existing = allItems.filter(
      (i) => i.status === GlassOrderStatus.PENDING && (syncDoorIds.has(i.doorId) || !doorIds.has(i.doorId)),
    )

    const expected = this.buildExpected(syncDoors)
    const expectedKeys = new Set(expected.map((e) => itemKey(e.doorId, e.componentPosition)))
    const existingMap = new Map(existing.map((i) => [itemKey(i.doorId, i.componentPosition), i]))

    const staleIds = existing.filter((i) => !expectedKeys.has(itemKey(i.doorId, i.componentPosition))).map((i) => i.id)
    if (staleIds.length > 0) {
      await tx.doorGlassItem.deleteMany({ where: { id: { in: staleIds } } })
    }

    for (const e of expected) {
      const cur = existingMap.get(itemKey(e.doorId, e.componentPosition))
      if (!cur) {
        await tx.doorGlassItem.create({
          data: {
            projectId,
            doorId: e.doorId,
            autoDoorLabel: e.doorCode,
            glassLabel: e.glassLabel,
            componentPosition: e.componentPosition,
            glassType: e.glassType,
            widthMm: new Decimal(e.widthMm),
            heightMm: new Decimal(e.heightMm),
            quantity: 0,
            status: GlassOrderStatus.PENDING,
          },
        })
      } else if (
        Number(cur.widthMm) !== e.widthMm ||
        Number(cur.heightMm) !== e.heightMm ||
        cur.glassType !== e.glassType ||
        cur.glassLabel !== e.glassLabel ||
        cur.autoDoorLabel !== e.doorCode
      ) {
        await tx.doorGlassItem.update({
          where: { id: cur.id },
          data: {
            autoDoorLabel: e.doorCode,
            glassLabel: e.glassLabel,
            glassType: e.glassType,
            widthMm: new Decimal(e.widthMm),
            heightMm: new Decimal(e.heightMm),
          },
        })
      }
    }
  }

  private buildExpected(doors: DoorRow[]): ExpectedGlass[] {
    const result: ExpectedGlass[] = []

    for (const door of doors) {
      const components = readGlassComponents(door.componentMeasurements)

      if (components.length > 0) {
        for (const c of components) {
          result.push({
            doorId: door.id,
            doorCode: door.code,
            componentPosition: c.position,
            glassType: door.glassType,
            widthMm: c.glassWidthTheory,
            heightMm: c.glassHeightTheory,
            glassLabel: c.position.toUpperCase() === 'SINGLE' ? `K-${door.code}` : `K-${door.code}-${c.position}`,
          })
        }
        continue
      }

      const w = Number(door.glassWidthTheory)
      const h = Number(door.glassHeightTheory)
      if (w > 0 && h > 0) {
        result.push({
          doorId: door.id,
          doorCode: door.code,
          componentPosition: 'SINGLE',
          glassType: door.glassType,
          widthMm: w,
          heightMm: h,
          glassLabel: `K-${door.code}`,
        })
      }
    }

    return result
  }

  /**
   * Dựng dữ liệu trả về cho FE, kèm kết quả QC mới nhất theo từng tấm kính.
   * @param options.hidePending true = chỉ giữ tấm kính ORDERED và DELIVERED (dành cho QC_INSPECTOR)
   */
  private async buildView(project: { id: string; code: string }, options: { hidePending?: boolean } = {}) {
    const projectId = project.id
    const [allDoors, allItems, qcTickets] = await Promise.all([
      this.prisma.door.findMany({
        where: { projectId },
        select: { id: true, code: true, doorType: true, quantity: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.doorGlassItem.findMany({
        where: { projectId },
        orderBy: [{ autoDoorLabel: 'asc' }, { componentPosition: 'asc' }],
      }),
      this.prisma.qcTicket.findMany({
        where: { projectId, stage: QcStage.GLASS_INSPECTION },
        include: { inspector: { select: { id: true, fullName: true, phone: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ])
    const glassQcStates = buildLatestGlassQcStates(qcTickets)

    // QC chỉ thấy tấm ORDERED/DELIVERED, tấm PENDING bị loại hoàn toàn khỏi kết quả
    const items = options.hidePending ? allItems.filter((i) => i.status !== GlassOrderStatus.PENDING) : allItems

    const itemsByDoor = new Map<string, typeof items>()
    for (const item of items) {
      const list = itemsByDoor.get(item.doorId) ?? []
      list.push(item)
      itemsByDoor.set(item.doorId, list)
    }

    // QC: bỏ hẳn các bộ cửa không có tấm kính nào hiển thị được
    const doors = options.hidePending ? allDoors.filter((d) => itemsByDoor.has(d.id)) : allDoors

    const totalAreaM2 = items.reduce(
      (sum, i) => sum + (Number(i.widthMm) * Number(i.heightMm) * i.quantity) / 1_000_000,
      0,
    )
    const missingQuantityCount = items.filter((i) => i.quantity <= 0).length
    const unmeasuredDoors = doors.filter((d) => !itemsByDoor.has(d.id)).map((d) => d.code)

    return {
      projectId,
      projectCode: project.code,
      summary: {
        totalDoors: doors.length,
        totalGlassPieces: items.length,
        totalQuantity: items.reduce((sum, i) => sum + i.quantity, 0),
        totalAreaM2: round2(totalAreaM2),
        missingQuantityCount,
        unmeasuredDoors,
        allQuantitiesSet: items.length > 0 && missingQuantityCount === 0 && unmeasuredDoors.length === 0,
      },
      doors: doors.map((door) => ({
        doorId: door.id,
        doorCode: door.code,
        doorType: door.doorType,
        // Trạng thái chỉ nằm ở từng tấm kính: DoorGlassItem.status
        glasses: (itemsByDoor.get(door.id) ?? []).map((i) => ({
          id: i.id,
          glassLabel: i.glassLabel,
          position: i.componentPosition,
          glassType: i.glassType,
          status: i.status,
          // PENDING/ORDERED sửa được số lượng, DELIVERED thì khóa
          canEditQuantity: i.status !== GlassOrderStatus.DELIVERED,
          qcStatus: glassQcStates.get(i.id)?.qcStatus ?? QcItemStatus.PENDING,
          failReason: glassQcStates.get(i.id)?.failReason ?? null,
          qcTickets: glassQcStates.get(i.id)?.qcTickets ?? [],
          widthMm: Number(i.widthMm),
          heightMm: Number(i.heightMm),
          quantity: i.quantity,
          areaM2: round2((Number(i.widthMm) * Number(i.heightMm) * i.quantity) / 1_000_000),
        })),
      })),
    }
  }

  private async assertProjectReady(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, status: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status === ProjectStatus.SURVEYING) {
      throw new BadRequestException('Công trình chưa khảo sát xong, chưa thể chốt số lượng kính')
    }
    return project
  }
}
