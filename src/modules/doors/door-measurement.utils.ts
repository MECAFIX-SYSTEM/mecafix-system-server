interface MeasurableDoor {
  rawWidth: unknown
  rawHeight: unknown
  componentMeasurements: unknown
  variantRule?: { requiresMullionDimension: boolean; components: unknown } | null
}

export const DEFAULT_UNIT_PRICE_XINGFA_65 = 2500000

interface AreaDoor {
  rawWidth: unknown
  rawHeight: unknown
  componentMeasurements?: unknown
}

interface ProjectAreaDoor extends AreaDoor {
  quantity: number
  componentMeasurements?: unknown
  componentPanels?: unknown
  numPanels?: number | null
  glassWidthTheory?: unknown
  glassHeightTheory?: unknown
  framePriceSnapshot?: unknown
  glassPriceSnapshot?: unknown
}

export function calculateDoorAreaM2(door: AreaDoor): number {
  const measurementValues: unknown = door.componentMeasurements
  const measurements: unknown[] = Array.isArray(measurementValues)
    ? measurementValues.map((measurement: unknown) => measurement)
    : []
  const validMeasurements = measurements.filter(
    (measurement: unknown): measurement is { rawWidth: number; rawHeight: number } =>
      typeof measurement === 'object' &&
      measurement !== null &&
      'rawWidth' in measurement &&
      typeof measurement.rawWidth === 'number' &&
      'rawHeight' in measurement &&
      typeof measurement.rawHeight === 'number',
  )

  if (validMeasurements.length > 0) {
    return validMeasurements.reduce((area, item) => area + (item.rawWidth * item.rawHeight) / 1_000_000, 0)
  }

  return (Number(door.rawWidth) * Number(door.rawHeight)) / 1_000_000
}

export function calculateProjectAreaM2(doors: readonly ProjectAreaDoor[]): number {
  return doors.reduce((totalArea, door) => totalArea + calculateDoorAreaM2(door) * door.quantity, 0)
}

function readGlassDimensions(door: ProjectAreaDoor): Array<{
  position: string
  doorType?: string
  glassWidthTheory: number
  glassHeightTheory: number
}> {
  const values: unknown = door.componentMeasurements
  if (Array.isArray(values)) {
    return values.flatMap(
      (
        value: unknown,
      ): Array<{
        position: string
        doorType?: string
        glassWidthTheory: number
        glassHeightTheory: number
      }> => {
        if (typeof value !== 'object' || value === null) return []
        const measurement = value as Record<string, unknown>
        if (
          typeof measurement.glassWidthTheory !== 'number' ||
          typeof measurement.glassHeightTheory !== 'number' ||
          measurement.glassWidthTheory <= 0 ||
          measurement.glassHeightTheory <= 0
        ) {
          return []
        }
        return [
          {
            position: typeof measurement.position === 'string' ? measurement.position : 'SINGLE',
            ...(typeof measurement.doorType === 'string' && { doorType: measurement.doorType }),
            glassWidthTheory: measurement.glassWidthTheory,
            glassHeightTheory: measurement.glassHeightTheory,
          },
        ]
      },
    )
  }

  const width = Number(door.glassWidthTheory)
  const height = Number(door.glassHeightTheory)
  return width > 0 && height > 0 ? [{ position: 'SINGLE', glassWidthTheory: width, glassHeightTheory: height }] : []
}

function getGlassPanelCount(door: ProjectAreaDoor, position: string, doorType?: string): number {
  if (doorType === 'FIXED_WINDOW' || /^GRID[_:-]\d+$/i.test(position)) return 1
  const panelValues: unknown = door.componentPanels
  if (Array.isArray(panelValues)) {
    const entry = panelValues.find(
      (value: unknown): value is Record<string, unknown> =>
        typeof value === 'object' &&
        value !== null &&
        'position' in value &&
        typeof value.position === 'string' &&
        value.position.toUpperCase() === position.toUpperCase(),
    )
    if (entry && typeof entry.numPanels === 'number' && entry.numPanels > 0) return entry.numPanels
  }
  return door.numPanels && door.numPanels > 0 ? door.numPanels : 1
}

export function calculateDoorGlassAreaM2(door: ProjectAreaDoor): number {
  return readGlassDimensions(door).reduce(
    (area, measurement) =>
      area +
      (measurement.glassWidthTheory *
        measurement.glassHeightTheory *
        getGlassPanelCount(door, measurement.position, measurement.doorType)) /
        1_000_000,
    0,
  )
}

export function calculateDoorPriceBreakdown(
  door: ProjectAreaDoor,
  legacyFramePricePerM2 = DEFAULT_UNIT_PRICE_XINGFA_65,
) {
  const frameAreaM2 = calculateDoorAreaM2(door)
  const glassAreaM2 = calculateDoorGlassAreaM2(door)
  const framePricePerM2 = Number(door.framePriceSnapshot ?? legacyFramePricePerM2)
  const glassPricePerM2 = Number(door.glassPriceSnapshot ?? 0)
  const frameTotal = Math.round(frameAreaM2 * framePricePerM2 * door.quantity)
  const glassTotal = Math.round(glassAreaM2 * glassPricePerM2 * door.quantity)

  return {
    frameAreaM2,
    glassAreaM2,
    framePricePerM2,
    glassPricePerM2,
    frameTotal,
    glassTotal,
    total: frameTotal + glassTotal,
  }
}

export function calculateProjectQuoted(
  doors: readonly ProjectAreaDoor[],
  legacyFramePricePerM2 = DEFAULT_UNIT_PRICE_XINGFA_65,
): number {
  return doors.reduce((total, door) => total + calculateDoorPriceBreakdown(door, legacyFramePricePerM2).total, 0)
}

export function isSurveyProjectComplete(doors: readonly MeasurableDoor[]): boolean {
  return doors.length > 0 && doors.every(isSurveyDoorMeasured)
}

export function isSurveyDoorMeasured(door: MeasurableDoor): boolean {
  const componentValues: unknown = door.variantRule?.components
  const rawComponents: unknown[] = Array.isArray(componentValues)
    ? componentValues.map((component: unknown) => component)
    : []
  const components = rawComponents.filter(
    (component: unknown): component is { position: string } =>
      typeof component === 'object' &&
      component !== null &&
      'position' in component &&
      typeof component.position === 'string',
  )
  const measurementValues: unknown = door.componentMeasurements
  const rawMeasurements: unknown[] = Array.isArray(measurementValues)
    ? measurementValues.map((measurement: unknown) => measurement)
    : []
  const measurements = rawMeasurements.filter(
    (measurement: unknown): measurement is { position: string; rawWidth: number; rawHeight: number } =>
      typeof measurement === 'object' &&
      measurement !== null &&
      'position' in measurement &&
      typeof measurement.position === 'string' &&
      'rawWidth' in measurement &&
      typeof measurement.rawWidth === 'number' &&
      'rawHeight' in measurement &&
      typeof measurement.rawHeight === 'number' &&
      measurement.rawWidth > 0 &&
      measurement.rawHeight > 0,
  )
  const hasGrid = components.some((component) => component.position.toUpperCase() === 'GRID')
  const fixedPositions = components
    .filter((component) => component.position.toUpperCase() !== 'GRID')
    .map((component) => component.position.toUpperCase())

  if (!door.variantRule?.requiresMullionDimension && measurements.length === 0) {
    return Number(door.rawWidth) > 0 && Number(door.rawHeight) > 0
  }
  if (components.length === 0) return Number(door.rawWidth) > 0 && Number(door.rawHeight) > 0

  return (
    measurements.length >= fixedPositions.length + (hasGrid ? 1 : 0) &&
    fixedPositions.every((position) =>
      measurements.some((measurement) => measurement.position.toUpperCase() === position),
    ) &&
    measurements.every((measurement) =>
      hasGrid && /^GRID[_:-]\d+$/i.test(measurement.position)
        ? true
        : components.some((component) => component.position.toUpperCase() === measurement.position.toUpperCase()),
    )
  )
}
