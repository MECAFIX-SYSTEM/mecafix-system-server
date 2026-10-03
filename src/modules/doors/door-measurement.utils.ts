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

export function calculateProjectQuoted(doors: readonly ProjectAreaDoor[], unitPricePerM2: number): number {
  return doors.reduce(
    (totalQuoted, door) => totalQuoted + Math.round(calculateDoorAreaM2(door) * unitPricePerM2 * door.quantity),
    0,
  )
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
