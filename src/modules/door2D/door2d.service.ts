import { Injectable, NotFoundException } from '@nestjs/common'
import { DoorType, Prisma } from '@prisma/client'
import { PrismaService } from 'src/database/prisma.service'
import {
  Door2DComponentMeasurementDto,
  Door2DComponentPanelsDto,
  Door2DResponseDto,
  Door2DVariantComponentDto,
} from './dto/door2d.response.dto'

const DOOR_2D_SELECT = {
  id: true,
  projectId: true,
  code: true,
  doorType: true,
  openingDirection: true,
  rawWidth: true,
  rawHeight: true,
  numPanels: true,
  componentPanels: true,
  componentMeasurements: true,
  quantity: true,
  wallNotes: true,
  glassType: true,
  glassWidthTheory: true,
  glassHeightTheory: true,
  sashWidth: true,
  sashHeight: true,
  variantRule: {
    select: {
      variantKey: true,
      name: true,
      requiresMullionDimension: true,
      components: true,
    },
  },
} satisfies Prisma.DoorSelect

type DoorRow = Prisma.DoorGetPayload<{ select: typeof DOOR_2D_SELECT }>

const DOOR_TYPES: string[] = Object.values(DoorType)

function toNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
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
   * Chuẩn hóa componentMeasurements từ JSON:
   * dữ liệu đo cũ (trước khi có sash/glass/doorType) được fallback về 0/null thay vì undefined.
   */
  private toMeasurements(value: unknown): Door2DComponentMeasurementDto[] | null {
    if (!Array.isArray(value)) return null

    return value
      .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
      .map((item) => ({
        position: typeof item.position === 'string' ? item.position : '',
        doorType:
          typeof item.doorType === 'string' && DOOR_TYPES.includes(item.doorType) ? (item.doorType as DoorType) : null,
        rawWidth: toNumber(item.rawWidth),
        rawHeight: toNumber(item.rawHeight),
        glassWidthTheory: toNumber(item.glassWidthTheory),
        glassHeightTheory: toNumber(item.glassHeightTheory),
        sashWidth: toNumber(item.sashWidth),
        sashHeight: toNumber(item.sashHeight),
      }))
  }

  /** Chuyển Decimal -> number và ép kiểu các cột Json theo DTO */
  private toDto(d: DoorRow): Door2DResponseDto {
    return {
      id: d.id,
      projectId: d.projectId,
      code: d.code,
      doorType: d.doorType,
      openingDirection: d.openingDirection,
      rawWidth: Number(d.rawWidth),
      rawHeight: Number(d.rawHeight),
      numPanels: d.numPanels,
      componentPanels: d.componentPanels as unknown as Door2DComponentPanelsDto[] | null,
      componentMeasurements: this.toMeasurements(d.componentMeasurements),
      quantity: d.quantity,
      wallNotes: d.wallNotes,
      glassType: d.glassType,
      glassWidthTheory: Number(d.glassWidthTheory),
      glassHeightTheory: Number(d.glassHeightTheory),
      sashWidth: Number(d.sashWidth),
      sashHeight: Number(d.sashHeight),
      variantRule: d.variantRule
        ? {
            variantKey: d.variantRule.variantKey,
            name: d.variantRule.name,
            requiresMullionDimension: d.variantRule.requiresMullionDimension,
            components: d.variantRule.components as unknown as Door2DVariantComponentDto[] | null,
          }
        : null,
    }
  }
}
