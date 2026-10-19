import { Injectable, NotFoundException } from '@nestjs/common'
import { DoorType, Prisma } from '@prisma/client'
import { PrismaService } from 'src/database/prisma.service'
import { Door2DComponentDto, Door2DResponseDto } from './dto/door2d.response.dto'

const DOOR_2D_SELECT = {
  id: true,
  code: true,
  doorType: true,
  rawWidth: true,
  rawHeight: true,
  sashWidth: true,
  sashHeight: true,
  glassWidthTheory: true, // MỚI
  glassHeightTheory: true, // MỚI
  componentMeasurements: true,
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

    return this.toDto(door)
  }

  async getProjectDoors(projectId: string): Promise<Door2DResponseDto[]> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy công trình')

    const doors = await this.prisma.door.findMany({
      where: { projectId },
      select: DOOR_2D_SELECT,
      orderBy: { code: 'asc' },
    })
    return doors.map((d) => this.toDto(d))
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

  private toDto(d: DoorRow): Door2DResponseDto {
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
    }
  }
}
