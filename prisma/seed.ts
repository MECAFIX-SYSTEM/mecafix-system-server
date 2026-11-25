/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-require-imports */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import 'dotenv/config'
import { PrismaClient, UserRole, DoorType, ProfileRole, SupportedSwing } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'
import * as bcrypt from 'bcrypt'

const allVariantRules = require('./allVariantRules-prod.json')
const profileProductionRules = require('./alu-profile.json')
const aluminumSystems = require('./aluminum-systems.json')
const glassTypes = require('./glass-type.json')

// Khởi tạo connection pool với DATABASE_URL
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const adapter = new PrismaPg(pool)
const prisma = new PrismaClient({ adapter })

async function main() {
  console.log('🚀 Đang bắt đầu khởi tạo dữ liệu mẫu (Seed Data) cho MECAFIX...')

  // -------------------------------------------------------------------------
  // 1. MASTER DATA: DANH MỤC HỆ NHÔM & CÔNG THỨC (ALUMINUM SYSTEM CATALOG)
  // -------------------------------------------------------------------------
  for (const item of aluminumSystems) {
    const data = {
      name: item.name,
      defaultGlassType: item.defaultGlassType ?? 'TEMPERED_8MM',
      framePricePerM2: item.framePricePerM2,
      calculationFormula: item.calculationFormula,
      isActive: item.isActive ?? true,
    }

    await prisma.aluminumSystemCatalog.upsert({
      where: { system: item.system },
      update: data,
      create: {
        system: item.system,
        ...data,
      },
    })
  }
  console.log(
    `✅ Đã nạp thành công toàn bộ ${aluminumSystems.length} hệ nhôm (AluminumSystemCatalog) từ aluminum-systems.json!`,
  )

  // -------------------------------------------------------------------------
  // 2. MASTER DATA: DANH MỤC LOẠI KÍNH (GLASS TYPE CATALOG)
  // -------------------------------------------------------------------------
  for (const item of glassTypes) {
    const data = {
      name: item.name,
      pricePerM2: item.pricePerM2,
      isActive: item.isActive ?? true,
    }

    await prisma.glassTypeCatalog.upsert({
      where: { glassType: item.glassType },
      update: data,
      create: {
        glassType: item.glassType,
        ...data,
      },
    })
  }
  console.log(`✅ Đã nạp thành công toàn bộ ${glassTypes.length} loại kính (GlassTypeCatalog) từ glass-type.json!`)

  // -------------------------------------------------------------------------
  // 3. SEED USERS / TÀI KHOẢN HỆ THỐNG
  // -------------------------------------------------------------------------
  const salt = await bcrypt.genSalt(10)
  const defaultPasswordHash = await bcrypt.hash('123456', salt)

  const seedUsers = [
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
    {
      phone: '0907778888',
      fullName: 'Dương Thợ Lắp Đặt',
      role: UserRole.ON_SITE_INSTALLER,
    },
  ]

  for (const user of seedUsers) {
    const userData = {
      fullName: user.fullName,
      role: user.role,
      passwordHash: defaultPasswordHash,
      isActive: true,
    }

    await prisma.user.upsert({
      where: { phone: user.phone },
      update: userData,
      create: {
        phone: user.phone,
        ...userData,
      },
    })
  }
  console.log(`✅ Đã tạo/cập nhật thành công ${seedUsers.length} tài khoản nhân sự (Mật khẩu: 123456)!`)

  // -------------------------------------------------------------------------
  // 4. MASTER DATA: TOÀN BỘ BIẾN THỂ CỬA (DOOR VARIANT RULES)
  // -------------------------------------------------------------------------
  for (const v of allVariantRules) {
    let componentsData = (v as any).components ? (v as any).components : []

    if (componentsData.length === 0) {
      let inferredType = (v as any).doorType || 'CASEMENT_DOOR'
      const key = v.variantKey.toUpperCase()
      if (key.startsWith('FIX_')) inferredType = 'FIXED_WINDOW'
      else if (key.startsWith('WIN_')) inferredType = 'CASEMENT_WINDOW'

      componentsData = [{ position: 'SINGLE', doorType: inferredType }]
    }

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
  console.log(
    `✅ Đã nạp thành công toàn bộ ${allVariantRules.length} quy tắc biến thể cửa (DoorVariantRule) từ allVariantRules-prod.json!`,
  )

  // -------------------------------------------------------------------------
  // 5. MASTER DATA: QUY TẮC CÂY NHÔM SẢN XUẤT (PROFILE PRODUCTION RULES)
  // -------------------------------------------------------------------------
  for (const p of profileProductionRules) {
    const profileData = {
      system: p.system ?? 'XINGFA_65',
      customSystemName: p.customSystemName ?? null,
      profileName: p.profileName,
      standardLengthMm: p.standardLengthMm ?? 5800.0,
      doorType: p.doorType as DoorType,
      role: p.role as ProfileRole,
      supportedSwing: p.supportedSwing as SupportedSwing,
      pieceAllowanceMm: p.pieceAllowanceMm ?? 0,
      verticalQty: p.verticalQty ?? 2,
      horizontalQty: p.horizontalQty ?? 2,
    }

    await prisma.profileProductionRule.upsert({
      where: { profileCode: p.profileCode },
      update: profileData,
      create: {
        profileCode: p.profileCode,
        ...profileData,
      },
    })
  }
  console.log(
    `✅ Đã nạp thành công toàn bộ ${profileProductionRules.length} quy tắc cây nhôm (ProfileProductionRule) từ alu-profile.json!`,
  )

  console.log('🎉 Seed Data hoàn tất thành công 100%!')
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
