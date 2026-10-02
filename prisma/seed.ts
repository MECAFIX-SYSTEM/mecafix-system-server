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
    {
      variantKey: 'FIX_NO_MULLION',
      name: 'Vách Fix không chia đố',
      doorType: 'FIXED_WINDOW',
      ruleDescription:
        'Vách kính chết liền tấm, không chia đố. Thợ đo chỉ cần đo kích thước phủ bì Chiều rộng (W) và Chiều cao (H).',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'FIX_HORIZONTAL_MULLION',
      name: 'Vách Fix chia đố ngang',
      ruleDescription:
        'Vách kính chết chia tầng bởi các đố ngang. Thợ đo cần đo phủ bì (W, H) và đo cao độ vị trí từng đố ngang tính từ mép dưới lên.',
      surveyorFormGuide: '',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'FIXED_WINDOW' },
        { position: 'BOTTOM', doorType: 'FIXED_WINDOW' },
      ],
    },
    {
      variantKey: 'FIX_VERTICAL_MULLION',
      name: 'Vách Fix chia đố dọc',
      ruleDescription:
        'Vách kính chết chia khoang bởi các đố đứng. Thợ đo cần đo phủ bì (W, H) và khoảng cách tim từng đố dọc tính từ mép trái sang.',
      surveyorFormGuide: '',
      requiresMullionDimension: true,
      components: [
        { position: 'LEFT', doorType: 'FIXED_WINDOW' },
        { position: 'RIGHT', doorType: 'FIXED_WINDOW' },
      ],
    },
    {
      variantKey: 'FIX_COMBINED_MULLION',
      name: 'Vách Fix chia đố kết hợp (Ngang + Dọc)',
      ruleDescription:
        'Vách kính chết chia ô dạng caro kết hợp đố ngang và đố dọc. Thợ đo cần đo phủ bì (W, H), số lượng đố và khoảng cách chia tim của từng đố.',
      surveyorFormGuide: '',
      requiresMullionDimension: true,
      components: [{ position: 'GRID', doorType: 'FIXED_WINDOW' }],
    },
    {
      variantKey: 'WIN_1P_AWNING_OUT',
      name: 'Cửa sổ 1 cánh mở hất',
      doorType: 'CASEMENT_WINDOW',
      ruleDescription:
        'Cửa sổ 1 cánh mở hất (mặc định hất ra ngoài). Thợ đo chỉ cần đo kích thước phủ bì Chiều rộng (W) và Chiều cao (H) ô tường.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_1P_SWING',
      name: 'Cửa sổ 1 cánh mở quay',
      doorType: 'CASEMENT_WINDOW',
      ruleDescription: 'Cửa sổ 1 cánh mở quay. Thợ đo kiểm tra khoảng không mở cánh và đo phủ bì W, H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_2P_AWNING_OUT',
      name: 'Cửa sổ 2 cánh mở hất',
      doorType: 'CASEMENT_WINDOW',
      ruleDescription:
        'Cửa sổ 2 cánh mở hất song song ra ngoài. Thợ đo chỉ cần đo kích thước phủ bì Chiều rộng (W) và Chiều cao (H) ô tường.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_2P_SWING',
      name: 'Cửa sổ 2 cánh mở quay',
      doorType: 'CASEMENT_WINDOW',
      ruleDescription: 'Cửa sổ 2 cánh mở quay. Thợ đo chỉ cần đo kích thước phủ bì W và H.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'WIN_TRANSOM_1P_AWNING_OUT',
      name: 'Cửa sổ trên Fix dưới 1 cánh mở hất',
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 1 cánh mở hất ra ngoài. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ngăn cách ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'FIXED_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_WINDOW' },
      ],
    },
    {
      variantKey: 'WIN_TRANSOM_1P_SWING',
      name: 'Cửa sổ trên Fix dưới 1 cánh mở quay',
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 1 cánh mở quay. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'FIXED_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_WINDOW' },
      ],
    },
    {
      variantKey: 'WIN_TRANSOM_2P_AWNING_OUT',
      name: 'Cửa sổ trên Fix dưới 2 cánh mở hất',
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 2 cánh mở hất ra ngoài. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ngăn cách ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'FIXED_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_WINDOW' },
      ],
    },
    {
      variantKey: 'WIN_TRANSOM_2P_SWING',
      name: 'Cửa sổ trên Fix dưới 2 cánh mở quay',
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 2 cánh mở quay. Thợ đo cần đo phủ bì (W, H) và cao độ tim đố ngang ngăn cách ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'FIXED_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_WINDOW' },
      ],
    },
    {
      variantKey: 'DOOR_1P',
      name: 'Cửa đi 1 cánh',
      doorType: 'CASEMENT_DOOR',
      ruleDescription: 'Cửa đi 1 cánh. Thợ đo cần đo phủ bì (W, H), cao độ cốt nền hoàn thiện.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'DOOR_2P',
      name: 'Cửa đi 2 cánh',
      doorType: 'CASEMENT_DOOR',
      ruleDescription: 'Cửa đi 2 cánh. Thợ đo cần đo phủ bì (W, H), cốt nền hoàn thiện.',
      surveyorFormGuide: '+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: false,
    },
    {
      variantKey: 'DOOR_TRANSOM_FIX_1P',
      name: 'Cửa đi trên Fix dưới 1 cánh',
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa đi 1 cánh. Thợ đo cần đo phủ bì (W, H), chiều cao lọt lòng cửa đi và cao độ đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'FIXED_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_DOOR' },
      ],
    },
    {
      variantKey: 'DOOR_TRANSOM_FIX_2P',
      name: 'Cửa đi trên Fix dưới 2 cánh',
      ruleDescription:
        'Phần trên là Ô Fix chết, phần dưới là Cửa đi 2 cánh. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi dưới và tim đố ngang ô Fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'FIXED_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_DOOR' },
      ],
    },
    {
      variantKey: 'DOOR_TRANSOM_AWN_1P',
      name: 'Cửa đi trên Sổ hất dưới 1 cánh',
      ruleDescription:
        'Phần trên là Cửa sổ mở hất ra ngoài, phần dưới là Cửa đi 1 cánh. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và khoang sổ hất trên.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ mở hất\n+ Nhập chiều cao phủ bì cửa sổ mở hất\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'CASEMENT_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_DOOR' },
      ],
    },
    {
      variantKey: 'DOOR_TRANSOM_AWN_2P',
      name: 'Cửa đi trên Sổ hất dưới 2 cánh',
      ruleDescription:
        'Phần trên là Cửa sổ mở hất ra ngoài, phần dưới là Cửa đi 2 cánh. Thợ đo cần đo phủ bì (W, H), chiều cao cửa đi và tim đố ngang chia tầng.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ mở hất\n+ Nhập chiều cao phủ bì cửa sổ mở hất\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'CASEMENT_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_DOOR' },
      ],
    },
    {
      variantKey: 'DOOR_MULLION_1P_FIX_LEFT',
      name: 'Cửa đi 1 cánh + Vách Fix bên Trái',
      ruleDescription:
        'Cửa đi 1 cánh kết hợp 1 vách Fix chết bên Trái. Thợ đo cần đo phủ bì (W, H), bề rộng khoang Fix bên trái và bề rộng khoang cửa đi.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix trái\n+ Nhập chiều cao phủ bì ô fix trái\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'LEFT', doorType: 'FIXED_WINDOW' },
        { position: 'RIGHT', doorType: 'CASEMENT_DOOR' },
      ],
    },
    {
      variantKey: 'DOOR_MULLION_1P_FIX_RIGHT',
      name: 'Cửa đi 1 cánh + Vách Fix bên Phải',
      ruleDescription:
        'Cửa đi 1 cánh kết hợp 1 vách Fix chết bên Phải. Thợ đo cần đo phủ bì (W, H), bề rộng khoang cửa đi và bề rộng khoang Fix bên phải.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix phải\n+ Nhập chiều cao phủ bì ô fix phải\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'LEFT', doorType: 'CASEMENT_DOOR' },
        { position: 'RIGHT', doorType: 'FIXED_WINDOW' },
      ],
    },
    {
      variantKey: 'DOOR_MULLION_2P_FIX_BOTH',
      name: 'Cửa đi 2 cánh + 2 Vách Fix hai bên',
      ruleDescription:
        'Cửa đi 2 cánh nằm ở giữa, hai bên là 2 vách Fix chết đối xứng. Thợ đo cần đo phủ bì (W, H), khoảng cách tim 2 đố đứng phân chia khoang cửa và 2 khoang fix.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix bên trái\n+ Nhập chiều cao phủ bì ô fix bên trái\n+ Nhập chiều rộng phủ bì ô fix bên phải\n+ Nhập chiều cao phủ bì ô fix bên phải\n+ Nhập chiều rộng phủ bì cửa đi 2 cánh\n+ Nhập chiều cao phủ bì cửa đi 2 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'LEFT', doorType: 'FIXED_WINDOW' },
        { position: 'CENTER', doorType: 'CASEMENT_DOOR' },
        { position: 'RIGHT', doorType: 'FIXED_WINDOW' },
      ],
    },
    {
      variantKey: 'WIN_TRANSOM_1P_OVER_1P',
      name: 'Cửa sổ trên 1 cánh, dưới 1 cánh',
      ruleDescription:
        'Phần trên là Cửa sổ 1 cánh, phần dưới là Cửa sổ 1 cánh. Thợ đo cần đo kích thước phủ bì từng bộ cửa sổ.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh trên\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh trên\n+ Nhập chiều rộng phủ bì cửa sổ 1 cánh dưới\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh dưới',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'CASEMENT_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_WINDOW' },
      ],
    },
    {
      variantKey: 'WIN_TRANSOM_1P_OVER_2P',
      name: 'Cửa sổ trên 1 cánh, dưới 2 cánh',
      ruleDescription:
        'Phần trên là Cửa sổ 1 cánh, phần dưới là Cửa sổ 2 cánh. Thợ đo cần đo kích thước phủ bì cửa sổ 1 cánh trên và cửa sổ 2 cánh dưới.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì cửa sổ 1 cánh\n+ Nhập chiều cao phủ bì cửa sổ 1 cánh\n+ Nhập chiều rộng phủ bì cửa sổ 2 cánh\n+ Nhập chiều cao phủ bì cửa sổ 2 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: 'CASEMENT_WINDOW' },
        { position: 'BOTTOM', doorType: 'CASEMENT_WINDOW' },
      ],
    },
    {
      variantKey: 'DOOR_MULLION_1P_FIX_BOTH',
      name: 'Cửa đi 1 cánh + 2 Vách Fix hai bên',
      ruleDescription:
        'Cửa đi 1 cánh ở giữa, hai bên là vách Fix chết. Thợ đo đo kích thước phủ bì ô fix trái, fix phải và cửa đi 1 cánh.',
      surveyorFormGuide:
        '+ Nhập chiều rộng phủ bì ô fix bên trái\n+ Nhập chiều cao phủ bì ô fix bên trái\n+ Nhập chiều rộng phủ bì ô fix bên phải\n+ Nhập chiều cao phủ bì ô fix bên phải\n+ Nhập chiều rộng phủ bì cửa đi 1 cánh\n+ Nhập chiều cao phủ bì cửa đi 1 cánh',
      requiresMullionDimension: true,
      components: [
        { position: 'LEFT', doorType: 'FIXED_WINDOW' },
        { position: 'CENTER', doorType: 'CASEMENT_DOOR' },
        { position: 'RIGHT', doorType: 'FIXED_WINDOW' },
      ],
    },
  ]

  for (const v of allVariantRules) {
    await prisma.doorVariantRule.upsert({
      where: { variantKey: v.variantKey },
      update: {
        name: v.name,
        doorType: (v.doorType as any) ?? null,
        ruleDescription: v.ruleDescription,
        surveyorFormGuide: v.surveyorFormGuide ?? '',
        requiresMullionDimension: v.requiresMullionDimension ?? false,
        components: (v as any).components ? (v as any).components : undefined,
        isActive: true,
      },
      create: {
        variantKey: v.variantKey,
        name: v.name,
        doorType: (v.doorType as any) ?? null,
        ruleDescription: v.ruleDescription,
        surveyorFormGuide: v.surveyorFormGuide ?? '',
        requiresMullionDimension: v.requiresMullionDimension ?? false,
        components: (v as any).components ? (v as any).components : undefined,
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
