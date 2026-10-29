import { Injectable, NotFoundException } from '@nestjs/common'
import { DoorType, Prisma, ProjectStatus } from '@prisma/client'
import { PrismaService } from 'src/database/prisma.service'
import { buildCutItems } from '../doorCutItem/cut-item-builder'
import {
  Door2DAluminumDto,
  Door2DAluminumItemDto,
  Door2DComponentDto,
  Door2DResponseDto,
} from './dto/door2d.response.dto'

const DOOR_2D_SELECT = {
  id: true,
  projectId: true,
  code: true,
  doorType: true,
  rawWidth: true,
  rawHeight: true,
  sashWidth: true,
  sashHeight: true,
  glassWidthTheory: true,
  glassHeightTheory: true,
  componentMeasurements: true,
  project: { select: { status: true } },
  variantRule: {
    select: {
      variantKey: true,
      name: true,
      components: true,
    },
  },
} satisfies Prisma.DoorSelect

type DoorRow = Prisma.DoorGetPayload<{ select: typeof DOOR_2D_SELECT }>

const DOOR_TYPES: string[] = Object.values(DoorType)

/** Thứ tự khoang khi hiển thị: cửa đơn (null) trước, rồi từ trên xuống dưới / trái sang phải */
const POSITION_ORDER: Record<string, number> = { TOP: 0, LEFT: 1, CENTER: 2, RIGHT: 3, BOTTOM: 4 }
const UNKNOWN_ORDER = 9

/** Khung bao trước (đứng rồi ngang), cánh sau (đứng rồi ngang) */
function partRank(partName: string): number {
  if (partName.startsWith('Khung bao đứng')) return 0
  if (partName.startsWith('Khung bao ngang')) return 1
  if (partName.startsWith('Cánh đứng')) return 2
  if (partName.startsWith('Cánh ngang')) return 3
  return UNKNOWN_ORDER
}

function positionRank(position: string | null): number {
  if (position === null) return -1
  return POSITION_ORDER[position.toUpperCase()] ?? UNKNOWN_ORDER
}

interface VariantComponent {
  position: string
  doorType: DoorType
}

function toNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isDoorType(value: unknown): value is DoorType {
  return typeof value === 'string' && DOOR_TYPES.includes(value)
}

function isVariantComponent(value: unknown): value is VariantComponent {
  return isRecord(value) && typeof value.position === 'string' && isDoorType(value.doorType)
}

@Injectable()
export class Door2dService {
  constructor(private readonly prisma: PrismaService) {}

  async getDoor(doorId: string): Promise<Door2DResponseDto> {
    const door = await this.prisma.door.findUnique({
      where: { id: doorId },
      select: DOOR_2D_SELECT,
    })
    if (!door) throw new NotFoundException('Không tìm thấy bộ cửa')

    const aluminumByDoor = await this.loadAluminumByDoor(door.projectId, door.project.status)
    return this.toDto(door, aluminumByDoor.get(door.id) ?? null)
  }

  async getProjectDoors(projectId: string): Promise<Door2DResponseDto[]> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, status: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy công trình')

    const doors = await this.prisma.door.findMany({
      where: { projectId },
      select: DOOR_2D_SELECT,
      orderBy: { code: 'asc' },
    })

    // Bóc tách 1 lần cho cả dự án rồi chia theo doorId
    const aluminumByDoor = await this.loadAluminumByDoor(projectId, project.status)
    return doors.map((d) => this.toDto(d, aluminumByDoor.get(d.id) ?? null))
  }

  /**
   * Bóc tách nhôm của TOÀN BỘ cửa trong dự án, gom theo doorId.
   *   - SURVEYING: chưa đo đủ nên không có.
   *   - QUOTED: tính tại chỗ bằng buildCutItems (xem trước, không ghi DB).
   *   - Từ PRODUCTION_CONFIRMED: đọc DoorCutItem đã lưu (kèm trạng thái cắt / QC / ráp).
   */
  private async loadAluminumByDoor(projectId: string, status: ProjectStatus): Promise<Map<string, Door2DAluminumDto>> {
    if (status === ProjectStatus.SURVEYING) return new Map()

    const rowsByDoor = new Map<string, Door2DAluminumItemDto[]>()
    const push = (doorId: string, item: Door2DAluminumItemDto) => {
      const list = rowsByDoor.get(doorId)
      if (list) list.push(item)
      else rowsByDoor.set(doorId, [item])
    }

    const isPreview = status === ProjectStatus.QUOTED

    if (isPreview) {
      let items: Prisma.DoorCutItemCreateManyInput[]
      try {
        items = await buildCutItems(this.prisma, projectId)
      } catch {
        // Thiếu số đo / thiếu cây nhôm trong danh mục: chưa bóc tách được, FE hiện "chưa có dữ liệu"
        return new Map()
      }
      for (const item of items) {
        push(item.doorId, {
          id: null,
          pieceLabel: item.pieceLabel,
          partName: item.partName,
          componentPosition: item.componentPosition ?? null,
          profileCode: item.profileCode,
          profileName: item.profileName,
          cutLengthMm: Number(item.cutLengthMm),
          cutAngleLeft: item.cutAngleLeft ?? 45,
          cutAngleRight: item.cutAngleRight ?? 45,
          quantity: item.quantity,
          isCut: null,
          qcStatus: null,
          isAssembled: null,
        })
      }
    } else {
      const items = await this.prisma.doorCutItem.findMany({ where: { projectId } })
      for (const item of items) {
        push(item.doorId, {
          id: item.id,
          pieceLabel: item.pieceLabel,
          partName: item.partName,
          componentPosition: item.componentPosition,
          profileCode: item.profileCode,
          profileName: item.profileName,
          cutLengthMm: Number(item.cutLengthMm),
          cutAngleLeft: item.cutAngleLeft,
          cutAngleRight: item.cutAngleRight,
          quantity: item.quantity,
          isCut: item.isCut,
          qcStatus: item.qcStatus,
          isAssembled: item.isAssembled,
        })
      }
    }

    const result = new Map<string, Door2DAluminumDto>()
    for (const [doorId, items] of rowsByDoor) {
      result.set(doorId, this.toAluminumDto(items, isPreview))
    }
    return result
  }

  private toAluminumDto(items: Door2DAluminumItemDto[], isPreview: boolean): Door2DAluminumDto {
    // Cùng 1 thứ tự cho bản xem trước và bản đã lưu
    const sorted = [...items].sort(
      (a, b) =>
        positionRank(a.componentPosition) - positionRank(b.componentPosition) ||
        partRank(a.partName) - partRank(b.partName) ||
        a.pieceLabel.localeCompare(b.pieceLabel),
    )

    const byProfile = new Map<string, { profileCode: string; profileName: string; totalPieces: number }>()
    for (const item of sorted) {
      const stat = byProfile.get(item.profileCode) ?? {
        profileCode: item.profileCode,
        profileName: item.profileName,
        totalPieces: 0,
      }
      stat.totalPieces += item.quantity
      byProfile.set(item.profileCode, stat)
    }

    return {
      isPreview,
      totalPieces: sorted.reduce((sum, item) => sum + item.quantity, 0),
      profiles: [...byProfile.values()].sort((a, b) => a.profileCode.localeCompare(b.profileCode)),
      items: sorted,
    }
  }

  /**
   * Chuẩn hóa componentMeasurements (JSON) -> position, doorType, phủ bì, cánh, kính.
   * Nếu measurement thiếu doorType thì lấy từ variantRule.components theo position.
   */
  private toComponents(measurements: unknown, variantComponents: unknown): Door2DComponentDto[] | null {
    if (!Array.isArray(measurements) || measurements.length === 0) return null
    const items: unknown[] = measurements

    const typeByPosition = new Map<string, DoorType>()
    if (Array.isArray(variantComponents)) {
      const comps: unknown[] = variantComponents
      for (const c of comps) {
        if (isVariantComponent(c)) {
          typeByPosition.set(c.position, c.doorType)
        }
      }
    }

    return items.filter(isRecord).map((item) => {
      const position = typeof item.position === 'string' ? item.position : ''
      const doorType = isDoorType(item.doorType) ? item.doorType : (typeByPosition.get(position) ?? null)

      return {
        position,
        doorType,
        rawWidth: toNumber(item.rawWidth),
        rawHeight: toNumber(item.rawHeight),
        sashWidth: toNumber(item.sashWidth),
        sashHeight: toNumber(item.sashHeight),
        glassWidth: toNumber(item.glassWidthTheory),
        glassHeight: toNumber(item.glassHeightTheory),
      }
    })
  }

  private toDto(d: DoorRow, aluminum: Door2DAluminumDto | null): Door2DResponseDto {
    return {
      id: d.id,
      code: d.code,
      variantKey: d.variantRule?.variantKey ?? null,
      variantName: d.variantRule?.name ?? null,
      doorType: d.doorType,
      rawWidth: Number(d.rawWidth),
      rawHeight: Number(d.rawHeight),
      sashWidth: Number(d.sashWidth),
      sashHeight: Number(d.sashHeight),
      glassWidth: Number(d.glassWidthTheory),
      glassHeight: Number(d.glassHeightTheory),
      components: this.toComponents(d.componentMeasurements, d.variantRule?.components),
      aluminum,
    }
  }
}
