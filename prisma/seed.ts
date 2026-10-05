/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-require-imports */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import 'dotenv/config'
import {
  PrismaClient,
  UserRole,
  AluminumSystem,
  ProjectStatus,
  DoorType,
  GlassType,
  TaskType,
  TaskStatus,
  OpeningDirection,
} from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'
import * as bcrypt from 'bcrypt'
const allVariantRules = require('./allVariantRules-cuoicung.json')
// Khởi tạo connection pool với DATABASE_URL
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const adapter = new PrismaPg(pool)
const prisma = new PrismaClient({ adapter })

async function main() {
  console.log('🚀 Đang bắt đầu khởi tạo dữ liệu mẫu (Seed Data) cho MECAFIX...')

  // 1. Tạo Hash Password chung (mật khẩu mặc định: 123456)
  const salt = await bcrypt.genSalt(10)
  const defaultPasswordHash = await bcrypt.hash('123456', salt)

  // -------------------------------------------------------------------------
  // 2. TẠO 5 TÀI KHOẢN CHO 5 ROLE KHÁC NHAU
  // -------------------------------------------------------------------------
  const users = [
    {
      phone: '0901234567',
      fullName: 'Nguyễn Văn Chủ Xưởng',
      role: UserRole.SHOP_OWNER,
    },
    {
      phone: '0907654321',
      fullName: 'Trần Văn Đo Đạc',
      role: UserRole.SURVEYOR,
    },
    {
      phone: '0908889999',
      fullName: 'Lê Thợ Cắt Xưởng',
      role: UserRole.WORKSHOP_FABRICATOR,
    },
    {
      phone: '0903334444',
      fullName: 'Phạm Kiểm Định QC',
      role: UserRole.QC_INSPECTOR,
    },
    {
      phone: '0905556666',
      fullName: 'Hoàng Thợ Lắp Đặt',
      role: UserRole.ON_SITE_INSTALLER,
    },
  ]

  for (const u of users) {
    await prisma.user.upsert({
      where: { phone: u.phone },
      update: {
        fullName: u.fullName,
        role: u.role,
        passwordHash: defaultPasswordHash,
        isActive: true,
      },
      create: {
        phone: u.phone,
        fullName: u.fullName,
        role: u.role,
        passwordHash: defaultPasswordHash,
        isActive: true,
      },
    })
  }
  console.log('✅ Đã tạo thành công 5 tài khoản nhân sự mặc định (Mật khẩu: 123456)')

  // -------------------------------------------------------------------------
  // 3. MASTER DATA: THANH NHÔM PROFILE XINGFA & CÔNG THỨC TRỪ HÈM
  // -------------------------------------------------------------------------
  const profiles = [
    {
      code: 'C3328',
      system: AluminumSystem.XINGFA_65,
      name: 'Khung bao cửa đi mở quay hệ 65',
      standardLengthMm: 6000.0,
      weightPerMeter: 1.15,
      costPricePerMeter: 135000,
      deductionRules: {
        standingFrame: { formula: 'H', cutAngleLeft: 45, cutAngleRight: 90 },
        horizontalFrame: { formula: 'W', cutAngleLeft: 45, cutAngleRight: 45 },
      },
    },
    {
      code: 'C3303',
      system: AluminumSystem.XINGFA_65,
      name: 'Thanh cánh cửa đi mở quay trong',
      standardLengthMm: 6000.0,
      weightPerMeter: 1.48,
      costPricePerMeter: 175000,
      deductionRules: {
        standingSash: { formula: 'H - 45', cutAngleLeft: 45, cutAngleRight: 45 },
        horizontalSash: { formula: '(W - 80) / 1', cutAngleLeft: 45, cutAngleRight: 45 },
      },
    },
    {
      code: 'C3318',
      system: AluminumSystem.XINGFA_65,
      name: 'Khung bao cửa sổ mở quay/hất',
      standardLengthMm: 6000.0,
      weightPerMeter: 0.95,
      costPricePerMeter: 115000,
      deductionRules: {
        standingFrame: { formula: 'H', cutAngleLeft: 45, cutAngleRight: 45 },
        horizontalFrame: { formula: 'W', cutAngleLeft: 45, cutAngleRight: 45 },
      },
    },
    {
      code: 'C3202',
      system: AluminumSystem.XINGFA_65,
      name: 'Thanh cánh cửa sổ mở quay/hất',
      standardLengthMm: 6000.0,
      weightPerMeter: 1.05,
      costPricePerMeter: 125000,
      deductionRules: {
        standingSash: { formula: 'H - 48', cutAngleLeft: 45, cutAngleRight: 45 },
        horizontalSash: { formula: 'W - 48', cutAngleLeft: 45, cutAngleRight: 45 },
      },
    },
  ]

  for (const p of profiles) {
    await prisma.aluminumProfile.upsert({
      where: { code: p.code },
      update: {
        system: p.system,
        name: p.name,
        standardLengthMm: p.standardLengthMm,
        weightPerMeter: p.weightPerMeter,
        costPricePerMeter: p.costPricePerMeter,
        deductionRules: p.deductionRules,
      },
      create: {
        code: p.code,
        system: p.system,
        name: p.name,
        standardLengthMm: p.standardLengthMm,
        weightPerMeter: p.weightPerMeter,
        costPricePerMeter: p.costPricePerMeter,
        deductionRules: p.deductionRules,
      },
    })
  }
  console.log('✅ Đã tạo thành công Master Data Profile nhôm Xingfa 65')

  // -------------------------------------------------------------------------
  // 4. MASTER DATA: PHỤ KIỆN & VẬT TƯ TIÊU HAO
  // -------------------------------------------------------------------------
  const hardwares = [
    {
      sku: 'KINLONG-4D-HINGE',
      name: 'Bản lề 4D Kinlong cửa đi',
      category: 'Bản lề',
      unit: 'Cái',
      costPrice: 85000,
      sellingPrice: 130000,
    },
    {
      sku: 'DRAHO-MULTI-LOCK',
      name: 'Bộ khóa đa điểm Draho cửa đi',
      category: 'Khóa',
      unit: 'Bộ',
      costPrice: 320000,
      sellingPrice: 550000,
    },
    {
      sku: 'CORNER-KEY-65',
      name: 'Ke ép góc nhôm Xingfa hệ 65',
      category: 'Ke góc',
      unit: 'Cái',
      costPrice: 4500,
      sellingPrice: 8000,
    },
    {
      sku: 'EPDM-RUBBER-GASKET',
      name: 'Gioăng cao su chèn kính EPDM',
      category: 'Gioăng',
      unit: 'Mét',
      costPrice: 3500,
      sellingPrice: 6000,
    },
    {
      sku: 'APOLLO-SILICONE-A500',
      name: 'Chai keo silicone Apollo A500',
      category: 'Keo',
      unit: 'Chai',
      costPrice: 48000,
      sellingPrice: 75000,
    },
  ]

  for (const h of hardwares) {
    await prisma.hardwareItem.upsert({
      where: { sku: h.sku },
      update: {
        name: h.name,
        category: h.category,
        unit: h.unit,
        costPrice: h.costPrice,
        sellingPrice: h.sellingPrice,
      },
      create: {
        sku: h.sku,
        name: h.name,
        category: h.category,
        unit: h.unit,
        costPrice: h.costPrice,
        sellingPrice: h.sellingPrice,
      },
    })
  }
  console.log('✅ Đã tạo thành công Master Data Phụ kiện & Vật tư')

  // -------------------------------------------------------------------------
  // 5. DỮ LIỆU TEST MẪU DÀNH CHO CÔNG TRÌNH VÀ THI CÔNG
  // -------------------------------------------------------------------------
  const surveyor = await prisma.user.findUnique({
    where: { phone: '0907654321' },
  })

  const installer = await prisma.user.findUnique({
    where: { phone: '0905556666' },
  })

  if (installer) {
    // 5.1 Tạo dự án mẫu có đầy đủ cấu hình kỹ thuật của Luồng 1
    const testProject = await prisma.project.upsert({
      where: { code: 'PRJ-INSTALL-TEST' },
      update: {
        status: ProjectStatus.READY_TO_SHIP,
        assignedToId: surveyor?.id,
        system: AluminumSystem.XINGFA_65,
        customSystemName: 'Khung bao 65 Xingfa',
        glassType: GlassType.TEMPERED_8MM,
        unitPricePerM2: 2500000,
        totalAreaM2: 12.5,
        totalQuoted: 31250000,
      },
      create: {
        code: 'PRJ-INSTALL-TEST',
        name: 'Biệt Thự Thảo Điền (Test Luồng 4)',
        clientName: 'Anh Tuấn',
        clientPhone: '0988776655',
        clientAddress: '15/2 Quốc Hương, Thảo Điền, TP. Thủ Đức',
        status: ProjectStatus.READY_TO_SHIP,
        assignedToId: surveyor?.id,
        system: AluminumSystem.XINGFA_65,
        customSystemName: 'Khung bao 65 Xingfa',
        glassType: GlassType.TEMPERED_8MM,
        unitPricePerM2: 2500000,
        totalAreaM2: 12.5,
        totalQuoted: 31250000,
        customConfig: {
          base: 'KhungBao65',
          note: 'Công thức trừ hèm và đơn giá mặc định Khung Bao 65 chuẩn xưởng',
        },
      },
    })

    // 5.2 Tạo bộ cửa mẫu (kèm hướng mở OpeningDirection)
    let testDoor = await prisma.door.findFirst({
      where: { projectId: testProject.id, code: 'D1-MAIN' },
    })

    if (!testDoor) {
      testDoor = await prisma.door.create({
        data: {
          projectId: testProject.id,
          code: 'D1-MAIN',
          doorType: DoorType.CASEMENT_DOOR,
          openingDirection: OpeningDirection.LEFT,
          system: AluminumSystem.XINGFA_65,
          rawWidth: 950,
          rawHeight: 2200,
          quantity: 1,
          glassType: GlassType.TEMPERED_8MM,
          glassWidthTheory: 725,
          glassHeightTheory: 2010,
          isGlassVerified: true,
          wallNotes: 'Tường trát phẳng, nền đã ốp gạch xong',
        },
      })
    }

    // 5.3 Tạo Task lắp đặt cho Thợ thi công
    const existingTask = await prisma.task.findFirst({
      where: {
        projectId: testProject.id,
        taskType: TaskType.ON_SITE_INSTALLATION,
      },
    })

    if (!existingTask) {
      await prisma.task.create({
        data: {
          projectId: testProject.id,
          doorId: testDoor.id,
          assignedToId: installer.id,
          taskType: TaskType.ON_SITE_INSTALLATION,
          status: TaskStatus.TODO,
          targetQuota: 1,
        },
      })
    }
    console.log('✅ Đã tạo dữ liệu mẫu dự án PRJ-INSTALL-TEST với cấu hình hệ nhôm & cửa đầy đủ')
  }

  console.log('🎉 Hoàn tất nạp toàn bộ dữ liệu khởi tạo!')

  // -------------------------------------------------------------------------
  // 6. MASTER DATA: TOÀN BỘ BIẾN THỂ CỬA (FULL DOOR VARIANT RULES)
  // -------------------------------------------------------------------------

  for (const v of allVariantRules) {
    // 1. Tự động chuẩn hóa components: nếu chưa có thì gán 1 khoang SINGLE
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    let componentsData = (v as any).components ? (v as any).components : []

    if (componentsData.length === 0) {
      let inferredType = 'CASEMENT_DOOR'
      const key = v.variantKey.toUpperCase()
      if (key.startsWith('FIX_')) inferredType = 'FIXED_WINDOW'
      else if (key.startsWith('WIN_')) inferredType = 'CASEMENT_WINDOW'

      componentsData = [{ position: 'SINGLE', doorType: inferredType }]
    }

    // 2. Upsert (KHÔNG truyền doorType nữa)
    await prisma.doorVariantRule.upsert({
      where: { variantKey: v.variantKey },
      update: {
        name: v.name,
        ruleDescription: v.ruleDescription,
        surveyorFormGuide: v.surveyorFormGuide ?? '',
        requiresMullionDimension: v.requiresMullionDimension ?? false,
        components: componentsData,
        isActive: true,
      },
      create: {
        variantKey: v.variantKey,
        name: v.name,
        ruleDescription: v.ruleDescription,
        surveyorFormGuide: v.surveyorFormGuide ?? '',
        requiresMullionDimension: v.requiresMullionDimension ?? false,
        components: componentsData,
        isActive: true,
      },
    })
  }
  console.log(`✅ Đã nạp thành công toàn bộ ${allVariantRules.length} quy tắc biến thể cửa (DoorVariantRule)!`)
}

main()
  .catch((e) => {
    console.error('❌ Lỗi khi seed data:', e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
    await pool.end()
  })
