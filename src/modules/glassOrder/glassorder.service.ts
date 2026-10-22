import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { GlassOrderStatus, GlassType, Prisma, ProjectStatus, UserRole } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { PrismaService } from '../../database/prisma.service'
import { UpdateDoorGlassQuantityDto } from './dto/update-quantity-glass.dto'

const DOOR_SELECT = {
  id: true,
  code: true,
  glassType: true,
  glassWidthTheory: true,
  glassHeightTheory: true,
  componentMeasurements: true,
  glassStatus: true,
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

@Injectable()
export class GlassService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------------------
  // PUBLIC API
  // ---------------------------------------------------------------------------

  /**
   * Danh sách kích thước + số lượng kính theo từng bộ cửa (FE dùng để xuất Excel).
   * - SHOP_OWNER: xem tất cả trạng thái (PENDING, ORDERED, DELIVERED).
   * - QC_INSPECTOR: chỉ xem bộ cửa ORDERED và DELIVERED (chỉ đọc, không đồng bộ dữ liệu).
   */
  async getProjectGlass(projectId: string, role?: UserRole) {
    const project = await this.assertProjectReady(projectId)
    const isQc = role === UserRole.QC_INSPECTOR

    // Còn bộ cửa PENDING thì mới đồng bộ. Bộ cửa đã ORDERED/DELIVERED là dữ liệu đã chốt, không đụng tới.
    // QC chỉ xem dữ liệu đã chốt nên không kích hoạt đồng bộ ghi vào DB.
    if (!isQc) {
      const doorStatuses = await this.prisma.door.findMany({ where: { projectId }, select: { glassStatus: true } })
      const needSync = doorStatuses.length === 0 || doorStatuses.some((d) => d.glassStatus === GlassOrderStatus.PENDING)
      if (needSync) {
        await this.prisma.$transaction((tx) => this.syncItems(tx, projectId))
      }
    }

    return this.buildView(project, { hidePending: isQc })
  }

  /** Cập nhật số lượng kính cho 1 bộ cửa */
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
      // Validate theo trạng thái của CHÍNH bộ cửa này (Door.glassStatus), không dựa vào đơn của dự án
      const door = await tx.door.findUnique({ where: { id: doorId }, select: { code: true, glassStatus: true } })
      if (!door) throw new NotFoundException('Không tìm thấy bộ cửa')
      if (door.glassStatus !== GlassOrderStatus.PENDING) {
        throw new ConflictException(
          `Bộ cửa ${door.code} đã ở trạng thái ${door.glassStatus}, không thể thay đổi số lượng kính nữa`,
        )
      }

      await this.syncItems(tx, projectId)

      const current = await tx.doorGlassItem.findMany({ where: { projectId, doorId } })
      const validIds = new Set(current.map((i) => i.id))
      const invalid = updates.filter((u) => !validIds.has(u.glassItemId))
      if (invalid.length > 0) {
        throw new BadRequestException(
          `Tấm kính không thuộc bộ cửa này hoặc không còn tồn tại: ${invalid.map((i) => i.glassItemId).join(', ')}`,
        )
      }

      for (const u of updates) {
        await tx.doorGlassItem.update({ where: { id: u.glassItemId }, data: { quantity: u.quantity } })
      }

      // Bộ cửa nhập đủ số lượng -> Door.glassStatus = ORDERED (ghi vào DB)
      await this.refreshDoorStatuses(tx, projectId)

      // Đọc lại trạng thái từng bộ cửa từ DB: tất cả bộ không còn PENDING thì chốt đơn kính của dự án
      const doorStatuses = await tx.door.findMany({ where: { projectId }, select: { glassStatus: true } })
      const isComplete =
        doorStatuses.length > 0 && doorStatuses.every((d) => d.glassStatus !== GlassOrderStatus.PENDING)

      if (isComplete) {
        const items = await tx.doorGlassItem.findMany({
          where: { projectId },
          orderBy: [{ autoDoorLabel: 'asc' }, { componentPosition: 'asc' }],
        })

        const totalArea = items.reduce(
          (sum, i) => sum + (Number(i.widthMm) * Number(i.heightMm) * i.quantity) / 1_000_000,
          0,
        )

        const snapshot: Prisma.InputJsonArray = items.map((i): Prisma.InputJsonObject => ({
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

        await tx.glassOrder.update({
          where: { projectId },
          data: {
            status: GlassOrderStatus.ORDERED,
            totalAreaM2: new Decimal(round2(totalArea)),
            glassSpecsJson: snapshot,
          },
        })
      }

      const savedDoor = await tx.door.findUnique({ where: { id: doorId }, select: { glassStatus: true } })
      const savedOrder = await tx.glassOrder.findUnique({ where: { projectId }, select: { status: true } })
      return {
        isComplete,
        doorStatus: savedDoor?.glassStatus ?? GlassOrderStatus.PENDING,
        orderStatus: savedOrder?.status ?? GlassOrderStatus.PENDING,
      }
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: outcome.isComplete ? 'GLASS_ORDER_CONFIRMED' : 'UPDATE_GLASS_QUANTITY',
        targetEntity: 'Project',
        targetId: projectId,
        metaData: {
          doorId,
          updates: updates.map((u) => ({ glassItemId: u.glassItemId, quantity: u.quantity })),
          doorStatus: outcome.doorStatus,
          orderStatus: outcome.orderStatus,
        },
      },
    })

    // Người gọi PATCH luôn là SHOP_OWNER nên xem đầy đủ, không lọc
    const view = await this.buildView(project)
    return {
      message: outcome.isComplete
        ? 'Tất cả bộ cửa đã nhập đủ số lượng kính, đơn kính chuyển sang ORDERED'
        : 'Cập nhật số lượng kính thành công',
      ...view,
    }
  }

  /**
   * Đồng bộ DoorGlassItem theo số đo hiện tại của các bộ cửa còn PENDING:
   * - Thêm tấm kính mới (quantity = 0: chưa nhập)
   * - Cập nhật kích thước nếu số đo đổi (giữ nguyên quantity)
   * - Xóa tấm kính không còn tồn tại
   * - Đảm bảo có bản ghi GlassOrder (PENDING)
   * - Tính lại Door.glassStatus của từng bộ cửa
   * Bộ cửa đã ORDERED/DELIVERED được giữ nguyên, không đồng bộ lại.
   */
  private async syncItems(tx: Prisma.TransactionClient, projectId: string) {
    const allDoors = await tx.door.findMany({
      where: { projectId },
      select: DOOR_SELECT,
      orderBy: { code: 'asc' },
    })
    const doors = allDoors.filter((d) => d.glassStatus === GlassOrderStatus.PENDING)
    const pendingDoorIds = doors.map((d) => d.id)

    const expected = this.buildExpected(doors)
    const existing = await tx.doorGlassItem.findMany({
      where: { projectId, doorId: { in: pendingDoorIds } },
    })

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

    await tx.glassOrder.upsert({
      where: { projectId },
      update: {},
      create: { projectId, status: GlassOrderStatus.PENDING, glassSpecsJson: [] },
    })

    // Số đo đổi / có tấm kính mới (quantity = 0) / dữ liệu cũ đã đủ số lượng -> cập nhật lại trạng thái từng bộ cửa
    await this.refreshDoorStatuses(tx, projectId)
  }

  /**
   * Tính lại Door.glassStatus của các bộ cửa còn PENDING:
   * - Có tấm kính và tất cả quantity >= 1 -> ORDERED
   * - Ngược lại giữ PENDING
   * Bộ cửa đã ORDERED/DELIVERED không bị đổi trạng thái.
   */
  private async refreshDoorStatuses(tx: Prisma.TransactionClient, projectId: string) {
    const [doors, items] = await Promise.all([
      tx.door.findMany({
        where: { projectId, glassStatus: GlassOrderStatus.PENDING },
        select: { id: true },
      }),
      tx.doorGlassItem.findMany({ where: { projectId }, select: { doorId: true, quantity: true } }),
    ])

    const quantitiesByDoor = new Map<string, number[]>()
    for (const item of items) {
      const list = quantitiesByDoor.get(item.doorId) ?? []
      list.push(item.quantity)
      quantitiesByDoor.set(item.doorId, list)
    }

    const toOrdered = doors
      .filter((d) => {
        const quantities = quantitiesByDoor.get(d.id) ?? []
        return quantities.length > 0 && quantities.every((q) => q > 0)
      })
      .map((d) => d.id)

    if (toOrdered.length > 0) {
      await tx.door.updateMany({
        where: { id: { in: toOrdered } },
        data: { glassStatus: GlassOrderStatus.ORDERED },
      })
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
   * Dựng dữ liệu trả về cho FE. Trạng thái từng bộ lấy trực tiếp từ Door.glassStatus.
   * @param options.hidePending true = ẩn các bộ cửa PENDING, chỉ giữ ORDERED và DELIVERED (dành cho QC_INSPECTOR)
   */
  private async buildView(project: { id: string; code: string }, options: { hidePending?: boolean } = {}) {
    const projectId = project.id
    const [allDoors, allItems, order] = await Promise.all([
      this.prisma.door.findMany({
        where: { projectId },
        select: { id: true, code: true, doorType: true, quantity: true, glassStatus: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.doorGlassItem.findMany({
        where: { projectId },
        orderBy: [{ autoDoorLabel: 'asc' }, { componentPosition: 'asc' }],
      }),
      this.prisma.glassOrder.findUnique({ where: { projectId }, select: { status: true } }),
    ])

    // QC chỉ thấy bộ cửa ORDERED/DELIVERED, kính của bộ PENDING bị loại hoàn toàn khỏi kết quả
    const doors = options.hidePending ? allDoors.filter((d) => d.glassStatus !== GlassOrderStatus.PENDING) : allDoors
    const visibleDoorIds = new Set(doors.map((d) => d.id))
    const items = options.hidePending ? allItems.filter((i) => visibleDoorIds.has(i.doorId)) : allItems

    const itemsByDoor = new Map<string, typeof items>()
    for (const item of items) {
      const list = itemsByDoor.get(item.doorId) ?? []
      list.push(item)
      itemsByDoor.set(item.doorId, list)
    }

    const totalAreaM2 = items.reduce(
      (sum, i) => sum + (Number(i.widthMm) * Number(i.heightMm) * i.quantity) / 1_000_000,
      0,
    )
    const missingQuantityCount = items.filter((i) => i.quantity <= 0).length
    const unmeasuredDoors = doors.filter((d) => !itemsByDoor.has(d.id)).map((d) => d.code)

    return {
      projectId,
      projectCode: project.code,
      orderStatus: order?.status ?? GlassOrderStatus.PENDING,
      summary: {
        totalDoors: doors.length,
        orderedDoors: doors.filter((d) => d.glassStatus !== GlassOrderStatus.PENDING).length,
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
        glassStatus: door.glassStatus,
        isOrdered: door.glassStatus !== GlassOrderStatus.PENDING,
        glasses: (itemsByDoor.get(door.id) ?? []).map((i) => ({
          id: i.id,
          glassLabel: i.glassLabel,
          position: i.componentPosition,
          glassType: i.glassType,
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
