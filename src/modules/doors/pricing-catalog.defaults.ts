import { AluminumSystem, GlassType } from '@prisma/client'

export const XINGFA_65_FORMULA = {
  casementDoor: {
    singlePanel: { widthDeduction: 80, heightDeduction: 45, glassDeduction: 145 },
    doublePanel: { widthDeduction: 86, heightDeduction: 50, glassDeduction: 145 },
  },
  casementWindow: {
    singlePanel: { widthDeduction: 48, heightDeduction: 48, glassDeduction: 130 },
    doublePanel: { widthDeduction: 54, heightDeduction: 48, glassDeduction: 130 },
  },
  fixedWindow: { glassWidthDeduction: 72, glassHeightDeduction: 72 },
} as const

// Draft deduction estimates for the additional systems; keep unverified until checked against their actual profiles.
export const XINGFA_55_FORMULA = {
  casementDoor: {
    singlePanel: { widthDeduction: 72, heightDeduction: 40, glassDeduction: 135 },
    doublePanel: { widthDeduction: 80, heightDeduction: 45, glassDeduction: 135 },
  },
  casementWindow: {
    singlePanel: { widthDeduction: 44, heightDeduction: 44, glassDeduction: 125 },
    doublePanel: { widthDeduction: 50, heightDeduction: 44, glassDeduction: 125 },
  },
  fixedWindow: { glassWidthDeduction: 66, glassHeightDeduction: 66 },
} as const

export const PMA_55_FORMULA = {
  casementDoor: {
    singlePanel: { widthDeduction: 74, heightDeduction: 42, glassDeduction: 138 },
    doublePanel: { widthDeduction: 84, heightDeduction: 48, glassDeduction: 138 },
  },
  casementWindow: {
    singlePanel: { widthDeduction: 46, heightDeduction: 46, glassDeduction: 128 },
    doublePanel: { widthDeduction: 52, heightDeduction: 46, glassDeduction: 128 },
  },
  fixedWindow: { glassWidthDeduction: 68, glassHeightDeduction: 68 },
} as const

export const VIET_PHAP_4500_FORMULA = {
  casementDoor: {
    singlePanel: { widthDeduction: 68, heightDeduction: 38, glassDeduction: 125 },
    doublePanel: { widthDeduction: 76, heightDeduction: 42, glassDeduction: 125 },
  },
  casementWindow: {
    singlePanel: { widthDeduction: 42, heightDeduction: 42, glassDeduction: 120 },
    doublePanel: { widthDeduction: 48, heightDeduction: 42, glassDeduction: 120 },
  },
  fixedWindow: { glassWidthDeduction: 64, glassHeightDeduction: 64 },
} as const

export const ALUMINUM_SYSTEM_CATALOG_DEFAULTS = [
  {
    system: AluminumSystem.XINGFA_65,
    name: 'Xingfa 65',
    defaultGlassType: GlassType.TEMPERED_8MM,
    framePricePerM2: 1_750_000,
    calculationFormula: XINGFA_65_FORMULA,
    formulaVerified: true,
    isSamplePrice: true,
  },
  {
    system: AluminumSystem.XINGFA_55,
    name: 'Xingfa 55',
    defaultGlassType: GlassType.TEMPERED_8MM,
    framePricePerM2: 1_550_000,
    calculationFormula: XINGFA_55_FORMULA,
    formulaVerified: false,
    isSamplePrice: true,
  },
  {
    system: AluminumSystem.PMA_55,
    name: 'PMA 55',
    defaultGlassType: GlassType.TEMPERED_8MM,
    framePricePerM2: 1_450_000,
    calculationFormula: PMA_55_FORMULA,
    formulaVerified: false,
    isSamplePrice: true,
  },
  {
    system: AluminumSystem.VIET_PHAP_4500,
    name: 'Việt Pháp 4500',
    defaultGlassType: GlassType.TEMPERED_8MM,
    framePricePerM2: 1_350_000,
    calculationFormula: VIET_PHAP_4500_FORMULA,
    formulaVerified: false,
    isSamplePrice: true,
  },
  {
    system: AluminumSystem.OTHER_SYSTEM,
    name: 'Hệ nhôm tùy chỉnh',
    defaultGlassType: GlassType.TEMPERED_8MM,
    framePricePerM2: 1_750_000,
    calculationFormula: XINGFA_65_FORMULA,
    formulaVerified: false,
    isSamplePrice: true,
  },
] as const

export const GLASS_TYPE_CATALOG_DEFAULTS = [
  { glassType: GlassType.TEMPERED_6MM, name: 'Kính cường lực 6mm', pricePerM2: 720_000, isSamplePrice: true },
  { glassType: GlassType.TEMPERED_8MM, name: 'Kính cường lực 8mm', pricePerM2: 880_000, isSamplePrice: true },
  { glassType: GlassType.TEMPERED_10MM, name: 'Kính cường lực 10mm', pricePerM2: 1_050_000, isSamplePrice: true },
  { glassType: GlassType.TEMPERED_12MM, name: 'Kính cường lực 12mm', pricePerM2: 1_300_000, isSamplePrice: true },
  {
    glassType: GlassType.LAMINATED_8_38MM,
    name: 'Kính dán an toàn 8.38mm',
    pricePerM2: 1_200_000,
    isSamplePrice: true,
  },
  {
    glassType: GlassType.LAMINATED_10_38MM,
    name: 'Kính dán an toàn 10.38mm',
    pricePerM2: 1_450_000,
    isSamplePrice: true,
  },
  {
    glassType: GlassType.LAMINATED_12_76MM,
    name: 'Kính dán an toàn 12.76mm',
    pricePerM2: 1_600_000,
    isSamplePrice: true,
  },
  {
    glassType: GlassType.INSULATED_DOUBLE,
    name: 'Kính hộp cách âm cách nhiệt',
    pricePerM2: 1_800_000,
    isSamplePrice: true,
  },
] as const
