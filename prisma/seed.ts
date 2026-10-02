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
  const allVariantRules = [
    // =======================================================================
    // I. CỬA FIX (Ô CHẾT) - DoorType.FIXED_WINDOW
    // =======================================================================
    {
      variantKey: 'FIX_NO_MULLION',
      name: 'Vách Fix không chia đố',
      doorType: DoorType.FIXED_WINDOW,
      ruleDescription:
        'Vách kính chết liền tấm, không chia đố. Thợ đo chỉ cần đo kích thước phủ bì Chiều rộng (W) và Chiều cao (H).',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'FIX_HORIZONTAL_MULLION',
      name: 'Vách Fix chia đố ngang',
      doorType: DoorType.FIXED_WINDOW,
      ruleDescription:
        'Vách kính chết chia tầng bởi các đố ngang. Thợ đo cần đo phủ bì (W, H) và đo cao độ vị trí từng đố ngang tính từ mép dưới lên.',
      surveyorFormGuide: '',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'FIX_VERTICAL_MULLION',
      name: 'Vách Fix chia đố dọc',
      doorType: DoorType.FIXED_WINDOW,
      ruleDescription:
        'Vách kính chết chia khoang bởi các đố đứng. Thợ đo cần đo phủ bì (W, H) và khoảng cách tim từng đố dọc tính từ mép trái sang.',
      surveyorFormGuide: '',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'FIX_COMBINED_MULLION',
      name: 'Vách Fix chia đố kết hợp (Ngang + Dọc)',
      doorType: DoorType.FIXED_WINDOW,
      ruleDescription:
        'Vách kính chết chia ô dạng caro kết hợp đố ngang và đố dọc. Thợ đo cần đo phủ bì (W, H), số lượng đố và khoảng cách chia tim của từng đố.',
      surveyorFormGuide: '',
      requiresMullionDimension: true,
    },

    // =======================================================================
    // II. CỬA SỔ - DoorType.CASEMENT_WINDOW
    // =======================================================================
    // --- 1. Cửa sổ không chia đố ---
    {
      variantKey: 'WIN_1P_AWNING_OUT',
      name: 'Cửa sổ 1 cánh mở hất ra ngoài',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Cửa sổ 1 cánh mở hất (mặc định hất ra ngoài). Thợ đo chỉ cần đo kích thước phủ bì Chiều rộng (W) và Chiều cao (H) ô tường.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_1P_SWING_OUT_LEFT',
      name: 'Cửa sổ 1 cánh mở quay ra ngoài - Bản lề Trái',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Cửa sổ 1 cánh mở quay ra ngoài, bản lề bên Trái. Thợ đo kiểm tra khoảng không mở cánh phía ngoài bên trái và đo phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_1P_SWING_OUT_RIGHT',
      name: 'Cửa sổ 1 cánh mở quay ra ngoài - Bản lề Phải',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Cửa sổ 1 cánh mở quay ra ngoài, bản lề bên Phải. Thợ đo kiểm tra khoảng không mở cánh phía ngoài bên phải và đo phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_1P_SWING_IN_LEFT',
      name: 'Cửa sổ 1 cánh mở quay vào trong - Bản lề Trái',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Cửa sổ 1 cánh mở quay vào trong nhà, bản lề bên Trái. Thợ đo kiểm tra rèm cửa hoặc vật cản phía trong bên trái và đo phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_1P_SWING_IN_RIGHT',
      name: 'Cửa sổ 1 cánh mở quay vào trong - Bản lề Phải',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Cửa sổ 1 cánh mở quay vào trong nhà, bản lề bên Phải. Thợ đo kiểm tra rèm cửa hoặc vật cản phía trong bên phải và đo phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_2P_AWNING_OUT',
      name: 'Cửa sổ 2 cánh mở hất ra ngoài',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Cửa sổ 2 cánh mở hất song song ra ngoài. Thợ đo chỉ cần đo kích thước phủ bì Chiều rộng (W) và Chiều cao (H) ô tường.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_2P_SWING_OUT',
      name: 'Cửa sổ 2 cánh mở quay ra ngoài',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Cửa sổ 2 cánh mở quay ra ngoài (1 cánh bản lề trái, 1 cánh bản lề phải). Thợ đo chỉ cần đo kích thước phủ bì W và H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_2P_SWING_IN',
      name: 'Cửa sổ 2 cánh mở quay vào trong',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Cửa sổ 2 cánh mở quay vào trong nhà. Thợ đo kiểm tra khoảng trống mở quét 2 cánh trong phòng và đo phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: false,
    },

    // --- 2. Cửa sổ có chia đố (Trên là Ô Fix, Dưới là Cửa sổ) ---
    {
      variantKey: 'WIN_TRANSOM_1P_AWNING_OUT',
      name: 'Cửa sổ trên Fix dưới 1 cánh mở hất',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 1 cánh mở hất ra ngoài. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ngăn cách ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'WIN_TRANSOM_1P_SWING_OUT_LEFT',
      name: 'Cửa sổ trên Fix dưới 1 cánh mở quay ra ngoài (Bản lề Trái)',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 1 cánh mở quay ra ngoài bản lề Trái. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'WIN_TRANSOM_1P_SWING_OUT_RIGHT',
      name: 'Cửa sổ trên Fix dưới 1 cánh mở quay ra ngoài (Bản lề Phải)',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 1 cánh mở quay ra ngoài bản lề Phải. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'WIN_TRANSOM_1P_SWING_IN_LEFT',
      name: 'Cửa sổ trên Fix dưới 1 cánh mở quay vào trong (Bản lề Trái)',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 1 cánh mở quay vào trong bản lề Trái. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'WIN_TRANSOM_1P_SWING_IN_RIGHT',
      name: 'Cửa sổ trên Fix dưới 1 cánh mở quay vào trong (Bản lề Phải)',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 1 cánh mở quay vào trong bản lề Phải. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'WIN_TRANSOM_2P_AWNING_OUT',
      name: 'Cửa sổ trên Fix dưới 2 cánh mở hất',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 2 cánh mở hất ra ngoài. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ngăn cách ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'WIN_TRANSOM_2P_SWING_OUT',
      name: 'Cửa sổ trên Fix dưới 2 cánh mở quay ra ngoài',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 2 cánh mở quay ra ngoài. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ngăn cách ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'WIN_TRANSOM_2P_SWING_IN',
      name: 'Cửa sổ trên Fix dưới 2 cánh mở quay vào trong',
      doorType: DoorType.CASEMENT_WINDOW,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 2 cánh mở quay vào trong. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ngăn cách ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: true,
    },

    // =======================================================================
    // III. CỬA ĐI - DoorType.CASEMENT_DOOR
    // =======================================================================
    // --- 1. Cửa đi không chia đố ---
    {
      variantKey: 'DOOR_1P_IN_LEFT',
      name: 'Cửa đi 1 cánh mở vào trong - Bản lề Trái',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 1 cánh mở vào trong phòng, bản lề bên Trái. Thợ đo cần đo phủ bì (W, H), cao độ cốt nền hoàn thiện và góc tường mở cánh.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'DOOR_1P_IN_RIGHT',
      name: 'Cửa đi 1 cánh mở vào trong - Bản lề Phải',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 1 cánh mở vào trong phòng, bản lề bên Phải. Thợ đo cần đo phủ bì (W, H), cao độ cốt nền hoàn thiện và góc tường mở cánh.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'DOOR_1P_OUT_LEFT',
      name: 'Cửa đi 1 cánh mở ra ngoài - Bản lề Trái',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 1 cánh mở ra ngoài (ban công/cửa phụ), bản lề bên Trái. Thợ đo kiểm tra giọt ranh, gờ hạ bậc chống nước và đo phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'DOOR_1P_OUT_RIGHT',
      name: 'Cửa đi 1 cánh mở ra ngoài - Bản lề Phải',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 1 cánh mở ra ngoài (ban công/cửa phụ), bản lề bên Phải. Thợ đo kiểm tra giọt ranh, gờ hạ bậc chống nước và đo phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'DOOR_2P_IN',
      name: 'Cửa đi 2 cánh mở vào trong',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 2 cánh mở quay vào trong nhà. Thợ đo cần đo phủ bì (W, H), cốt nền hoàn thiện và khoảng không gian quét mở 2 cánh bên trong.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'DOOR_2P_OUT',
      name: 'Cửa đi 2 cánh mở ra ngoài',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 2 cánh mở quay ra ngoài (cửa sảnh/chính). Thợ đo kiểm tra thềm bậc tam cấp ngoài nhà và đo kích thước phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: false,
    },

    // --- 2A. Cửa đi chia đố ngang: Phần trên là Ô FIX ---
    {
      variantKey: 'DOOR_TRANSOM_FIX_1P_IN_LEFT',
      name: 'Cửa đi trên Fix dưới 1 cánh mở vào (Trái)',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa đi 1 cánh mở vào trong bản lề Trái. Thợ đo cần đo phủ bì (W, H), chiều cao lọt lòng cửa đi và cao độ đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_FIX_1P_IN_RIGHT',
      name: 'Cửa đi trên Fix dưới 1 cánh mở vào (Phải)',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa đi 1 cánh mở vào trong bản lề Phải. Thợ đo cần đo phủ bì (W, H), chiều cao lọt lòng cửa đi và cao độ đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_FIX_1P_OUT_LEFT',
      name: 'Cửa đi trên Fix dưới 1 cánh mở ra (Trái)',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa đi 1 cánh mở ra ngoài bản lề Trái. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và cao độ đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_FIX_1P_OUT_RIGHT',
      name: 'Cửa đi trên Fix dưới 1 cánh mở ra (Phải)',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa đi 1 cánh mở ra ngoài bản lề Phải. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và cao độ đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_FIX_2P_IN',
      name: 'Cửa đi trên Fix dưới 2 cánh mở vào',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa đi 2 cánh mở vào trong. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi dưới và tim đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_FIX_2P_OUT',
      name: 'Cửa đi trên Fix dưới 2 cánh mở ra ngoài',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa đi 2 cánh mở ra ngoài. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi dưới và tim đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
    },

    // --- 2A. Cửa đi chia đố ngang: Phần trên là CỬA SỔ MỞ HẤT ---
    {
      variantKey: 'DOOR_TRANSOM_AWN_1P_IN_LEFT',
      name: 'Cửa đi trên Sổ hất dưới 1 cánh mở vào (Trái)',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Cửa sổ mở hất ra ngoài, phần dưới là Cửa đi 1 cánh mở vào trong bản lề Trái. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và khoang sổ hất trên.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ mở hất\n+ Nhập chiều cao phủ bì cửa sổ mở hất\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_AWN_1P_IN_RIGHT',
      name: 'Cửa đi trên Sổ hất dưới 1 cánh mở vào (Phải)',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Cửa sổ mở hất ra ngoài, phần dưới là Cửa đi 1 cánh mở vào trong bản lề Phải. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và khoang sổ hất trên.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ mở hất\n+ Nhập chiều cao phủ bì cửa sổ mở hất\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_AWN_1P_OUT_LEFT',
      name: 'Cửa đi trên Sổ hất dưới 1 cánh mở ra (Trái)',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Cửa sổ mở hất ra ngoài, phần dưới là Cửa đi 1 cánh mở ra ngoài bản lề Trái. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và khoang sổ hất trên.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ mở hất\n+ Nhập chiều cao phủ bì cửa sổ mở hất\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_AWN_1P_OUT_RIGHT',
      name: 'Cửa đi trên Sổ hất dưới 1 cánh mở ra (Phải)',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Cửa sổ mở hất ra ngoài, phần dưới là Cửa đi 1 cánh mở ra ngoài bản lề Phải. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và khoang sổ hất trên.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ mở hất\n+ Nhập chiều cao phủ bì cửa sổ mở hất\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_AWN_2P_IN',
      name: 'Cửa đi trên Sổ hất dưới 2 cánh mở vào',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Cửa sổ mở hất ra ngoài, phần dưới là Cửa đi 2 cánh mở vào trong. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và tim đố ngang chia tầng.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ mở hất\n+ Nhập chiều cao phủ bì cửa sổ mở hất\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_TRANSOM_AWN_2P_OUT',
      name: 'Cửa đi trên Sổ hất dưới 2 cánh mở ra ngoài',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Phần trên là Cửa sổ mở hất ra ngoài, phần dưới là Cửa đi 2 cánh mở ra ngoài. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và tim đố ngang chia tầng.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ mở hất\n+ Nhập chiều cao phủ bì cửa sổ mở hất\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
    },

    // --- 2B. Cửa đi chia đố dọc: Kết hợp Vách FIX (Trái, Phải, Cả 2 bên) ---
    {
      variantKey: 'DOOR_MULLION_1P_IN_L_FIX_LEFT',
      name: 'Cửa đi 1 cánh mở vào (Trái) + Vách Fix bên Trái',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 1 cánh mở vào (bản lề trái) kết hợp 1 vách Fix chết bên Trái. Thợ đo cần đo phủ bì (W, H), bề rộng khoang cửa đi và bề rộng khoang Fix bên trái.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_MULLION_1P_IN_R_FIX_RIGHT',
      name: 'Cửa đi 1 cánh mở vào (Phải) + Vách Fix bên Phải',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 1 cánh mở vào (bản lề phải) kết hợp 1 vách Fix chết bên Phải. Thợ đo cần đo phủ bì (W, H), bề rộng khoang cửa đi và bề rộng khoang Fix bên phải.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_MULLION_1P_OUT_L_FIX_LEFT',
      name: 'Cửa đi 1 cánh mở ra (Trái) + Vách Fix bên Trái',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 1 cánh mở ra ngoài (bản lề trái) kết hợp 1 vách Fix chết bên Trái. Thợ đo cần đo phủ bì (W, H), bề rộng khoang cửa đi và khoang Fix bên trái.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_MULLION_1P_OUT_R_FIX_RIGHT',
      name: 'Cửa đi 1 cánh mở ra (Phải) + Vách Fix bên Phải',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 1 cánh mở ra ngoài (bản lề phải) kết hợp 1 vách Fix chết bên Phải. Thợ đo cần đo phủ bì (W, H), bề rộng khoang cửa đi và khoang Fix bên phải.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_MULLION_2P_IN_FIX_BOTH',
      name: 'Cửa đi 2 cánh mở vào + 2 Vách Fix hai bên',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 2 cánh mở vào nằm ở giữa, hai bên là 2 vách Fix chết đối xứng. Thợ đo cần đo phủ bì (W, H), khoảng cách tim 2 đố đứng phân chia khoang cửa và 2 khoang fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix bên trái\n+ Nhập chiều cao phủ bì ô fix bên trái\n+ Nhập chiều rộng phủ bì ô fix bên phải\n+ Nhập chiều cao phủ bì ô fix bên phải\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
    },
    {
      variantKey: 'DOOR_MULLION_2P_OUT_FIX_BOTH',
      name: 'Cửa đi 2 cánh mở ra + 2 Vách Fix hai bên',
      doorType: DoorType.CASEMENT_DOOR,
      ruleDescription:
        'Cửa đi 2 cánh mở ra ngoài nằm ở giữa, hai bên là 2 vách Fix chết đối xứng. Thợ đo cần đo phủ bì (W, H), khoảng cách tim 2 đố đứng phân chia khoang cửa và 2 khoang fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix bên trái\n+ Nhập chiều cao phủ bì ô fix bên trái\n+ Nhập chiều rộng phủ bì ô fix bên phải\n+ Nhập chiều cao phủ bì ô fix bên phải\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
    },
  ]

  for (const v of allVariantRules) {
    await prisma.doorVariantRule.upsert({
      where: { variantKey: v.variantKey },
      update: {
        name: v.name,
        doorType: v.doorType,
        ruleDescription: v.ruleDescription,
        surveyorFormGuide: v.surveyorFormGuide,
        requiresMullionDimension: v.requiresMullionDimension,
        isActive: true,
      },
      create: {
        variantKey: v.variantKey,
        name: v.name,
        doorType: v.doorType,
        ruleDescription: v.ruleDescription,
        surveyorFormGuide: v.surveyorFormGuide,
        requiresMullionDimension: v.requiresMullionDimension,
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
