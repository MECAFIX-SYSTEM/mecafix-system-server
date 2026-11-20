/**
 * cut-item-builder.ts - BÓC TÁCH SỐ ĐO CÁC BỘ CỬA THÀNH DANH SÁCH THANH NHÔM CẦN CẮT
 *
 * Nguồn dữ liệu: Door (đã đo, đã chạy công thức) + DoorVariantRule + ProfileProductionRule.
 * Với MỖI component (khoang) của bộ cửa:
 *   - Cây KHUNG BAO: theo phủ bì (rawWidth / rawHeight) của khoang
 *       đứng = H, ngang = W. Cửa đi: 2 đứng + 1 ngang (không ngưỡng). Còn lại 2 đứng + 2 ngang.
 *   - Cây CÁNH (chỉ khi khoang là cửa đi / cửa sổ mở): theo sashWidth / sashHeight đã chạy công thức,
 *       lấy đúng mã nhôm theo hướng mở TRONG / NGOÀI. Cửa 2 cánh thì sinh riêng từng cánh.
 *   - Ô FIX: chỉ có khung bao.
 *
 * Mã ký hiệu viết bút lông (pieceLabel):  <Mã bộ>[-<Khoang>][-<Cánh>]-<Chi tiết>
 *   VD: D01-KBĐ, D01-KBN, D01-CĐ1, D01-CN2, D02-T-KBĐ (khoang TOP), D02-B-CĐ1 (khoang BOTTOM)
 *   KBĐ = khung bao đứng, KBN = khung bao ngang, CĐ = cánh đứng, CN = cánh ngang
 */
import { BadRequestException } from '@nestjs/common'
import { AluminumSystem, DoorType, Prisma, ProfileRole, SupportedSwing } from '@prisma/client'

type Db = Prisma.TransactionClient

interface RuleLite {
  id: string
  system: AluminumSystem
  profileCode: string
  profileName: string
  customSystemName: string | null
  doorType: DoorType
  role: ProfileRole
  supportedSwing: SupportedSwing
  verticalQty: number
  horizontalQty: number
}

interface Measurement {
  position: string
  doorType: DoorType
  rawWidth: number
  rawHeight: number
  sashWidth: number
  sashHeight: number
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

function readMeasurements(value: unknown): Measurement[] {
  if (!Array.isArray(value)) return []
  const out: Measurement[] = []
  for (const m of value as unknown[]) {
    if (
      isObj(m) &&
      typeof m.position === 'string' &&
      typeof m.doorType === 'string' &&
      typeof m.rawWidth === 'number' &&
      typeof m.rawHeight === 'number'
    ) {
      out.push({
        position: m.position,
        doorType: m.doorType as DoorType,
        rawWidth: m.rawWidth,
        rawHeight: m.rawHeight,
        sashWidth: typeof m.sashWidth === 'number' ? m.sashWidth : 0,
        sashHeight: typeof m.sashHeight === 'number' ? m.sashHeight : 0,
      })
    }
  }
  return out
}

/** Số cánh của 1 khoang: ưu tiên componentPanels, rồi numPanels, cuối cùng suy từ variantKey */
function panelCount(
  door: { numPanels: number | null; componentPanels: unknown },
  variantKey: string | undefined,
  position: string,
): number {
  if (Array.isArray(door.componentPanels)) {
    for (const c of door.componentPanels as unknown[]) {
      if (isObj(c) && typeof c.position === 'string' && c.position.toUpperCase() === position.toUpperCase()) {
        if (c.numPanels === 1 || c.numPanels === 2) return c.numPanels
      }
    }
  }
  if (door.numPanels === 1 || door.numPanels === 2) return door.numPanels
  const main = (variantKey ?? '').toUpperCase().split('_TRANSOM')[0]
  return main.split('_').includes('2P') ? 2 : 1
}

/**
 * Hướng mở (trong/ngoài) của 1 khoang, suy từ variantKey:
 *   WIN_1P_IN-LEFT -> IN | DOOR_2P_OUT -> OUT | WIN_1P_AWN -> OUT (mở hất mặc định ra ngoài)
 *   ..._TRANSOM_WIN_1P_AWN: khoang TOP là cửa sổ mở hất -> OUT; khoang BOTTOM theo phần trước _TRANSOM
 */
function resolveSwing(variantKey: string | undefined, position: string): SupportedSwing {
  const key = (variantKey ?? '').toUpperCase()
  const idx = key.indexOf('_TRANSOM')
  const main = idx >= 0 ? key.slice(0, idx) : key
  const transomPart = idx >= 0 ? key.slice(idx + 1) : ''

  if (position.toUpperCase() === 'TOP' && transomPart.includes('AWN')) return SupportedSwing.OUT

  const tokens = main.split('_')
  if (tokens.some((t) => t.startsWith('IN'))) return SupportedSwing.IN
  if (tokens.some((t) => t.startsWith('OUT') || t === 'AWN')) return SupportedSwing.OUT
  throw new BadRequestException(`Không suy ra được hướng mở trong/ngoài từ biến thể '${variantKey}'`)
}

const POSITION_SHORT: Record<string, string> = { TOP: 'T', BOTTOM: 'B', LEFT: 'L', CENTER: 'C', RIGHT: 'R' }

/** "D1" -> "D01", "W12" -> "W12" */
function toAutoLabel(code: string): string {
  const m = /^([A-Za-z]+)(\d+)$/.exec(code.trim())
  return m ? `${m[1].toUpperCase()}${m[2].padStart(2, '0')}` : code.trim().toUpperCase()
}

/**
 * Sinh danh sách DoorCutItem (chưa ghi DB) cho toàn bộ cửa của dự án.
 * Thiếu cây nhôm trong danh mục thì báo lỗi rõ ràng (liệt kê hết các tổ hợp thiếu).
 */
export async function buildCutItems(db: Db, projectId: string): Promise<Prisma.DoorCutItemCreateManyInput[]> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  })
  if (!project) throw new BadRequestException('Không tìm thấy dự án')

  const doors = await db.door.findMany({
    where: { projectId },
    include: { variantRule: { select: { variantKey: true } } },
    orderBy: { code: 'asc' },
  })
  if (doors.length === 0) throw new BadRequestException('Dự án chưa có bộ cửa nào')

  const rules = await db.profileProductionRule.findMany({
    where: { system: { in: [...new Set(doors.map((door) => door.system))] } },
    orderBy: { profileCode: 'asc' },
  })

  const pick = (
    system: AluminumSystem,
    systemName: string | null,
    doorType: DoorType,
    role: ProfileRole,
    swing: SupportedSwing,
  ): RuleLite | undefined => {
    const candidates = rules.filter((r) => r.system === system && r.doorType === doorType && r.role === role)
    const pool = (list: typeof candidates) =>
      list.find((r) => systemName && r.customSystemName === systemName) ?? list[0]
    return (
      pool(candidates.filter((r) => r.supportedSwing === swing)) ??
      pool(candidates.filter((r) => r.supportedSwing === SupportedSwing.NONE))
    )
  }

  const items: Prisma.DoorCutItemCreateManyInput[] = []
  const missing = new Set<string>()

  for (const door of doors) {
    const label = toAutoLabel(door.code)
    const variantKey = door.variantRule?.variantKey
    const systemName = door.system === AluminumSystem.OTHER_SYSTEM ? door.systemNameSnapshot : null

    let measurements = readMeasurements(door.componentMeasurements)
    if (measurements.length === 0 && Number(door.rawWidth) > 0 && Number(door.rawHeight) > 0) {
      measurements = [
        {
          position: 'SINGLE',
          doorType: door.doorType,
          rawWidth: Number(door.rawWidth),
          rawHeight: Number(door.rawHeight),
          sashWidth: Number(door.sashWidth),
          sashHeight: Number(door.sashHeight),
        },
      ]
    }
    if (measurements.length === 0) throw new BadRequestException(`Bộ cửa ${door.code} chưa có số đo`)

    const isSplit = measurements.length > 1

    for (const m of measurements) {
      const posKey = m.position.toUpperCase()
      const posPart = !isSplit && posKey === 'SINGLE' ? '' : (POSITION_SHORT[posKey] ?? posKey)
      const posValue = posKey === 'SINGLE' ? null : m.position
      const isDoor = m.doorType === DoorType.CASEMENT_DOOR

      const push = (
        rule: RuleLite,
        part: string,
        partName: string,
        length: number,
        vertical: boolean,
        sashNo?: number,
      ) => {
        const suffixSash = sashNo ? `${sashNo}` : ''
        const pieceLabel = [label, posPart, `${part}${suffixSash}`].filter(Boolean).join('-')
        // Cắt vát 45° hai đầu; riêng đứng của khung bao cửa đi: 1 đầu 45° (trên), 1 đầu vuông (chân)
        const doorFrameVertical = isDoor && rule.role === ProfileRole.FRAME && vertical
        items.push({
          projectId,
          doorId: door.id,
          ruleId: rule.id,
          profileCode: rule.profileCode,
          profileName: rule.profileName,
          autoDoorLabel: label,
          pieceLabel,
          componentPosition: posValue,
          partName: sashNo ? `${partName} (cánh ${sashNo})` : partName,
          cutLengthMm: new Prisma.Decimal(length),
          cutAngleLeft: 45,
          cutAngleRight: doorFrameVertical ? 90 : 45,
          quantity: (vertical ? rule.verticalQty : rule.horizontalQty) * door.quantity,
        })
      }

      // --- KHUNG BAO (theo phủ bì) ---
      const frame = pick(door.system, systemName, m.doorType, ProfileRole.FRAME, SupportedSwing.NONE)
      if (!frame) {
        missing.add(`${door.code} (${door.system}) / ${m.doorType} / FRAME`)
      } else {
        push(frame, 'KBĐ', 'Khung bao đứng', m.rawHeight, true)
        push(frame, 'KBN', 'Khung bao ngang', m.rawWidth, false)
      }

      // --- CÁNH (theo hướng mở) ---
      if (m.doorType !== DoorType.FIXED_WINDOW) {
        const swing = resolveSwing(variantKey, m.position)
        const sash = pick(door.system, systemName, m.doorType, ProfileRole.SASH, swing)
        if (!sash) {
          missing.add(`${door.code} (${door.system}) / ${m.doorType} / SASH / ${swing}`)
        } else {
          if (!(m.sashWidth > 0 && m.sashHeight > 0)) {
            throw new BadRequestException(`Bộ cửa ${door.code} khoang ${m.position} chưa có kích thước cánh`)
          }
          const n = panelCount(door, variantKey, m.position)
          for (let i = 1; i <= n; i++) {
            const no = n > 1 ? i : undefined
            push(sash, 'CĐ', 'Cánh đứng', m.sashHeight, true, no)
            push(sash, 'CN', 'Cánh ngang', m.sashWidth, false, no)
          }
        }
      }
    }
  }

  if (missing.size > 0) {
    throw new BadRequestException(
      `Danh mục cây nhôm chưa khai báo đủ theo từng hệ nhôm/cửa: ${[...missing].join('; ')}. ` +
        'Chủ xưởng cần thêm các loại cây này trước khi tối ưu cắt.',
    )
  }
  return items
}
